# ABES Timetable & Attendance — Android WebView Companion

A lightweight, student-controlled Android wrapper around the existing **ABES Timetable** and **Attendance** web UI plus a visible official `https://erp.abes.ac.in` WebView.

## How It Works
1. Students switch between **Timetable**, **Attendance**, and **ERP Sync** in the bottom bar.
2. On **ERP Sync**, the student signs in directly on the official `https://erp.abes.ac.in` portal—entering their own admission number, password, OTP, and completing any reCAPTCHA themselves.
3. Once on **My Attendance → View Attendance** (and optionally opening a subject's `[+]` popup), the student taps **Import Visible Attendance**.
4. A read-only DOM extractor (`assets/erp-extractor.js`, generated from `../lib/erp-dom-extractor.js`) reads **only the visible attendance table text** and hands it privately to the local `attendance.html` WebView via `#import=...` (cached in app-private `localStorage`).

## Security Design
- **Zero remote backend:** Nothing leaves the student's phone.
- **Zero credential/cookie access:** Never reads password inputs, OTP inputs, `document.cookie`, or submits forms automatically.
- **Zero `@JavascriptInterface` on the ERP WebView:** Remote pages cannot invoke native Android code.
- **Strict HTTPS & SSL rejection:** `usesCleartextTraffic="false"`, `handler.cancel()` on SSL errors, and `allowBackup="false"`.
- **Note:** Get written college/IT approval before distributing any APK that embeds the college ERP portal.

## Building Locally (Android Studio / Gradle)
```bash
# 1. Sync latest web assets and generate erp-extractor.js (requires Node.js 20+)
node scripts/sync-android-assets.mjs

# 2. Open android-app/ in Android Studio, sync Gradle, and run/build APK
#    OR with Gradle 8.10+ & Android SDK installed:
cd android-app
gradle assembleDebug
```

## Building via GitHub Actions (No Local Android Studio Required)
Once pushed to GitHub, `.github/workflows/build-android-apk.yml` automatically syncs the web assets, runs all Node unit tests, compiles `app-debug.apk`, and uploads it as a downloadable workflow artifact.
