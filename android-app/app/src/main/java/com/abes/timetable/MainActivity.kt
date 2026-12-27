package com.abes.timetable

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.View
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import org.json.JSONTokener
import java.nio.charset.StandardCharsets

/**
 * Companion Android shell hosting:
 * 1) Bundled Timetable & Attendance dashboard (served locally via WebViewAssetLoader)
 * 2) Visible official ABES ERP WebView where the student completes login, OTP, and any
 *    reCAPTCHA directly themselves.
 *
 * Once the student finishes signing in (no password/OTP/reCAPTCHA screen present),
 * the app automatically navigates from the authenticated dashboard to
 * "My Attendance" -> "View Attendance", waits for the XHR table to populate,
 * imports it into the local dashboard, and switches straight to the Attendance tab.
 *
 * Security invariants:
 * - Zero @JavascriptInterface exposed to remote pages.
 * - Zero credential/OTP/cookie collection or automated login submission.
 * - Strict HTTPS host allowlist and SSL error rejection.
 */
class MainActivity : AppCompatActivity() {

    private enum class AppTab { TIMETABLE, ATTENDANCE, ERP }

    private lateinit var localWebView: WebView
    private lateinit var erpWebView: WebView
    private lateinit var erpToolbar: LinearLayout
    private lateinit var erpBottomBar: LinearLayout
    private lateinit var autoSyncBanner: LinearLayout
    private lateinit var autoSyncText: TextView
    private lateinit var erpProgress: ProgressBar
    private lateinit var importAttendanceBtn: Button
    private lateinit var navTimetable: Button
    private lateinit var navAttendance: Button
    private lateinit var navErp: Button

    private lateinit var assetLoader: WebViewAssetLoader
    private val mainHandler = Handler(Looper.getMainLooper())

    private var activeTab: AppTab = AppTab.TIMETABLE
    private var erpLoadedOnce = false
    private var extractorScript: String = ""
    private var autoNavScript: String = ""

    // Post-login auto-sync state (resets on Clear Session or explicit Reload)
    private var autoSyncDoneForSession = false
    private var autoSyncPausedByUser = false
    private var autoNavAttempts = 0
    private var autoPollAttempts = 0
    private var autoUnknownAttempts = 0
    private var autoSyncRunnable: Runnable? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val root = findViewById<View>(R.id.root_container)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        localWebView = findViewById(R.id.local_webview)
        erpWebView = findViewById(R.id.erp_webview)
        erpToolbar = findViewById(R.id.erp_toolbar)
        erpBottomBar = findViewById(R.id.erp_bottom_bar)
        autoSyncBanner = findViewById(R.id.auto_sync_banner)
        autoSyncText = findViewById(R.id.auto_sync_text)
        erpProgress = findViewById(R.id.erp_progress)
        importAttendanceBtn = findViewById(R.id.btn_import_attendance)
        navTimetable = findViewById(R.id.nav_timetable)
        navAttendance = findViewById(R.id.nav_attendance)
        navErp = findViewById(R.id.nav_erp)

        extractorScript = loadAssetText("erp-extractor.js")
        autoNavScript = loadAssetText("erp-auto-nav.js")

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        configureLocalWebView()
        configureErpWebView()
        wireControls()
        registerBackNavigation()

        localWebView.loadUrl(LOCAL_TIMETABLE_URL)
        switchTab(AppTab.TIMETABLE)
    }

    private fun loadAssetText(assetName: String): String {
        return try {
            assets.open(assetName).bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
        } catch (_: Exception) {
            ""
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureCommonSettings(settings: WebSettings) {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
    }

    private fun configureLocalWebView() {
        configureCommonSettings(localWebView.settings)
        localWebView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url
                val host = uri.host?.lowercase() ?: return true

                if (host == ASSET_HOST) {
                    return false
                }

                // Tapping "Open ABES ERP" inside attendance.html jumps right to the in-app ERP tab
                if (uri.scheme == "https" && host in ERP_PORTAL_HOSTS) {
                    autoSyncPausedByUser = false
                    switchTab(AppTab.ERP)
                    return true
                }

                if (uri.scheme == "https" || uri.scheme == "http") {
                    openExternally(uri)
                }
                return true
            }

            override fun onReceivedSslError(
                view: WebView,
                handler: SslErrorHandler,
                error: SslError
            ) {
                handler.cancel()
            }
        }
    }

    private fun configureErpWebView() {
        configureCommonSettings(erpWebView.settings)
        erpWebView.settings.builtInZoomControls = true
        erpWebView.settings.displayZoomControls = false
        erpWebView.settings.loadWithOverviewMode = true
        erpWebView.settings.useWideViewPort = true
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(erpWebView, false)

        // Intentionally NO addJavascriptInterface() call on erpWebView.
        erpWebView.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                erpProgress.visibility = View.VISIBLE
            }

            override fun onPageFinished(view: WebView, url: String?) {
                erpProgress.visibility = View.GONE
                val host = Uri.parse(url ?: "").host?.lowercase() ?: ""
                if (activeTab == AppTab.ERP && host in ERP_PORTAL_HOSTS) {
                    scheduleAutoSyncCheck(delayMs = 500L)
                }
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url
                val scheme = uri.scheme?.lowercase() ?: return true
                val host = uri.host?.lowercase() ?: return true

                if (scheme != "https") {
                    return true
                }
                if (host in ERP_ALLOWED_HOSTS) {
                    return false
                }
                openExternally(uri)
                return true
            }

            override fun onReceivedSslError(
                view: WebView,
                handler: SslErrorHandler,
                error: SslError
            ) {
                handler.cancel()
                Toast.makeText(
                    this@MainActivity,
                    getString(R.string.ssl_error_message),
                    Toast.LENGTH_LONG
                ).show()
            }
        }
    }

    private fun wireControls() {
        navTimetable.setOnClickListener {
            cancelAutoSync(hideBanner = true)
            switchTab(AppTab.TIMETABLE)
            if (localWebView.url?.contains("attendance.html") == true) {
                localWebView.loadUrl(LOCAL_TIMETABLE_URL)
            }
        }

        navAttendance.setOnClickListener {
            cancelAutoSync(hideBanner = true)
            switchTab(AppTab.ATTENDANCE)
            if (localWebView.url?.contains("attendance.html") != true) {
                localWebView.loadUrl(LOCAL_ATTENDANCE_URL)
            }
        }

        navErp.setOnClickListener {
            switchTab(AppTab.ERP)
        }

        findViewById<ImageButton>(R.id.btn_erp_back).setOnClickListener {
            cancelAutoSync(hideBanner = true)
            if (erpWebView.canGoBack()) erpWebView.goBack()
        }

        findViewById<ImageButton>(R.id.btn_erp_reload).setOnClickListener {
            resetAutoSyncCounters()
            autoSyncDoneForSession = false
            autoSyncPausedByUser = false
            erpWebView.reload()
        }

        findViewById<ImageButton>(R.id.btn_erp_clear_session).setOnClickListener {
            cancelAutoSync(hideBanner = true)
            resetAutoSyncCounters()
            autoSyncDoneForSession = false
            autoSyncPausedByUser = false
            CookieManager.getInstance().removeAllCookies(null)
            CookieManager.getInstance().flush()
            erpWebView.clearHistory()
            erpWebView.loadUrl(ERP_HOME_URL)
            Toast.makeText(this, getString(R.string.session_cleared), Toast.LENGTH_SHORT).show()
        }

        findViewById<Button>(R.id.btn_cancel_auto_sync).setOnClickListener {
            autoSyncPausedByUser = true
            cancelAutoSync(hideBanner = true)
        }

        importAttendanceBtn.setOnClickListener {
            captureVisibleAttendance(autoSave = false)
        }
    }

    private fun switchTab(tab: AppTab) {
        activeTab = tab

        val showErp = tab == AppTab.ERP
        localWebView.visibility = if (showErp) View.GONE else View.VISIBLE
        erpWebView.visibility = if (showErp) View.VISIBLE else View.GONE
        erpToolbar.visibility = if (showErp) View.VISIBLE else View.GONE
        erpBottomBar.visibility = if (showErp) View.VISIBLE else View.GONE
        if (!showErp) {
            autoSyncBanner.visibility = View.GONE
        }

        navTimetable.isSelected = tab == AppTab.TIMETABLE
        navAttendance.isSelected = tab == AppTab.ATTENDANCE
        navErp.isSelected = tab == AppTab.ERP

        if (showErp && !erpLoadedOnce) {
            erpLoadedOnce = true
            resetAutoSyncCounters()
            erpWebView.loadUrl(ERP_HOME_URL)
        }
    }

    private fun resetAutoSyncCounters() {
        autoNavAttempts = 0
        autoPollAttempts = 0
        autoUnknownAttempts = 0
    }

    private fun cancelAutoSync(hideBanner: Boolean) {
        autoSyncRunnable?.let { mainHandler.removeCallbacks(it) }
        autoSyncRunnable = null
        if (hideBanner) {
            autoSyncBanner.visibility = View.GONE
        }
    }

    private fun scheduleAutoSyncCheck(delayMs: Long) {
        if (autoSyncDoneForSession || autoSyncPausedByUser || activeTab != AppTab.ERP) return
        if (autoNavScript.isBlank() || extractorScript.isBlank()) return

        cancelAutoSync(hideBanner = false)
        val runnable = Runnable { runAutoSyncStep() }
        autoSyncRunnable = runnable
        mainHandler.postDelayed(runnable, delayMs)
    }

    private fun runAutoSyncStep() {
        if (autoSyncDoneForSession || autoSyncPausedByUser || activeTab != AppTab.ERP) return
        val currentHost = Uri.parse(erpWebView.url ?: "").host?.lowercase() ?: ""
        if (currentHost !in ERP_PORTAL_HOSTS) return

        erpWebView.evaluateJavascript(autoNavScript) { raw ->
            if (autoSyncDoneForSession || autoSyncPausedByUser || activeTab != AppTab.ERP) return@evaluateJavascript
            handleAutoNavResult(raw)
        }
    }

    private fun handleAutoNavResult(raw: String?) {
        val state = try {
            val unwrapped = JSONTokener(raw ?: "").nextValue() as? String ?: return
            JSONObject(unwrapped).optString("state", "unknown")
        } catch (_: Exception) {
            "unknown"
        }

        when (state) {
            "login" -> {
                // Quietly wait for the student to finish login, OTP, and any reCAPTCHA
                resetAutoSyncCounters()
                autoSyncBanner.visibility = View.GONE
            }

            "ready" -> {
                autoSyncText.text = getString(R.string.auto_sync_waiting)
                autoSyncBanner.visibility = View.VISIBLE
                captureVisibleAttendance(autoSave = true)
            }

            "navigated" -> {
                autoNavAttempts += 1
                if (autoNavAttempts > MAX_AUTO_NAV_ATTEMPTS) {
                    autoSyncBanner.visibility = View.GONE
                    Toast.makeText(this, getString(R.string.auto_sync_timeout), Toast.LENGTH_LONG).show()
                    return
                }
                autoSyncText.text = getString(R.string.auto_sync_opening)
                autoSyncBanner.visibility = View.VISIBLE
                scheduleAutoSyncCheck(delayMs = 950L)
            }

            "waiting" -> {
                autoPollAttempts += 1
                if (autoPollAttempts > MAX_AUTO_POLL_ATTEMPTS) {
                    autoSyncBanner.visibility = View.GONE
                    Toast.makeText(this, getString(R.string.auto_sync_timeout), Toast.LENGTH_LONG).show()
                    return
                }
                autoSyncText.text = getString(R.string.auto_sync_waiting)
                autoSyncBanner.visibility = View.VISIBLE
                scheduleAutoSyncCheck(delayMs = 700L)
            }

            else -> {
                autoUnknownAttempts += 1
                if (autoUnknownAttempts <= MAX_AUTO_UNKNOWN_ATTEMPTS) {
                    scheduleAutoSyncCheck(delayMs = 800L)
                } else {
                    autoSyncBanner.visibility = View.GONE
                }
            }
        }
    }

    private fun captureVisibleAttendance(autoSave: Boolean) {
        val currentHost = Uri.parse(erpWebView.url ?: "").host?.lowercase() ?: ""
        if (currentHost !in ERP_PORTAL_HOSTS) {
            if (!autoSave) {
                Toast.makeText(this, getString(R.string.open_erp_first), Toast.LENGTH_LONG).show()
            }
            return
        }
        if (extractorScript.isBlank()) {
            Toast.makeText(this, getString(R.string.extractor_missing), Toast.LENGTH_LONG).show()
            return
        }

        importAttendanceBtn.isEnabled = false
        erpWebView.evaluateJavascript(extractorScript) { rawResult ->
            importAttendanceBtn.isEnabled = true
            handleExtractedResult(rawResult, autoSave)
        }
    }

    private fun handleExtractedResult(rawResult: String?, autoSave: Boolean) {
        if (rawResult.isNullOrBlank() || rawResult == "null") {
            if (!autoSave) {
                Toast.makeText(this, getString(R.string.extract_failed), Toast.LENGTH_LONG).show()
            }
            return
        }

        try {
            val unwrapped = JSONTokener(rawResult).nextValue() as? String
                ?: throw IllegalArgumentException("Unexpected extractor response")
            val json = JSONObject(unwrapped)

            if (!json.optBoolean("ok", false)) {
                if (autoSave) {
                    // XHR table may still be rendering — keep polling briefly
                    autoPollAttempts += 1
                    if (autoPollAttempts <= MAX_AUTO_POLL_ATTEMPTS) {
                        scheduleAutoSyncCheck(delayMs = 700L)
                    } else {
                        autoSyncBanner.visibility = View.GONE
                    }
                    return
                }
                val msg = json.optString("error", getString(R.string.extract_failed))
                Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                return
            }

            val payload = json.optJSONObject("payload")
                ?: throw IllegalArgumentException("Missing attendance payload")
            val payloadBytes = payload.toString().toByteArray(StandardCharsets.UTF_8)
            if (payloadBytes.size > MAX_IMPORT_BYTES) {
                Toast.makeText(this, getString(R.string.extract_too_large), Toast.LENGTH_LONG).show()
                return
            }

            val encoded = Base64.encodeToString(
                payloadBytes,
                Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
            )

            if (autoSave) {
                autoSyncDoneForSession = true
                cancelAutoSync(hideBanner = true)
                Toast.makeText(this, getString(R.string.auto_sync_done), Toast.LENGTH_SHORT).show()
            }

            val fragmentPrefix = if (autoSave) "autosync" else "import"
            switchTab(AppTab.ATTENDANCE)
            localWebView.loadUrl("$LOCAL_ATTENDANCE_URL#$fragmentPrefix=$encoded")
        } catch (_: Exception) {
            if (!autoSave) {
                Toast.makeText(this, getString(R.string.extract_failed), Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun openExternally(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: Exception) {
            Toast.makeText(this, getString(R.string.no_browser_found), Toast.LENGTH_SHORT).show()
        }
    }

    private fun registerBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    activeTab == AppTab.ERP && erpWebView.canGoBack() -> {
                        cancelAutoSync(hideBanner = true)
                        erpWebView.goBack()
                    }
                    activeTab != AppTab.ERP && localWebView.canGoBack() -> localWebView.goBack()
                    else -> {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })
    }

    override fun onDestroy() {
        cancelAutoSync(hideBanner = false)
        localWebView.destroy()
        erpWebView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private const val LOCAL_TIMETABLE_URL = "https://$ASSET_HOST/assets/web/index.html"
        private const val LOCAL_ATTENDANCE_URL = "https://$ASSET_HOST/assets/web/attendance.html"
        private const val ERP_HOME_URL = "https://erp.abes.ac.in"
        private const val MAX_IMPORT_BYTES = 80_000
        private const val MAX_AUTO_NAV_ATTEMPTS = 4
        private const val MAX_AUTO_POLL_ATTEMPTS = 20
        private const val MAX_AUTO_UNKNOWN_ATTEMPTS = 6

        private val ERP_PORTAL_HOSTS = setOf(
            "erp.abes.ac.in",
            "www.erp.abes.ac.in"
        )

        private val ERP_ALLOWED_HOSTS = ERP_PORTAL_HOSTS + setOf(
            "www.google.com",
            "www.gstatic.com",
            "www.recaptcha.net",
            "recaptcha.google.com"
        )
    }
}
