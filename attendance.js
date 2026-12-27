import { createAttendanceApiClient, validateApiBaseUrl } from './lib/attendance-api.js';
import {
    ATTENDANCE_SCHEMA_VERSION,
    DEFAULT_PORTAL_URL,
    DEFAULT_TARGET_PERCENT,
    buildBookmarkletHref,
    calculateAttendanceStats,
    computeSemesterSummary,
    decodeImportHash,
    formatPercent,
    formatStatusAdvice,
    getSampleAttendanceData,
    isValidHttpUrl,
    matchTimetableCourseToAttendance,
    normalizeCode,
    parseAttendanceDate,
    parseDetailLog,
    parsePortalText,
    sanitizeText,
    validateAttendanceDataset
} from './lib/attendance-parser.js';

const STORAGE_KEY = 'abes_attendance_v1';
const API_URL_STORAGE_KEY = 'abes_attendance_api_url';
const TT_STORAGE_KEYS = {
    section: 'abes_tt_section',
    batch: 'abes_tt_batch'
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB saved HTML/CSV/JSON

const STATUS_LABELS = {
    safe: 'Safe',
    watch: 'On edge',
    short: 'Below target',
    neutral: 'No data'
};

const state = {
    dataset: null,
    filter: 'all',
    sort: 'default',
    search: '',
    pendingParse: null,
    activeHistoryCode: null,
    historyFilter: 'all',
    timetableData: null,

    // OTP sign-in & API adapter state (passwords/OTPs are never persisted)
    apiBaseUrl: '',
    apiClient: null,
    pendingOtpSession: null,
    lastAdmissionNo: '',
    resendTimerId: null,
    resendRemaining: 0,
    authSession: null // { mode: 'demo' | 'api', accessToken: string }
};

const els = {
    openSyncBtn: document.getElementById('open-sync-btn'),
    syncMetaStrip: document.getElementById('sync-meta-strip'),
    metaSynced: document.getElementById('meta-synced'),
    metaSectionGroup: document.getElementById('meta-section-group'),
    sampleBanner: document.getElementById('sample-banner'),
    sampleBannerText: document.getElementById('sample-banner-text'),
    sampleSignoutBtn: document.getElementById('sample-signout-btn'),
    sampleImportBtn: document.getElementById('sample-import-btn'),
    liveStatus: document.getElementById('live-status'),

    emptyOnboarding: document.getElementById('empty-onboarding'),
    apiModeBadge: document.getElementById('api-mode-badge'),
    demoSafetyNote: document.getElementById('demo-safety-note'),
    otpRequestForm: document.getElementById('otp-request-form'),
    loginAdmission: document.getElementById('login-admission'),
    loginPassword: document.getElementById('login-password'),
    togglePasswordBtn: document.getElementById('toggle-password-btn'),
    getOtpBtn: document.getElementById('get-otp-btn'),
    otpVerifyForm: document.getElementById('otp-verify-form'),
    otpSentText: document.getElementById('otp-sent-text'),
    demoOtpCallout: document.getElementById('demo-otp-callout'),
    loginOtp: document.getElementById('login-otp'),
    verifyOtpBtn: document.getElementById('verify-otp-btn'),
    resendOtpBtn: document.getElementById('resend-otp-btn'),
    changeLoginBtn: document.getElementById('change-login-btn'),
    authFeedback: document.getElementById('auth-feedback'),
    apiBaseUrlInput: document.getElementById('api-base-url-input'),
    saveApiUrlBtn: document.getElementById('save-api-url-btn'),
    resetDemoModeBtn: document.getElementById('reset-demo-mode-btn'),
    apiConfigFeedback: document.getElementById('api-config-feedback'),
    onboardingImportBtn: document.getElementById('onboarding-import-btn'),
    onboardingPortalLink: document.getElementById('onboarding-portal-link'),
    loadSampleBtn: document.getElementById('load-sample-btn'),

    dashboard: document.getElementById('attendance-dashboard'),
    overallRing: document.getElementById('overall-ring'),
    overallPercentText: document.getElementById('overall-percent-text'),
    overallStatusPill: document.getElementById('overall-status-pill'),
    overallAdvice: document.getElementById('overall-advice'),
    metricFraction: document.getElementById('metric-fraction'),
    metricAbsent: document.getElementById('metric-absent'),
    metricAverage: document.getElementById('metric-average'),
    metricExemptionBox: document.getElementById('metric-exemption-box'),
    metricExemption: document.getElementById('metric-exemption'),

    semesterSelect: document.getElementById('semester-select'),
    targetSelect: document.getElementById('target-select'),
    sortSelect: document.getElementById('sort-select'),
    filterPills: document.getElementById('filter-pills'),
    subjectSearch: document.getElementById('subject-search'),

    todayCheckinSection: document.getElementById('today-checkin-section'),
    todayCheckinSubtitle: document.getElementById('today-checkin-subtitle'),
    todayCheckinList: document.getElementById('today-checkin-list'),

    subjectCount: document.getElementById('subject-count'),
    subjectCards: document.getElementById('subject-cards'),

    signOutBtn: document.getElementById('sign-out-btn'),
    portalUtilLink: document.getElementById('portal-util-link'),
    exportJsonBtn: document.getElementById('export-json-btn'),
    resetLocalBtn: document.getElementById('reset-local-btn'),
    clearDataBtn: document.getElementById('clear-data-btn'),

    syncDialog: document.getElementById('sync-dialog'),
    portalUrlInput: document.getElementById('portal-url-input'),
    dialogPortalLink: document.getElementById('dialog-portal-link'),
    pasteInput: document.getElementById('paste-input'),
    parsePasteBtn: document.getElementById('parse-paste-btn'),
    clearPasteBtn: document.getElementById('clear-paste-btn'),
    attDropzone: document.getElementById('att-dropzone'),
    attFileInput: document.getElementById('att-file-input'),
    bookmarkletLink: document.getElementById('bookmarklet-link'),
    copyBookmarkletBtn: document.getElementById('copy-bookmarklet-btn'),
    syncFeedback: document.getElementById('sync-feedback'),
    syncPreview: document.getElementById('sync-preview'),
    syncPreviewTitle: document.getElementById('sync-preview-title'),
    syncPreviewMeta: document.getElementById('sync-preview-meta'),
    syncPreviewWarnings: document.getElementById('sync-preview-warnings'),
    syncTargetSubjectWrap: document.getElementById('sync-target-subject-wrap'),
    syncTargetSubject: document.getElementById('sync-target-subject'),
    confirmImportBtn: document.getElementById('confirm-import-btn'),

    historyDialog: document.getElementById('history-dialog'),
    historyDialogTitle: document.getElementById('history-dialog-title'),
    historyDialogSubtitle: document.getElementById('history-dialog-subtitle'),
    historyStatsBar: document.getElementById('history-stats-bar'),
    historyFilterPills: document.getElementById('history-filter-pills'),
    toggleLogImportBtn: document.getElementById('toggle-log-import-btn'),
    historyImportDrawer: document.getElementById('history-import-drawer'),
    historyPasteInput: document.getElementById('history-paste-input'),
    saveHistoryLogBtn: document.getElementById('save-history-log-btn'),
    cancelHistoryLogBtn: document.getElementById('cancel-history-log-btn'),
    historyImportFeedback: document.getElementById('history-import-feedback'),
    historyTableWrap: document.getElementById('history-table-wrap'),

    clearDialog: document.getElementById('clear-dialog')
};

function safeStorageGet(key) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function safeStorageSet(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch {
        // Ignore storage quota / privacy mode errors
    }
}

function safeStorageRemove(key) {
    try {
        localStorage.removeItem(key);
    } catch {
        // Ignore storage errors
    }
}

function announce(message) {
    els.liveStatus.textContent = '';
    requestAnimationFrame(() => {
        els.liveStatus.textContent = message;
    });
}

function persistDataset() {
    if (!state.dataset) {
        safeStorageRemove(STORAGE_KEY);
        return;
    }
    if (state.dataset.isSample) return;
    safeStorageSet(STORAGE_KEY, JSON.stringify(state.dataset));
}

function getActiveSemester() {
    if (!state.dataset?.semesters?.length) return null;
    return state.dataset.semesters.find(s => s.id === state.dataset.activeSemesterId) || state.dataset.semesters[0];
}

function getPortalUrl() {
    const raw = state.dataset?.portalUrl || DEFAULT_PORTAL_URL;
    return isValidHttpUrl(raw) ? raw : DEFAULT_PORTAL_URL;
}

function syncPortalLinks() {
    const url = getPortalUrl();
    els.onboardingPortalLink.href = url;
    els.portalUtilLink.href = url;
    els.dialogPortalLink.href = url;
    els.portalUrlInput.value = url;
}

function getTodayDateInfo() {
    const now = new Date();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const day = String(now.getDate()).padStart(2, '0');
    const month = months[now.getMonth()];
    const year = now.getFullYear();
    return {
        display: `${day} ${month} ${year}`,
        sortKey: year * 10000 + (now.getMonth() + 1) * 100 + now.getDate()
    };
}

function formatSyncTimestamp(iso) {
    if (!iso) return '';
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit'
    });
}

function getSelfViewerUrl() {
    return `${window.location.origin}${window.location.pathname}`;
}

function refreshBookmarklet() {
    const href = buildBookmarkletHref(getSelfViewerUrl());
    els.bookmarkletLink.setAttribute('href', href);
}

function setupProgressRingFallback() {
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('width: attr(value type(<number>))')) {
        return;
    }
    const syncRing = () => {
        els.overallRing.style.setProperty('--value', els.overallRing.getAttribute('value') || '0');
    };
    syncRing();
    const observer = new MutationObserver(syncRing);
    observer.observe(els.overallRing, {
        attributes: true,
        attributeFilter: ['value']
    });
}

function setupDialogLightDismiss(dialog) {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e);
    });
    dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e)) dialog.close();
    });
}

function createPlusIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    for (const [x1, y1, x2, y2] of [[12, 5, 12, 19], [5, 12, 19, 12]]) {
        const line = document.createElementNS(ns, 'line');
        line.setAttribute('x1', String(x1));
        line.setAttribute('y1', String(y1));
        line.setAttribute('x2', String(x2));
        line.setAttribute('y2', String(y2));
        svg.appendChild(line);
    }
    return svg;
}

function showSyncFeedback(message, kind = 'info') {
    els.syncFeedback.textContent = message;
    els.syncFeedback.className = `import-feedback${kind === 'error' ? ' is-error' : kind === 'success' ? ' is-success' : ''}`;
    els.syncFeedback.hidden = false;
}

function showHistoryFeedback(message, kind = 'info') {
    els.historyImportFeedback.textContent = message;
    els.historyImportFeedback.className = `import-feedback${kind === 'error' ? ' is-error' : kind === 'success' ? ' is-success' : ''}`;
    els.historyImportFeedback.hidden = false;
}

function resetSyncDialog() {
    state.pendingParse = null;
    els.syncFeedback.hidden = true;
    els.syncPreview.hidden = true;
    els.syncTargetSubjectWrap.hidden = true;
    els.attFileInput.value = '';
    syncPortalLinks();
    refreshBookmarklet();
}

function setSyncTab(tabName) {
    for (const btn of document.querySelectorAll('[data-sync-tab]')) {
        btn.setAttribute('aria-pressed', String(btn.dataset.syncTab === tabName));
    }
    document.getElementById('sync-panel-paste').hidden = tabName !== 'paste';
    document.getElementById('sync-panel-file').hidden = tabName !== 'file';
    document.getElementById('sync-panel-bookmarklet').hidden = tabName !== 'bookmarklet';
}

function renderSemesterSelect() {
    els.semesterSelect.replaceChildren();
    for (const sem of state.dataset.semesters) {
        const opt = document.createElement('option');
        opt.value = sem.id;
        opt.textContent = sem.label;
        els.semesterSelect.appendChild(opt);
    }
    els.semesterSelect.value = state.dataset.activeSemesterId;
}

function renderSummary(semester, targetPercent) {
    const summary = computeSemesterSummary(semester.subjects, semester.portalPercent);
    const overallStats = calculateAttendanceStats(summary.totalPresent, summary.totalLectures, targetPercent);
    const mainPct = summary.portalPercent !== null ? summary.portalPercent : summary.averagePercent;
    const mainPctRounded = Number(mainPct.toFixed(2));
    const mainPctDisplay = formatPercent(mainPct, 2);
    const actualDisplay = formatPercent(summary.weightedPercent, 1);
    const mainStatus = summary.totalLectures === 0
        ? 'neutral'
        : mainPct >= targetPercent + 1e-6
            ? 'safe'
            : Math.abs(mainPct - targetPercent) <= 1e-6
                ? 'watch'
                : 'short';

    els.overallRing.value = mainPctRounded;
    els.overallRing.setAttribute('aria-valuetext', `${mainPctDisplay} (${summary.totalPresent} of ${summary.totalLectures} lectures, actual ${actualDisplay})`);
    els.overallRing.className = `progress-ring is-${mainStatus}`;
    els.overallPercentText.textContent = mainPctDisplay;

    els.overallStatusPill.textContent = STATUS_LABELS[mainStatus] || 'On track';
    els.overallStatusPill.className = `att-status-pill is-${mainStatus}`;
    els.overallAdvice.textContent = formatStatusAdvice(overallStats);

    els.metricFraction.textContent = `${summary.totalPresent} / ${summary.totalLectures}`;
    els.metricAbsent.textContent = String(summary.totalAbsent);
    els.metricAverage.textContent = actualDisplay;

    const estExemption = summary.totalLectures > 0
        ? Math.max(0, Math.round((mainPct / 100) * summary.totalLectures - summary.totalPresent))
        : 0;
    els.metricExemption.textContent = estExemption > 0 ? `~${estExemption}` : '0';

    const syncedText = formatSyncTimestamp(semester.syncedAt);
    if (syncedText) {
        els.metaSynced.textContent = state.dataset.isSample
            ? `Sample snapshot`
            : `Synced ${syncedText}`;
        els.metaSynced.hidden = false;
    } else {
        els.metaSynced.hidden = true;
    }

    if (semester.groupSection) {
        els.metaSectionGroup.textContent = semester.groupSection;
        els.metaSectionGroup.hidden = false;
    } else {
        els.metaSectionGroup.hidden = true;
    }

    els.syncMetaStrip.hidden = els.metaSynced.hidden && els.metaSectionGroup.hidden;

    const hasLocalTaps = semester.subjects.some(
        s => (s.localPresentDelta || 0) > 0 || (s.localAbsentDelta || 0) > 0
    );
    els.resetLocalBtn.hidden = !hasLocalTaps;
}

function renderTodayCheckin(semester, targetPercent) {
    if (!state.timetableData?.sections?.length) {
        els.todayCheckinSection.hidden = true;
        return;
    }

    const savedSectionId = safeStorageGet(TT_STORAGE_KEYS.section);
    const savedBatch = (safeStorageGet(TT_STORAGE_KEYS.batch) || 'ALL').toUpperCase();
    const section = state.timetableData.sections.find(s => s.id === savedSectionId) || state.timetableData.sections[0];
    if (!section) {
        els.todayCheckinSection.hidden = true;
        return;
    }

    const todayWeekday = new Date().toLocaleDateString('en-US', { weekday: 'long' });
    const todayClasses = (section.classes || []).filter(item => {
        if (item.day !== todayWeekday) return false;
        if (savedBatch === 'ALL' || !item.group) return true;
        return item.group === savedBatch;
    });

    if (todayClasses.length === 0) {
        els.todayCheckinSection.hidden = true;
        return;
    }

    // De-duplicate same subject slots in a compact row list
    const rows = [];
    const seen = new Set();
    for (const cls of todayClasses) {
        const matched = matchTimetableCourseToAttendance(cls, semester.subjects);
        if (!matched) continue;
        const key = `${cls.startMin}-${matched.code}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({ cls, subject: matched });
    }

    if (rows.length === 0) {
        els.todayCheckinSection.hidden = true;
        return;
    }

    els.todayCheckinSubtitle.textContent = `${todayWeekday} · ${section.label}${savedBatch !== 'ALL' ? ` (${savedBatch})` : ''}`;
    els.todayCheckinList.replaceChildren();

    for (const { cls, subject } of rows) {
        const stats = calculateAttendanceStats(subject.present, subject.total, targetPercent);
        const row = document.createElement('div');
        row.className = 'checkin-row';

        const info = document.createElement('div');
        info.className = 'checkin-info';

        const time = document.createElement('div');
        time.className = 'checkin-time';
        time.textContent = `${cls.time.replace('-', ' – ')} · ${subject.code} · ${formatPercent(stats.percent, 1)}`;

        const title = document.createElement('div');
        title.className = 'checkin-title';
        title.textContent = subject.name;

        info.append(time, title);

        const actions = document.createElement('div');
        actions.className = 'checkin-actions';

        const presentBtn = document.createElement('button');
        presentBtn.type = 'button';
        presentBtn.className = 'mark-btn mark-present';
        presentBtn.textContent = '+P';
        presentBtn.setAttribute('aria-label', `Mark present for ${subject.name}`);
        presentBtn.addEventListener('click', () => quickMarkSubject(subject.code, 'P'));

        const absentBtn = document.createElement('button');
        absentBtn.type = 'button';
        absentBtn.className = 'mark-btn mark-absent';
        absentBtn.textContent = '+A';
        absentBtn.setAttribute('aria-label', `Mark absent for ${subject.name}`);
        absentBtn.addEventListener('click', () => quickMarkSubject(subject.code, 'A'));

        actions.append(presentBtn, absentBtn);
        row.append(info, actions);
        els.todayCheckinList.appendChild(row);
    }

    els.todayCheckinSection.hidden = false;
}

function createSubjectCard(subject, targetPercent) {
    const stats = calculateAttendanceStats(subject.present, subject.total, targetPercent);
    const card = document.createElement('article');
    card.className = `subject-card is-${stats.status}`;

    // Header
    const head = document.createElement('div');
    head.className = 'subject-card-head';

    const titleCol = document.createElement('div');
    titleCol.className = 'subject-card-title';

    const badges = document.createElement('div');
    badges.className = 'subject-badges';

    const codeBadge = document.createElement('span');
    codeBadge.className = 'code-badge';
    codeBadge.textContent = subject.code;
    badges.appendChild(codeBadge);

    const statusPill = document.createElement('span');
    statusPill.className = `att-status-pill is-${stats.status}`;
    statusPill.textContent = STATUS_LABELS[stats.status];
    badges.appendChild(statusPill);

    const pDelta = subject.localPresentDelta || 0;
    const aDelta = subject.localAbsentDelta || 0;
    if (pDelta > 0 || aDelta > 0) {
        const deltaParts = [];
        if (pDelta > 0) deltaParts.push(`+${pDelta}P`);
        if (aDelta > 0) deltaParts.push(`+${aDelta}A`);
        const deltaBadge = document.createElement('span');
        deltaBadge.className = 'local-delta-badge';
        deltaBadge.textContent = `Local ${deltaParts.join(' ')}`;
        badges.appendChild(deltaBadge);
    }

    const nameEl = document.createElement('h3');
    nameEl.className = 'subject-name';
    nameEl.textContent = subject.name;

    titleCol.append(badges, nameEl);

    const pctCol = document.createElement('div');
    pctCol.className = 'subject-pct-col';

    const pctEl = document.createElement('div');
    pctEl.className = 'subject-pct';
    pctEl.textContent = formatPercent(stats.percent, 2);

    const fracEl = document.createElement('div');
    fracEl.className = 'subject-fraction';
    fracEl.textContent = `${stats.present}/${stats.total} · ${stats.absent} abs`;

    pctCol.append(pctEl, fracEl);
    head.append(titleCol, pctCol);

    // Linear bar with target line
    const barWrap = document.createElement('div');
    barWrap.className = 'att-bar-wrap';
    barWrap.setAttribute('aria-hidden', 'true');

    const barFill = document.createElement('div');
    barFill.className = 'att-bar-fill';
    barFill.style.inlineSize = `${Math.min(100, Math.max(0, stats.percent))}%`;

    const barTarget = document.createElement('div');
    barTarget.className = 'att-bar-target';
    barTarget.style.insetInlineStart = `${stats.targetPercent}%`;

    barWrap.append(barFill, barTarget);

    // Advice row
    const adviceRow = document.createElement('div');
    adviceRow.className = 'subject-advice-row';

    const adviceText = document.createElement('span');
    adviceText.className = 'subject-advice-text';
    adviceText.textContent = formatStatusAdvice(stats);
    adviceRow.appendChild(adviceText);

    // Action row: quick mark + [+] day-by-day history button
    const actionsRow = document.createElement('div');
    actionsRow.className = 'subject-card-actions';

    const quickGroup = document.createElement('div');
    quickGroup.className = 'quick-mark-group';

    const pBtn = document.createElement('button');
    pBtn.type = 'button';
    pBtn.className = 'mark-btn mark-present';
    pBtn.textContent = '+P';
    pBtn.setAttribute('aria-label', `Add present class for ${subject.name}`);
    pBtn.addEventListener('click', () => quickMarkSubject(subject.code, 'P'));

    const aBtn = document.createElement('button');
    aBtn.type = 'button';
    aBtn.className = 'mark-btn mark-absent';
    aBtn.textContent = '+A';
    aBtn.setAttribute('aria-label', `Add absent class for ${subject.name}`);
    aBtn.addEventListener('click', () => quickMarkSubject(subject.code, 'A'));

    quickGroup.append(pBtn, aBtn);

    const logBtn = document.createElement('button');
    logBtn.type = 'button';
    logBtn.className = 'log-btn';
    logBtn.appendChild(createPlusIcon());
    const logLabel = document.createElement('span');
    const logCount = subject.history?.length || 0;
    logLabel.textContent = logCount > 0 ? `Day log (${logCount})` : 'Day log';
    logBtn.appendChild(logLabel);
    logBtn.addEventListener('click', () => openHistoryDialog(subject.code));

    actionsRow.append(quickGroup, logBtn);

    card.append(head, barWrap, adviceRow, actionsRow);
    return card;
}

function renderSubjects(semester, targetPercent) {
    const query = state.search.trim().toLowerCase();
    const enriched = semester.subjects.map((subject, idx) => ({
        subject,
        idx,
        stats: calculateAttendanceStats(subject.present, subject.total, targetPercent)
    }));

    const filtered = enriched.filter(({ subject, stats }) => {
        if (state.filter !== 'all' && stats.status !== state.filter) return false;
        if (query) {
            const hay = `${subject.code} ${subject.name}`.toLowerCase();
            if (!hay.includes(query)) return false;
        }
        return true;
    });

    filtered.sort((a, b) => {
        switch (state.sort) {
            case 'lowest':
                return a.stats.percent - b.stats.percent || b.stats.absent - a.stats.absent;
            case 'highest':
                return b.stats.percent - a.stats.percent || a.stats.absent - b.stats.absent;
            case 'absent':
                return b.stats.absent - a.stats.absent || a.stats.percent - b.stats.percent;
            case 'name':
                return a.subject.name.localeCompare(b.subject.name);
            default:
                return a.idx - b.idx;
        }
    });

    els.subjectCount.textContent =
        filtered.length === semester.subjects.length
            ? `${filtered.length} ${filtered.length === 1 ? 'subject' : 'subjects'}`
            : `${filtered.length} of ${semester.subjects.length}`;

    els.subjectCards.replaceChildren();

    if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = 'No subjects match your current filter.';
        els.subjectCards.appendChild(empty);
        return;
    }

    for (const { subject } of filtered) {
        els.subjectCards.appendChild(createSubjectCard(subject, targetPercent));
    }
}

function showFeedbackEl(el, message, kind = 'info') {
    el.textContent = message;
    el.className = `import-feedback${kind === 'error' ? ' is-error' : kind === 'success' ? ' is-success' : ''}`;
    el.hidden = false;
}

function showAuthFeedback(message, kind = 'info') {
    showFeedbackEl(els.authFeedback, message, kind);
}

function showApiConfigFeedback(message, kind = 'info') {
    showFeedbackEl(els.apiConfigFeedback, message, kind);
}

function initApiClient(baseUrl = '') {
    const clean = String(baseUrl || '').trim();
    if (clean) {
        const check = validateApiBaseUrl(clean);
        if (check.ok) {
            state.apiBaseUrl = check.url;
            state.apiClient = createAttendanceApiClient({ mode: 'api', baseUrl: check.url });
            return { ok: true, mode: 'api', url: check.url };
        }
    }
    state.apiBaseUrl = '';
    state.apiClient = createAttendanceApiClient({ mode: 'demo' });
    return { ok: true, mode: 'demo', url: '' };
}

function updateAuthModeUI() {
    const isLiveApi = state.apiClient?.mode === 'api';
    els.apiModeBadge.textContent = isLiveApi ? 'Official API connected' : 'Demo preview · API pending';
    els.apiModeBadge.className = `mode-badge ${isLiveApi ? 'is-live' : 'is-demo'}`;
    els.demoSafetyNote.hidden = isLiveApi;
    els.apiBaseUrlInput.value = state.apiBaseUrl;
    els.loginPassword.placeholder = isLiveApi
        ? 'Enter your ERP password'
        : 'Any test password (demo)';
}

function stopResendCooldown() {
    if (state.resendTimerId !== null) {
        window.clearInterval(state.resendTimerId);
        state.resendTimerId = null;
    }
    state.resendRemaining = 0;
    els.resendOtpBtn.disabled = false;
    els.resendOtpBtn.textContent = 'Resend OTP';
}

function startResendCooldown(seconds = 30) {
    stopResendCooldown();
    state.resendRemaining = Math.max(5, Math.round(Number(seconds) || 30));
    els.resendOtpBtn.disabled = true;
    els.resendOtpBtn.textContent = `Resend (${state.resendRemaining}s)`;
    state.resendTimerId = window.setInterval(() => {
        state.resendRemaining -= 1;
        if (state.resendRemaining <= 0) {
            stopResendCooldown();
        } else {
            els.resendOtpBtn.textContent = `Resend (${state.resendRemaining}s)`;
        }
    }, 1000);
}

function showOtpStepCredentials() {
    stopResendCooldown();
    state.pendingOtpSession = null;
    els.loginOtp.value = '';
    els.demoOtpCallout.hidden = true;
    els.otpVerifyForm.hidden = true;
    els.otpRequestForm.hidden = false;
    els.getOtpBtn.disabled = false;
    els.getOtpBtn.textContent = 'Get OTP';
}

function showOtpStepVerify(otpResponse) {
    state.pendingOtpSession = otpResponse;
    els.otpSentText.textContent = `OTP sent to ${otpResponse.deliveryHint}.`;
    if (otpResponse.demoOtp) {
        els.demoOtpCallout.textContent = `Demo OTP: ${otpResponse.demoOtp}`;
        els.demoOtpCallout.hidden = false;
    } else {
        els.demoOtpCallout.hidden = true;
    }
    els.otpRequestForm.hidden = true;
    els.otpVerifyForm.hidden = false;
    els.loginOtp.value = '';
    els.loginOtp.focus();
    startResendCooldown(otpResponse.resendAfterSec || 30);
}

function signOutToLogin() {
    state.authSession = null;
    state.dataset = null;
    safeStorageRemove(STORAGE_KEY);
    showOtpStepCredentials();
    els.loginPassword.value = '';
    els.authFeedback.hidden = true;
    renderAll();
    announce('Signed out.');
}

function renderAll() {
    syncPortalLinks();
    refreshBookmarklet();
    updateAuthModeUI();

    const semester = getActiveSemester();
    if (!semester) {
        els.emptyOnboarding.hidden = false;
        els.dashboard.hidden = true;
        els.sampleBanner.hidden = true;
        els.syncMetaStrip.hidden = true;
        els.signOutBtn.hidden = true;
        return;
    }

    els.emptyOnboarding.hidden = true;
    els.dashboard.hidden = false;
    els.sampleBanner.hidden = !state.dataset.isSample;
    if (state.dataset.isSample) {
        els.sampleBannerText.textContent = state.authSession?.mode === 'demo'
            ? 'Demo OTP session (anonymized sample data) — connect the official ERP API for live student records.'
            : 'Viewing anonymized sample data — your real attendance stays on this device.';
    }
    els.signOutBtn.hidden = !state.authSession && !state.dataset.isSample;

    const targetPercent = state.dataset.targetPercent || DEFAULT_TARGET_PERCENT;
    els.targetSelect.value = String(targetPercent);
    els.sortSelect.value = state.sort;

    renderSemesterSelect();
    renderSummary(semester, targetPercent);
    renderTodayCheckin(semester, targetPercent);
    renderSubjects(semester, targetPercent);
}

function quickMarkSubject(subjectCode, mark) {
    const semester = getActiveSemester();
    if (!semester) return;
    const subject = semester.subjects.find(s => s.code === subjectCode);
    if (!subject) return;

    subject.total += 1;
    if (mark === 'P') {
        subject.present += 1;
        subject.localPresentDelta = (subject.localPresentDelta || 0) + 1;
    } else {
        subject.localAbsentDelta = (subject.localAbsentDelta || 0) + 1;
    }
    subject.absent = subject.total - subject.present;

    const today = getTodayDateInfo();
    subject.history = Array.isArray(subject.history) ? subject.history : [];
    subject.history.push({
        date: today.display,
        sortKey: today.sortKey,
        lectures: 1,
        status: mark,
        source: 'local'
    });
    subject.history.sort((a, b) => a.sortKey - b.sortKey);

    persistDataset();
    renderAll();
    const updatedStats = calculateAttendanceStats(subject.present, subject.total, state.dataset.targetPercent);
    announce(`Marked ${mark === 'P' ? 'present' : 'absent'} for ${subject.name}. Now ${formatPercent(updatedStats.percent, 1)}.`);
}

function removeLocalHistoryEntry(subjectCode, entryIndex) {
    const semester = getActiveSemester();
    if (!semester) return;
    const subject = semester.subjects.find(s => s.code === subjectCode);
    if (!subject || !Array.isArray(subject.history)) return;
    const entry = subject.history[entryIndex];
    if (!entry || entry.source !== 'local') return;

    const lec = Math.max(1, Number(entry.lectures) || 1);
    subject.history.splice(entryIndex, 1);

    if (entry.status === 'P') {
        subject.present = Math.max(0, subject.present - lec);
        subject.total = Math.max(subject.present, subject.total - lec);
        subject.localPresentDelta = Math.max(0, (subject.localPresentDelta || 0) - lec);
    } else if (entry.status === 'A') {
        subject.total = Math.max(subject.present, subject.total - lec);
        subject.localAbsentDelta = Math.max(0, (subject.localAbsentDelta || 0) - lec);
    }
    subject.absent = Math.max(0, subject.total - subject.present);

    persistDataset();
    renderAll();
    renderHistoryModal();
    announce(`Removed local ${entry.status === 'P' ? 'present' : 'absent'} entry from ${subject.name}`);
}

function revertLocalQuickTaps() {
    const semester = getActiveSemester();
    if (!semester) return;
    for (const subject of semester.subjects) {
        const pDelta = subject.localPresentDelta || 0;
        const aDelta = subject.localAbsentDelta || 0;
        if (pDelta > 0 || aDelta > 0) {
            subject.present = Math.max(0, subject.present - pDelta);
            subject.total = Math.max(subject.present, subject.total - pDelta - aDelta);
            subject.absent = Math.max(0, subject.total - subject.present);
            subject.localPresentDelta = 0;
            subject.localAbsentDelta = 0;
        }
        if (Array.isArray(subject.history)) {
            subject.history = subject.history.filter(entry => entry.source !== 'local');
        }
    }
    persistDataset();
    renderAll();
    announce('Reverted local quick taps to the last portal sync.');
}

function renderHistoryModal() {
    const semester = getActiveSemester();
    if (!semester || !state.activeHistoryCode) return;
    const subject = semester.subjects.find(s => s.code === state.activeHistoryCode);
    if (!subject) return;

    const targetPercent = state.dataset.targetPercent || DEFAULT_TARGET_PERCENT;
    const stats = calculateAttendanceStats(subject.present, subject.total, targetPercent);

    els.historyDialogTitle.textContent = subject.name;
    els.historyDialogSubtitle.textContent = `${subject.code} · ${semester.label}`;

    els.historyStatsBar.replaceChildren();
    const pill = document.createElement('span');
    pill.className = `att-status-pill is-${stats.status}`;
    pill.textContent = formatPercent(stats.percent, 2);

    const nums = document.createElement('span');
    nums.textContent = `${stats.present} present · ${stats.absent} absent · ${stats.total} total`;

    const advice = document.createElement('span');
    advice.className = 'summary-advice';
    advice.textContent = formatStatusAdvice(stats);

    els.historyStatsBar.append(pill, nums, advice);

    for (const btn of els.historyFilterPills.querySelectorAll('.filter-pill')) {
        btn.setAttribute('aria-pressed', String(btn.dataset.hfilter === state.historyFilter));
    }

    const indexed = (subject.history || []).map((entry, originalIdx) => ({ entry, originalIdx }));
    const filtered = indexed.filter(({ entry }) => {
        if (state.historyFilter === 'all') return true;
        return entry.status === state.historyFilter;
    });

    els.historyTableWrap.replaceChildren();

    if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'history-empty';
        empty.textContent = (subject.history?.length || 0) === 0
            ? 'No day-by-day entries saved for this subject yet. Click "+ Import [+] log" above and paste rows from the portal popup (or mark +P/+A on the card).'
            : 'No entries match this filter.';
        els.historyTableWrap.appendChild(empty);
        return;
    }

    const table = document.createElement('table');
    table.className = 'history-table';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const col of ['Att Date', 'Lectures', 'Attendance', '']) {
        const th = document.createElement('th');
        th.scope = 'col';
        th.textContent = col;
        headRow.appendChild(th);
    }
    thead.appendChild(headRow);

    const tbody = document.createElement('tbody');
    // Show most recent first? Keep chronological ascending like the portal popup (top->bottom), or reverse toggle?
    for (const { entry, originalIdx } of filtered) {
        const tr = document.createElement('tr');

        const dateTd = document.createElement('td');
        dateTd.textContent = entry.date;
        if (entry.source === 'local') {
            const tag = document.createElement('span');
            tag.className = 'history-source-tag';
            tag.textContent = 'Local';
            dateTd.appendChild(tag);
        }

        const lecTd = document.createElement('td');
        lecTd.textContent = String(entry.lectures);

        const statusTd = document.createElement('td');
        const badge = document.createElement('span');
        badge.className = `history-status-badge is-${entry.status === 'P' || entry.status === 'A' ? entry.status : 'other'}`;
        badge.textContent = entry.status;
        statusTd.appendChild(badge);

        const actTd = document.createElement('td');
        if (entry.source === 'local') {
            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'row-remove-btn';
            removeBtn.textContent = 'Undo';
            removeBtn.setAttribute('aria-label', `Undo local entry on ${entry.date}`);
            removeBtn.addEventListener('click', () => removeLocalHistoryEntry(subject.code, originalIdx));
            actTd.appendChild(removeBtn);
        }

        tr.append(dateTd, lecTd, statusTd, actTd);
        tbody.appendChild(tr);
    }

    table.append(thead, tbody);
    els.historyTableWrap.appendChild(table);
}

async function openHistoryDialog(subjectCode) {
    state.activeHistoryCode = subjectCode;
    state.historyFilter = 'all';
    els.historyImportDrawer.hidden = true;
    els.historyImportFeedback.hidden = true;
    els.historyPasteInput.value = '';
    renderHistoryModal();
    els.historyDialog.showModal();

    // If connected to the official ERP API and this subject has no cached logs yet, load on demand
    const semester = getActiveSemester();
    const subject = semester?.subjects.find(s => s.code === subjectCode);
    if (
        state.authSession?.mode === 'api' &&
        state.apiClient?.mode === 'api' &&
        subject &&
        (!subject.history || subject.history.length === 0)
    ) {
        try {
            const { entries } = await state.apiClient.fetchSubjectLogs({
                accessToken: state.authSession.accessToken,
                semester: semester.label,
                subjectCode
            });
            if (entries.length > 0) {
                attachHistoryEntriesToSubject(subjectCode, entries);
                renderHistoryModal();
            }
        } catch (err) {
            showHistoryFeedback(err.message || 'Could not load subject log from ERP API.', 'error');
        }
    }
}

function mergeParsedSemester(parsed) {
    const semLabel = sanitizeText(parsed.semester || 'Sem III', 40) || 'Sem III';
    const existingDataset = state.dataset && !state.dataset.isSample
        ? state.dataset
        : {
            schemaVersion: ATTENDANCE_SCHEMA_VERSION,
            portalUrl: getPortalUrl(),
            targetPercent: state.dataset?.targetPercent || DEFAULT_TARGET_PERCENT,
            activeSemesterId: semLabel,
            isSample: false,
            semesters: []
        };

    const existingSem = existingDataset.semesters.find(
        s => normalizeCode(s.label) === normalizeCode(semLabel)
    );

    const mergedSubjects = parsed.subjects.map(incoming => {
        const prev = existingSem?.subjects?.find(
            s => normalizeCode(s.code) === normalizeCode(incoming.code)
        );
        // Preserve previously imported day-by-day ERP history if incoming table didn't include it
        const prevErpHistory = prev?.history?.filter(h => h.source !== 'local') || [];
        const nextHistory = (incoming.history && incoming.history.length > 0)
            ? incoming.history
            : prevErpHistory;

        return {
            ...incoming,
            absent: Math.max(0, incoming.total - incoming.present),
            localPresentDelta: 0,
            localAbsentDelta: 0,
            history: nextHistory
        };
    });

    const newSemRecord = {
        id: existingSem ? existingSem.id : semLabel,
        label: semLabel,
        groupSection: parsed.groupSection || existingSem?.groupSection || '',
        portalPercent: parsed.portalPercent ?? null,
        syncedAt: new Date().toISOString(),
        subjects: mergedSubjects
    };

    if (existingSem) {
        const idx = existingDataset.semesters.indexOf(existingSem);
        existingDataset.semesters[idx] = newSemRecord;
    } else {
        existingDataset.semesters.push(newSemRecord);
    }

    existingDataset.isSample = false;
    existingDataset.activeSemesterId = newSemRecord.id;
    state.dataset = existingDataset;
    persistDataset();
    renderAll();
}

function attachHistoryEntriesToSubject(subjectCode, entries) {
    const semester = getActiveSemester();
    if (!semester) return false;
    const subject = semester.subjects.find(s => normalizeCode(s.code) === normalizeCode(subjectCode));
    if (!subject) return false;

    const normalized = entries.map(entry => {
        const dateInfo = parseAttendanceDate(entry.date);
        return {
            date: dateInfo.display || entry.date,
            sortKey: entry.sortKey > 0 ? entry.sortKey : dateInfo.sortKey,
            lectures: Math.max(1, Math.round(Number(entry.lectures) || 1)),
            status: entry.status,
            source: 'erp'
        };
    });
    normalized.sort((a, b) => a.sortKey - b.sortKey);

    // Keep any local quick taps that were recorded after ERP import
    const localEntries = (subject.history || []).filter(h => h.source === 'local');
    subject.history = [...normalized, ...localEntries].sort((a, b) => a.sortKey - b.sortKey);

    persistDataset();
    renderAll();
    return true;
}

function previewParsedResult(parsed) {
    if (!parsed || parsed.kind === 'error') {
        state.pendingParse = null;
        els.syncPreview.hidden = true;
        showSyncFeedback(parsed?.error || 'Could not parse attendance data.', 'error');
        return;
    }

    state.pendingParse = parsed;
    els.syncPreviewWarnings.replaceChildren();
    els.syncTargetSubjectWrap.hidden = true;

    if (parsed.warnings?.length) {
        for (const w of parsed.warnings.slice(0, 5)) {
            const li = document.createElement('li');
            li.textContent = w;
            els.syncPreviewWarnings.appendChild(li);
        }
        els.syncPreviewWarnings.hidden = false;
    } else {
        els.syncPreviewWarnings.hidden = true;
    }

    if (parsed.kind === 'dataset') {
        const semCount = parsed.dataset.semesters.length;
        const firstSem = parsed.dataset.semesters[0];
        const summary = computeSemesterSummary(firstSem.subjects, firstSem.portalPercent);
        els.syncPreviewTitle.textContent = `Backup ready: ${semCount} ${semCount === 1 ? 'semester' : 'semesters'} (${firstSem.label})`;
        els.syncPreviewMeta.textContent = `${summary.subjectCount} subjects · ${summary.totalPresent}/${summary.totalLectures} lectures (${formatPercent(summary.weightedPercent, 2)})`;
        els.confirmImportBtn.textContent = 'Restore to this device';
        showSyncFeedback('Valid attendance backup detected.', 'success');
    } else if (parsed.kind === 'summary') {
        const summary = computeSemesterSummary(parsed.subjects, parsed.portalPercent);
        els.syncPreviewTitle.textContent = `Found ${summary.subjectCount} ${summary.subjectCount === 1 ? 'subject' : 'subjects'} (${parsed.semester})`;
        const parts = [
            `${summary.totalPresent}/${summary.totalLectures} lectures (${formatPercent(summary.weightedPercent, 2)})`,
            `Avg ${formatPercent(summary.averagePercent, 2)}`
        ];
        if (summary.portalPercent !== null) parts.push(`Portal ${formatPercent(summary.portalPercent, 2)}`);
        els.syncPreviewMeta.textContent = parts.join(' · ');
        els.confirmImportBtn.textContent = 'Save to this device';
        showSyncFeedback('Parsed successfully! Review the totals below and save.', 'success');
    } else if (parsed.kind === 'detail-log') {
        const semester = getActiveSemester();
        if (!semester) {
            state.pendingParse = null;
            els.syncPreview.hidden = true;
            showSyncFeedback('Day-by-day log detected! Import your main subject table first so we can attach this log to a subject.', 'error');
            return;
        }
        const label = parsed.subjectCode ? `${parsed.subjectCode} (${parsed.entries.length} rows)` : `${parsed.entries.length} rows`;
        els.syncPreviewTitle.textContent = `Day-by-day log detected: ${label}`;
        els.syncPreviewMeta.textContent = 'Choose which subject to attach these dated P/A entries to.';

        els.syncTargetSubject.replaceChildren();
        for (const sub of semester.subjects) {
            const opt = document.createElement('option');
            opt.value = sub.code;
            opt.textContent = `${sub.code} — ${sub.name}`;
            els.syncTargetSubject.appendChild(opt);
        }
        if (parsed.subjectCode) {
            const match = semester.subjects.find(s => normalizeCode(s.code) === normalizeCode(parsed.subjectCode));
            if (match) els.syncTargetSubject.value = match.code;
        }
        els.syncTargetSubjectWrap.hidden = false;
        els.confirmImportBtn.textContent = 'Attach log to subject';
        showSyncFeedback('Day-by-day history rows parsed.', 'success');
    }

    els.syncPreview.hidden = false;
}

function confirmPendingImport() {
    const parsed = state.pendingParse;
    if (!parsed) return;

    if (parsed.kind === 'dataset') {
        state.dataset = {
            ...parsed.dataset,
            portalUrl: getPortalUrl(),
            isSample: false
        };
        persistDataset();
        renderAll();
        els.syncDialog.close();
        announce(`Restored ${parsed.dataset.semesters.length} semester(s) of attendance.`);
        return;
    }

    if (parsed.kind === 'summary') {
        mergeParsedSemester(parsed);
        els.pasteInput.value = '';
        els.syncDialog.close();
        announce(`Saved ${parsed.subjects.length} subjects for ${parsed.semester}.`);
        return;
    }

    if (parsed.kind === 'detail-log') {
        const targetCode = els.syncTargetSubject.value;
        if (attachHistoryEntriesToSubject(targetCode, parsed.entries)) {
            els.pasteInput.value = '';
            els.syncDialog.close();
            announce(`Attached ${parsed.entries.length} day-by-day entries to ${targetCode}.`);
        } else {
            showSyncFeedback('Could not find that subject in the active semester.', 'error');
        }
    }
}

async function handleUploadedFile(file) {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
        showSyncFeedback('File is larger than 5 MB. Please select a smaller HTML, CSV, TXT, or JSON file.', 'error');
        return;
    }
    showSyncFeedback(`Reading "${file.name}"…`);
    try {
        const text = await file.text();
        previewParsedResult(parsePortalText(text));
    } catch {
        showSyncFeedback('Could not read that file.', 'error');
    }
}

function exportBackupJson() {
    if (!state.dataset) return;
    const blob = new Blob([`${JSON.stringify(state.dataset, null, 2)}\n`], {
        type: 'application/json'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `abes-attendance-${dateStamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

function handleUrlHashImport() {
    const hash = window.location.hash;
    if (!hash || (!hash.startsWith('#import=') && !hash.startsWith('#autosync='))) return;

    // Immediately scrub the hash so personal attendance data doesn't linger in the URL bar/history
    const cleanUrl = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState({}, '', cleanUrl);

    const parsed = decodeImportHash(hash);
    if (!parsed || parsed.kind === 'error') {
        resetSyncDialog();
        showSyncFeedback('Could not read the attendance link payload. Try copying the table manually.', 'error');
        if (!els.syncDialog.open) els.syncDialog.showModal();
        return;
    }

    // Direct post-login sync from the Android companion app saves straight to localStorage
    // and lands right on the updated dashboard with zero extra confirmation clicks.
    if (parsed.autoSave && parsed.kind === 'summary') {
        mergeParsedSemester(parsed);
        if (els.syncDialog.open) els.syncDialog.close();
        announce(`Synced ${parsed.subjects.length} subjects for ${parsed.semester} from ERP.`);
        return;
    }

    resetSyncDialog();
    previewParsedResult(parsed);
    if (!els.syncDialog.open) els.syncDialog.showModal();
}

async function handleOtpRequestSubmit(event) {
    event.preventDefault();
    const admissionNo = els.loginAdmission.value.trim();
    const password = els.loginPassword.value;
    if (!admissionNo) {
        showAuthFeedback('Enter your admission number.', 'error');
        els.loginAdmission.focus();
        return;
    }
    if (!password) {
        showAuthFeedback('Enter your password.', 'error');
        els.loginPassword.focus();
        return;
    }

    els.getOtpBtn.disabled = true;
    els.getOtpBtn.textContent = 'Sending OTP…';
    els.authFeedback.hidden = true;

    try {
        const res = await state.apiClient.requestOtp({ admissionNo, password });
        state.lastAdmissionNo = admissionNo;
        // Never keep password in the DOM after sending the OTP request
        els.loginPassword.value = '';
        showOtpStepVerify(res);
        showAuthFeedback(
            res.demoOtp
                ? 'Demo OTP generated — enter the preview code shown above to continue.'
                : 'OTP sent! Check your registered mobile number or email.',
            'success'
        );
        announce('OTP sent. Enter the 6-digit code to view attendance.');
    } catch (err) {
        showAuthFeedback(err.message || 'Could not request OTP.', 'error');
    } finally {
        els.getOtpBtn.disabled = false;
        els.getOtpBtn.textContent = 'Get OTP';
    }
}

async function handleOtpVerifySubmit(event) {
    event.preventDefault();
    if (!state.pendingOtpSession?.sessionToken) {
        showOtpStepCredentials();
        showAuthFeedback('Please request a new OTP first.', 'error');
        return;
    }

    const otp = els.loginOtp.value.trim();
    if (!/^\d{4,8}$/.test(otp)) {
        showAuthFeedback('Enter the numeric OTP code.', 'error');
        els.loginOtp.focus();
        return;
    }

    els.verifyOtpBtn.disabled = true;
    els.verifyOtpBtn.textContent = 'Verifying…';
    els.authFeedback.hidden = true;

    try {
        const res = await state.apiClient.verifyOtp({
            sessionToken: state.pendingOtpSession.sessionToken,
            otp
        });
        stopResendCooldown();
        state.pendingOtpSession = null;
        els.loginOtp.value = '';
        els.loginPassword.value = '';

        state.authSession = {
            mode: state.apiClient.mode,
            accessToken: res.accessToken
        };
        state.dataset = res.dataset;
        // Persist imported/real API data locally for fast mobile reopen; keep demo sessions in memory only
        if (!res.dataset.isSample) {
            persistDataset();
        }
        renderAll();
        announce(`Signed in. Showing ${res.dataset.semesters[0]?.label || ''} attendance.`);
    } catch (err) {
        showAuthFeedback(err.message || 'OTP verification failed.', 'error');
        els.loginOtp.select();
    } finally {
        els.verifyOtpBtn.disabled = false;
        els.verifyOtpBtn.textContent = 'Verify & View Attendance';
    }
}

function bindEvents() {
    const openSync = () => {
        resetSyncDialog();
        els.syncDialog.showModal();
    };

    els.openSyncBtn.addEventListener('click', openSync);
    els.onboardingImportBtn.addEventListener('click', openSync);
    els.sampleImportBtn.addEventListener('click', openSync);
    els.sampleSignoutBtn.addEventListener('click', signOutToLogin);
    els.signOutBtn.addEventListener('click', signOutToLogin);

    els.togglePasswordBtn.addEventListener('click', () => {
        const reveal = els.loginPassword.type === 'password';
        els.loginPassword.type = reveal ? 'text' : 'password';
        els.togglePasswordBtn.textContent = reveal ? 'Hide' : 'Show';
        els.togglePasswordBtn.setAttribute('aria-pressed', String(reveal));
        els.togglePasswordBtn.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
    });

    els.otpRequestForm.addEventListener('submit', handleOtpRequestSubmit);
    els.otpVerifyForm.addEventListener('submit', handleOtpVerifySubmit);

    els.changeLoginBtn.addEventListener('click', () => {
        showOtpStepCredentials();
        els.authFeedback.hidden = true;
        els.loginAdmission.focus();
    });

    els.resendOtpBtn.addEventListener('click', () => {
        showOtpStepCredentials();
        els.loginAdmission.value = state.lastAdmissionNo;
        showAuthFeedback('Re-enter your password to send a new OTP.', 'info');
        els.loginPassword.focus();
    });

    els.saveApiUrlBtn.addEventListener('click', () => {
        const check = validateApiBaseUrl(els.apiBaseUrlInput.value);
        if (!check.ok) {
            showApiConfigFeedback(check.error, 'error');
            return;
        }
        safeStorageSet(API_URL_STORAGE_KEY, check.url);
        initApiClient(check.url);
        showOtpStepCredentials();
        updateAuthModeUI();
        showApiConfigFeedback(`Connected to ${check.url}. Live OTP requests will use this endpoint.`, 'success');
    });

    els.resetDemoModeBtn.addEventListener('click', () => {
        safeStorageRemove(API_URL_STORAGE_KEY);
        initApiClient('');
        showOtpStepCredentials();
        updateAuthModeUI();
        showApiConfigFeedback('Switched back to Demo preview mode.', 'success');
    });

    els.loadSampleBtn.addEventListener('click', () => {
        state.authSession = { mode: 'demo', accessToken: '' };
        state.dataset = getSampleAttendanceData();
        renderAll();
        announce('Loaded anonymized sample attendance data.');
    });

    els.semesterSelect.addEventListener('change', () => {
        if (!state.dataset) return;
        state.dataset.activeSemesterId = els.semesterSelect.value;
        persistDataset();
        renderAll();
        announce(`Switched to ${els.semesterSelect.value}`);
    });

    els.targetSelect.addEventListener('change', () => {
        if (!state.dataset) return;
        state.dataset.targetPercent = Number(els.targetSelect.value) || DEFAULT_TARGET_PERCENT;
        persistDataset();
        renderAll();
        announce(`Updated target attendance to ${state.dataset.targetPercent}%`);
    });

    els.sortSelect.addEventListener('change', () => {
        state.sort = els.sortSelect.value;
        const sem = getActiveSemester();
        if (sem) renderSubjects(sem, state.dataset.targetPercent || DEFAULT_TARGET_PERCENT);
    });

    els.filterPills.addEventListener('click', (e) => {
        const btn = e.target.closest('.filter-pill');
        if (!btn) return;
        state.filter = btn.dataset.filter || 'all';
        for (const pill of els.filterPills.querySelectorAll('.filter-pill')) {
            pill.setAttribute('aria-pressed', String(pill === btn));
        }
        const sem = getActiveSemester();
        if (sem) renderSubjects(sem, state.dataset.targetPercent || DEFAULT_TARGET_PERCENT);
    });

    els.subjectSearch.addEventListener('input', () => {
        state.search = els.subjectSearch.value;
        const sem = getActiveSemester();
        if (sem) renderSubjects(sem, state.dataset.targetPercent || DEFAULT_TARGET_PERCENT);
    });

    els.exportJsonBtn.addEventListener('click', exportBackupJson);
    els.resetLocalBtn.addEventListener('click', revertLocalQuickTaps);

    els.clearDataBtn.addEventListener('click', () => {
        els.clearDialog.showModal();
    });

    els.clearDialog.addEventListener('close', () => {
        const choice = els.clearDialog.returnValue;
        els.clearDialog.returnValue = '';
        if (choice === 'confirm') {
            state.dataset = null;
            safeStorageRemove(STORAGE_KEY);
            renderAll();
            announce('Cleared all saved attendance data.');
        }
    });

    els.syncDialog.addEventListener('close', () => {
        els.syncDialog.returnValue = '';
    });

    els.historyDialog.addEventListener('close', () => {
        els.historyDialog.returnValue = '';
    });

    setupDialogLightDismiss(els.syncDialog);
    setupDialogLightDismiss(els.historyDialog);
    setupDialogLightDismiss(els.clearDialog);

    // Sync dialog tabs
    for (const btn of document.querySelectorAll('[data-sync-tab]')) {
        btn.addEventListener('click', () => setSyncTab(btn.dataset.syncTab));
    }

    els.portalUrlInput.addEventListener('change', () => {
        const candidate = els.portalUrlInput.value.trim();
        if (!isValidHttpUrl(candidate)) {
            showSyncFeedback('Enter a valid http(s) URL for your college ERP portal.', 'error');
            return;
        }
        els.dialogPortalLink.href = candidate;
        els.onboardingPortalLink.href = candidate;
        els.portalUtilLink.href = candidate;
        if (state.dataset) {
            state.dataset.portalUrl = candidate;
            persistDataset();
        }
    });

    els.parsePasteBtn.addEventListener('click', () => {
        previewParsedResult(parsePortalText(els.pasteInput.value));
    });

    els.clearPasteBtn.addEventListener('click', () => {
        els.pasteInput.value = '';
        state.pendingParse = null;
        els.syncPreview.hidden = true;
        els.syncFeedback.hidden = true;
        els.pasteInput.focus();
    });

    els.attFileInput.addEventListener('change', () => {
        const file = els.attFileInput.files?.[0];
        if (file) handleUploadedFile(file);
    });

    ['dragenter', 'dragover'].forEach(evtName => {
        els.attDropzone.addEventListener(evtName, (e) => {
            e.preventDefault();
            els.attDropzone.classList.add('is-dragover');
        });
    });

    ['dragleave', 'drop'].forEach(evtName => {
        els.attDropzone.addEventListener(evtName, (e) => {
            e.preventDefault();
            els.attDropzone.classList.remove('is-dragover');
        });
    });

    els.attDropzone.addEventListener('drop', (e) => {
        const file = e.dataTransfer?.files?.[0];
        if (file) handleUploadedFile(file);
    });

    els.copyBookmarkletBtn.addEventListener('click', async () => {
        const href = els.bookmarkletLink.getAttribute('href') || '';
        try {
            await navigator.clipboard.writeText(href);
            showSyncFeedback('Bookmarklet code copied! Create a new browser bookmark and paste it as the URL.', 'success');
        } catch {
            showSyncFeedback('Could not access clipboard automatically. Right-click / long-press "Send ABES Attendance" and copy link address.', 'error');
        }
    });

    els.confirmImportBtn.addEventListener('click', confirmPendingImport);

    // History modal controls
    els.historyFilterPills.addEventListener('click', (e) => {
        const btn = e.target.closest('.filter-pill');
        if (!btn) return;
        state.historyFilter = btn.dataset.hfilter || 'all';
        renderHistoryModal();
    });

    els.toggleLogImportBtn.addEventListener('click', () => {
        const show = els.historyImportDrawer.hidden;
        els.historyImportDrawer.hidden = !show;
        els.historyImportFeedback.hidden = true;
        if (show) els.historyPasteInput.focus();
    });

    els.cancelHistoryLogBtn.addEventListener('click', () => {
        els.historyImportDrawer.hidden = true;
        els.historyImportFeedback.hidden = true;
    });

    els.saveHistoryLogBtn.addEventListener('click', () => {
        if (!state.activeHistoryCode) return;
        const parsed = parseDetailLog(els.historyPasteInput.value);
        if (!parsed.entries.length) {
            showHistoryFeedback('No dated P/A rows found. Copy the table from the portal\'s [+] popup (e.g. "06 Oct 2026  1  P").', 'error');
            return;
        }
        if (attachHistoryEntriesToSubject(state.activeHistoryCode, parsed.entries)) {
            els.historyImportDrawer.hidden = true;
            els.historyPasteInput.value = '';
            renderHistoryModal();
            announce(`Saved ${parsed.entries.length} day-by-day entries.`);
        }
    });
}

async function loadTimetableData() {
    try {
        const response = await fetch('./data/timetable.json', { cache: 'no-cache' });
        if (!response.ok) return;
        state.timetableData = await response.json();
        const sem = getActiveSemester();
        if (sem) renderTodayCheckin(sem, state.dataset?.targetPercent || DEFAULT_TARGET_PERCENT);
    } catch {
        // Optional enhancement; silently ignore if timetable.json is unavailable
    }
}

function init() {
    const savedApiUrl = safeStorageGet(API_URL_STORAGE_KEY) || '';
    initApiClient(savedApiUrl);
    setupProgressRingFallback();
    bindEvents();

    const savedRaw = safeStorageGet(STORAGE_KEY);
    if (savedRaw) {
        try {
            const validated = validateAttendanceDataset(JSON.parse(savedRaw));
            if (validated && !validated.isSample) {
                state.dataset = validated;
            }
        } catch {
            safeStorageRemove(STORAGE_KEY);
        }
    }

    renderAll();
    handleUrlHashImport();
    window.addEventListener('hashchange', handleUrlHashImport);
    loadTimetableData();
}

init();
