import { parseTimetableWorkbook } from './lib/timetable-parser.js';

const STORAGE_KEYS = {
    section: 'abes_tt_section',
    batch: 'abes_tt_batch',
    customData: 'abes_tt_custom_data'
};

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SHORT_DAYS = {
    Monday: 'Mon',
    Tuesday: 'Tue',
    Wednesday: 'Wed',
    Thursday: 'Thu',
    Friday: 'Fri',
    Saturday: 'Sat',
    Sunday: 'Sun'
};

const TYPE_META = {
    Lecture: { className: 'lecture', label: 'Lecture' },
    Practical: { className: 'practical', label: 'Practical' },
    Workshop: { className: 'workshop', label: 'Workshop' },
    Elective: { className: 'elective', label: 'Elective' },
    Skill: { className: 'skill', label: 'Skill' },
    Other: { className: 'other', label: 'Other' }
};

const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // 3 MB

const state = {
    officialData: null,
    activeData: null,
    isCustom: false,
    isPendingDeploy: false,
    sectionId: '',
    batch: 'ALL',
    day: '',
    pendingImport: null,
    pendingFile: null
};

const els = {
    pageTitle: document.getElementById('page-title'),
    pageSubtitle: document.getElementById('page-subtitle'),
    metaStrip: document.getElementById('meta-strip'),
    metaRoom: document.getElementById('meta-room'),
    metaWef: document.getElementById('meta-wef'),
    metaSession: document.getElementById('meta-session'),
    overrideBanner: document.getElementById('override-banner'),
    overrideBannerText: document.getElementById('override-banner-text'),
    resetDataBtn: document.getElementById('reset-data-btn'),
    sectionSelect: document.getElementById('section-select'),
    batchWrapper: document.getElementById('batch-group-wrapper'),
    batchPills: document.getElementById('batch-pills'),
    dayPills: document.getElementById('day-pills'),
    scheduleHeading: document.getElementById('schedule-heading'),
    classCount: document.getElementById('class-count'),
    cardsContainer: document.getElementById('timetable-cards'),
    detailsContent: document.getElementById('details-content'),
    footerSource: document.getElementById('footer-source'),
    liveStatus: document.getElementById('live-status'),
    openImportBtn: document.getElementById('open-import-btn'),
    importDialog: document.getElementById('import-dialog'),
    dropzone: document.getElementById('dropzone'),
    fileInput: document.getElementById('xlsx-file-input'),
    importFeedback: document.getElementById('import-feedback'),
    importPreview: document.getElementById('import-preview'),
    importPreviewTitle: document.getElementById('import-preview-title'),
    importPreviewMeta: document.getElementById('import-preview-meta'),
    publishForm: document.getElementById('publish-form'),
    publishPasscode: document.getElementById('publish-passcode'),
    publishLiveBtn: document.getElementById('publish-live-btn'),
    applyImportBtn: document.getElementById('apply-import-btn'),
    downloadJsonBtn: document.getElementById('download-json-btn')
};

function createSvgIcon(paths, size = 14) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    for (const def of paths) {
        const el = document.createElementNS(ns, def.tag);
        for (const [k, v] of Object.entries(def.attrs)) {
            el.setAttribute(k, v);
        }
        svg.appendChild(el);
    }
    return svg;
}

const PERSON_ICON = [
    { tag: 'path', attrs: { d: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2' } },
    { tag: 'circle', attrs: { cx: '12', cy: '7', r: '4' } }
];

const LOCATION_ICON = [
    { tag: 'path', attrs: { d: 'M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0z' } },
    { tag: 'circle', attrs: { cx: '12', cy: '10', r: '3' } }
];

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
        // Ignore storage quota / privacy mode failures
    }
}

function safeStorageRemove(key) {
    try {
        localStorage.removeItem(key);
    } catch {
        // Ignore storage failures
    }
}

function announce(message) {
    els.liveStatus.textContent = '';
    requestAnimationFrame(() => {
        els.liveStatus.textContent = message;
    });
}

function getTodayWeekday() {
    return new Date().toLocaleDateString('en-US', { weekday: 'long' });
}

function getCurrentMinutes() {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
}

function getCurrentSection() {
    if (!state.activeData?.sections?.length) return null;
    return state.activeData.sections.find(s => s.id === state.sectionId) || state.activeData.sections[0];
}

function updateUrlParams() {
    const url = new URL(window.location.href);
    if (state.sectionId) url.searchParams.set('section', state.sectionId);
    if (state.batch && state.batch !== 'ALL') {
        url.searchParams.set('batch', state.batch);
    } else {
        url.searchParams.delete('batch');
    }
    window.history.replaceState({}, '', url);
}

/**
 * Expand concise faculty initials (e.g. "AR") with full name from the section legend when available.
 */
function formatFacultyDisplay(classItem, courseMap) {
    const cellFaculty = (classItem.faculty || '').trim();
    if (!cellFaculty) return '';
    if (classItem.courseCode.includes(' / ')) return cellFaculty;

    const course = courseMap.get(classItem.courseCode);
    const legendFaculty = course?.faculty?.trim();
    if (!legendFaculty) return cellFaculty;

    // Only append full name when cell text is a short initial (no spaces/slashes) and differs from legend
    if (/^[A-Za-z]{2,4}$/.test(cellFaculty)) {
        const cleanLegend = legendFaculty.replace(/\s*\([A-Za-z]{2,4}\)\s*/g, '').trim();
        if (cleanLegend && cleanLegend.toLowerCase() !== cellFaculty.toLowerCase()) {
            return `${cellFaculty} · ${cleanLegend}`;
        }
    }
    return cellFaculty;
}

function formatVenueDisplay(venue) {
    if (!venue) return '';
    if (/B1-.*B2-.*CC-/i.test(venue)) {
        return venue.replace(/\s*\/\s*/g, '  ·  ').replace(/\b(B\d|CC)-/gi, '$1: ');
    }
    return venue;
}

function populateSectionSelect() {
    const sections = state.activeData.sections;
    els.sectionSelect.replaceChildren();
    for (const section of sections) {
        const option = document.createElement('option');
        option.value = section.id;
        option.textContent = section.meta?.classroom
            ? `${section.label} (${section.meta.classroom})`
            : section.label;
        els.sectionSelect.appendChild(option);
    }
    els.sectionSelect.value = state.sectionId;
}

function renderBatchControls(section) {
    const groups = section?.groups || [];
    if (groups.length === 0) {
        els.batchWrapper.hidden = true;
        state.batch = 'ALL';
        return;
    }

    els.batchWrapper.hidden = false;
    if (state.batch !== 'ALL' && !groups.includes(state.batch)) {
        state.batch = 'ALL';
    }

    els.batchPills.replaceChildren();
    const options = [{ value: 'ALL', label: 'All' }, ...groups.map(g => ({ value: g, label: g }))];
    for (const opt of options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'segmented-btn';
        btn.textContent = opt.label;
        btn.setAttribute('aria-pressed', String(state.batch === opt.value));
        btn.addEventListener('click', () => {
            if (state.batch === opt.value) return;
            state.batch = opt.value;
            safeStorageSet(STORAGE_KEYS.batch, state.batch);
            updateUrlParams();
            renderBatchControls(section);
            renderSchedule(section);
            announce(`Filtered to ${opt.label === 'All' ? 'all lab groups' : `lab group ${opt.label}`}`);
        });
        els.batchPills.appendChild(btn);
    }
}

function renderDayPills(section) {
    const today = getTodayWeekday();
    const days = section?.days?.length ? section.days : WEEKDAYS.slice(0, 5);
    if (!days.includes(state.day)) {
        state.day = days.includes(today) ? today : days[0];
    }

    els.dayPills.replaceChildren();
    for (const day of days) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'day-pill';
        btn.setAttribute('aria-pressed', String(state.day === day));
        btn.setAttribute('aria-label', day === today ? `${day} (Today)` : day);

        const labelSpan = document.createElement('span');
        labelSpan.textContent = SHORT_DAYS[day] || day.slice(0, 3);
        btn.appendChild(labelSpan);

        if (day === today) {
            const dot = document.createElement('span');
            dot.className = 'today-dot';
            dot.setAttribute('aria-hidden', 'true');
            btn.appendChild(dot);
        }

        btn.addEventListener('click', () => {
            if (state.day === day) return;
            state.day = day;
            renderDayPills(section);
            renderSchedule(section);
            announce(`Showing ${day} schedule for ${section.label}`);
        });

        els.dayPills.appendChild(btn);
    }
}

function renderHeader(section) {
    const sem = section.meta?.semester || state.activeData.meta?.semester || '';
    const course = section.meta?.course || state.activeData.meta?.course || 'B.Tech';
    const dept = section.meta?.department || state.activeData.meta?.department || '';
    const wef = section.meta?.effectiveFrom || state.activeData.meta?.effectiveFrom || '';
    const session = section.meta?.session || state.activeData.meta?.session || '';
    const room = section.meta?.classroom || '';

    document.title = `${section.label} Timetable | ABES`;
    els.pageTitle.textContent = `${section.label} Timetable`;

    const subtitleParts = [];
    if (course || sem) subtitleParts.push([course, sem ? `${sem} Semester` : ''].filter(Boolean).join(' '));
    if (dept) subtitleParts.push(dept.replace(/COMPUTER SCIENCE & ENGINEERING/i, 'CSE'));
    els.pageSubtitle.textContent = subtitleParts.join(' · ') || 'ABES Engineering College';

    const setChip = (el, text) => {
        if (text) {
            el.textContent = text;
            el.hidden = false;
        } else {
            el.hidden = true;
        }
    };

    setChip(els.metaRoom, room ? `Room: ${room}` : '');
    setChip(els.metaWef, wef ? `w.e.f. ${wef}` : '');
    setChip(els.metaSession, session);
    els.metaStrip.hidden = !(room || wef || session);

    if (state.isCustom) {
        if (state.isPendingDeploy) {
            els.overrideBannerText.textContent = state.activeData.sourceFile
                ? `Published ${state.activeData.sourceFile} — going live for everyone in ~30 seconds.`
                : 'Published — going live for everyone in ~30 seconds.';
        } else {
            els.overrideBannerText.textContent = state.activeData.sourceFile
                ? `Previewing imported file: ${state.activeData.sourceFile}`
                : 'Previewing imported Excel file on this device.';
        }
        els.overrideBanner.hidden = false;
    } else {
        els.overrideBanner.hidden = true;
    }

    const footerParts = [];
    if (state.activeData.sourceFile) {
        footerParts.push(`Source: ${state.activeData.sourceFile}`);
    }
    if (state.activeData.generatedAt) {
        const dt = new Date(state.activeData.generatedAt);
        if (!Number.isNaN(dt.getTime())) {
            footerParts.push(`Updated ${dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`);
        }
    }
    els.footerSource.textContent = footerParts.join(' · ');
}

function createClassCard(item, courseMap, liveState) {
    const typeInfo = TYPE_META[item.type] || TYPE_META.Other;
    const card = document.createElement('article');
    card.className = `timetable-card ${typeInfo.className}`;
    if (liveState === 'live') card.classList.add('is-live');

    // Top row: time + status + badges
    const top = document.createElement('div');
    top.className = 'card-top';

    const timeWrap = document.createElement('div');
    timeWrap.className = 'card-time-wrap';

    const timeEl = document.createElement('span');
    timeEl.className = 'card-time';
    timeEl.textContent = item.time.replace('-', ' – ');
    timeWrap.appendChild(timeEl);

    if (liveState === 'live') {
        const livePill = document.createElement('span');
        livePill.className = 'status-pill live';
        livePill.textContent = 'Now';
        timeWrap.appendChild(livePill);
    } else if (liveState === 'next') {
        const nextPill = document.createElement('span');
        nextPill.className = 'status-pill next';
        nextPill.textContent = 'Up Next';
        timeWrap.appendChild(nextPill);
    }

    const badges = document.createElement('div');
    badges.className = 'badge-group';

    if (item.group) {
        const groupBadge = document.createElement('span');
        groupBadge.className = 'batch-badge';
        groupBadge.textContent = item.group;
        badges.appendChild(groupBadge);
    }

    const typeBadge = document.createElement('span');
    typeBadge.className = 'type-badge';
    typeBadge.textContent = typeInfo.label;
    badges.appendChild(typeBadge);

    top.append(timeWrap, badges);

    // Body: Subject title + code + faculty + venue
    const body = document.createElement('div');
    body.className = 'card-body';

    const subjectRow = document.createElement('div');
    subjectRow.className = 'subject-row';

    const subjectTitle = document.createElement('h3');
    subjectTitle.className = 'subject-name';
    subjectTitle.textContent = item.courseName || item.courseCode;
    subjectRow.appendChild(subjectTitle);

    if (item.courseCode && item.courseCode !== item.courseName) {
        const codeEl = document.createElement('span');
        codeEl.className = 'code-badge';
        codeEl.textContent = item.courseCode;
        subjectRow.appendChild(codeEl);
    }

    body.appendChild(subjectRow);

    const metaList = document.createElement('div');
    metaList.className = 'card-meta';

    const facultyDisplay = formatFacultyDisplay(item, courseMap);
    if (facultyDisplay) {
        const facLine = document.createElement('div');
        facLine.className = 'meta-line';
        facLine.appendChild(createSvgIcon(PERSON_ICON));
        const facText = document.createElement('span');
        facText.textContent = facultyDisplay;
        facLine.appendChild(facText);
        metaList.appendChild(facLine);
    }

    const venueDisplay = formatVenueDisplay(item.venue);
    if (venueDisplay) {
        const venueLine = document.createElement('div');
        venueLine.className = 'meta-line';
        venueLine.appendChild(createSvgIcon(LOCATION_ICON));
        const venueText = document.createElement('strong');
        venueText.textContent = venueDisplay;
        venueLine.appendChild(venueText);
        metaList.appendChild(venueLine);
    }

    if (metaList.childElementCount > 0) {
        body.appendChild(metaList);
    }

    card.append(top, body);
    return card;
}

function renderSchedule(section) {
    const today = getTodayWeekday();
    const isToday = state.day === today;
    const nowMin = getCurrentMinutes();

    els.scheduleHeading.textContent = isToday ? `${state.day} (Today)` : state.day;

    const courseMap = new Map((section.courses || []).map(c => [c.code, c]));
    const filtered = (section.classes || []).filter(item => {
        if (item.day !== state.day) return false;
        if (state.batch === 'ALL' || !item.group) return true;
        return item.group === state.batch;
    });

    // Count distinct time blocks rather than double-counting G1+G2 when viewing All
    const uniqueSlots = new Set(filtered.map(item => `${item.startMin}-${item.endMin}`)).size;
    els.classCount.textContent = uniqueSlots === 1 ? '1 session' : `${uniqueSlots} sessions`;

    els.cardsContainer.replaceChildren();

    if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = 'No classes scheduled for this day.';
        els.cardsContainer.appendChild(empty);
        return;
    }

    // Identify the next upcoming slot if viewing today
    let nextStartMin = null;
    if (isToday) {
        const hasLive = filtered.some(item => nowMin >= item.startMin && nowMin < item.endMin);
        if (!hasLive) {
            const upcoming = filtered.find(item => item.startMin > nowMin);
            if (upcoming) nextStartMin = upcoming.startMin;
        }
    }

    const lunch = section.lunch;
    let lunchRendered = false;

    for (const item of filtered) {
        if (lunch && !lunchRendered && item.startMin >= lunch.endMin) {
            const hasBeforeLunch = filtered.some(c => c.endMin <= lunch.startMin);
            if (hasBeforeLunch) {
                const divider = document.createElement('div');
                divider.className = 'lunch-divider';
                divider.textContent = `${lunch.time.replace('-', ' – ')} · Lunch Break`;
                els.cardsContainer.appendChild(divider);
                lunchRendered = true;
            }
        }

        let liveState = null;
        if (isToday) {
            if (nowMin >= item.startMin && nowMin < item.endMin) {
                liveState = 'live';
            } else if (nextStartMin !== null && item.startMin === nextStartMin) {
                liveState = 'next';
            }
        }

        els.cardsContainer.appendChild(createClassCard(item, courseMap, liveState));
    }
}

function renderDetailsPanel(section) {
    els.detailsContent.replaceChildren();

    const mentorItems = [];
    if (section.meta?.programLeader) {
        mentorItems.push({ role: 'Program Leader', name: section.meta.programLeader });
    }
    (section.meta?.mentors || []).forEach((name, idx) => {
        mentorItems.push({ role: `Class Mentor ${idx + 1}`, name });
    });

    if (mentorItems.length > 0) {
        const grid = document.createElement('div');
        grid.className = 'mentor-grid';
        for (const info of mentorItems) {
            const box = document.createElement('div');
            box.className = 'mentor-item';
            const role = document.createElement('div');
            role.className = 'mentor-role';
            role.textContent = info.role;
            const name = document.createElement('div');
            name.className = 'mentor-name';
            name.textContent = info.name;
            box.append(role, name);
            grid.appendChild(box);
        }
        els.detailsContent.appendChild(grid);
    }

    if (section.courses?.length) {
        const list = document.createElement('ul');
        list.className = 'legend-list';
        for (const course of section.courses) {
            const li = document.createElement('li');
            li.className = 'legend-item';

            const top = document.createElement('div');
            top.className = 'legend-top';

            const code = document.createElement('span');
            code.className = 'code-badge';
            code.textContent = course.code;

            const name = document.createElement('strong');
            name.textContent = course.name;

            top.append(code, name);
            li.appendChild(top);

            if (course.faculty) {
                const fac = document.createElement('span');
                fac.className = 'legend-faculty';
                fac.textContent = course.faculty;
                li.appendChild(fac);
            }

            list.appendChild(li);
        }
        els.detailsContent.appendChild(list);
    }
}

function renderAll() {
    const section = getCurrentSection();
    if (!section) return;
    state.sectionId = section.id;

    populateSectionSelect();
    renderHeader(section);
    renderBatchControls(section);
    renderDayPills(section);
    renderSchedule(section);
    renderDetailsPanel(section);
}

function activateDataset(data, { isCustom, isPendingDeploy = false, preferredSection }) {
    state.activeData = data;
    state.isCustom = isCustom;
    state.isPendingDeploy = isPendingDeploy;

    const params = new URLSearchParams(window.location.search);
    const savedSection = preferredSection || params.get('section') || safeStorageGet(STORAGE_KEYS.section);
    const sectionIds = data.sections.map(s => s.id);
    state.sectionId = sectionIds.includes(savedSection) ? savedSection : sectionIds[0];

    const savedBatch = (params.get('batch') || safeStorageGet(STORAGE_KEYS.batch) || 'ALL').toUpperCase();
    state.batch = ['ALL', 'G1', 'G2'].includes(savedBatch) ? savedBatch : 'ALL';

    const today = getTodayWeekday();
    const section = getCurrentSection();
    state.day = section?.days?.includes(today) ? today : (section?.days?.[0] || 'Monday');

    renderAll();
}

function showImportFeedback(message, kind = 'info', link = null) {
    els.importFeedback.replaceChildren();
    const text = document.createTextNode(message);
    els.importFeedback.appendChild(text);
    if (link && typeof link.url === 'string' && link.url.startsWith('https://github.com/')) {
        els.importFeedback.appendChild(document.createTextNode(' '));
        const a = document.createElement('a');
        a.href = link.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = link.label;
        els.importFeedback.appendChild(a);
    }
    els.importFeedback.className = `import-feedback${kind === 'error' ? ' is-error' : kind === 'success' ? ' is-success' : ''}`;
    els.importFeedback.hidden = false;
}

function resetImportDialog() {
    state.pendingImport = null;
    state.pendingFile = null;
    els.fileInput.value = '';
    els.publishPasscode.value = '';
    els.publishLiveBtn.disabled = false;
    els.publishLiveBtn.textContent = 'Publish for everyone';
    els.importFeedback.hidden = true;
    els.importPreview.hidden = true;
}

function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

async function handleExcelFile(file) {
    if (!file) return;
    els.importPreview.hidden = true;
    state.pendingFile = null;

    if (file.size > MAX_UPLOAD_BYTES) {
        showImportFeedback('Excel file is larger than 3 MB. Please use a smaller .xlsx file.', 'error');
        return;
    }

    showImportFeedback(`Reading "${file.name}"…`);

    try {
        const buffer = await file.arrayBuffer();
        const parsed = await parseTimetableWorkbook(buffer, {
            sourceFile: file.name,
            generatedAt: new Date().toISOString()
        });
        state.pendingImport = parsed;
        state.pendingFile = { name: file.name, buffer };

        const sectionNames = parsed.sections.map(s => s.id).join(', ');
        const totalClasses = parsed.sections.reduce((sum, s) => sum + s.classes.length, 0);
        els.importPreviewTitle.textContent = `Found ${parsed.sections.length} section${parsed.sections.length === 1 ? '' : 's'}: ${sectionNames}`;
        const metaParts = [];
        if (parsed.meta.semester) metaParts.push(`${parsed.meta.semester} Semester`);
        if (parsed.meta.effectiveFrom) metaParts.push(`w.e.f. ${parsed.meta.effectiveFrom}`);
        metaParts.push(`${totalClasses} class blocks`);
        els.importPreviewMeta.textContent = metaParts.join(' · ');

        showImportFeedback('Parsed successfully. Enter the admin passcode to publish live, or preview on this device.', 'success');
        els.importPreview.hidden = false;
    } catch (err) {
        state.pendingImport = null;
        state.pendingFile = null;
        showImportFeedback(err.message || 'Could not parse that Excel file.', 'error');
    }
}

async function handlePublishLive(event) {
    event.preventDefault();
    if (!state.pendingFile) {
        showImportFeedback('Choose an .xlsx file first.', 'error');
        return;
    }

    const passcode = els.publishPasscode.value;
    if (!passcode) {
        showImportFeedback('Enter the admin passcode to publish live for everyone.', 'error');
        els.publishPasscode.focus();
        return;
    }

    els.publishLiveBtn.disabled = true;
    els.publishLiveBtn.textContent = 'Publishing…';
    showImportFeedback('Uploading and publishing timetable for everyone…');

    try {
        const response = await fetch('./api/publish', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                filename: state.pendingFile.name,
                xlsxBase64: arrayBufferToBase64(state.pendingFile.buffer),
                passcode
            })
        });

        let payload = null;
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }

        if (!response.ok) {
            if (response.status === 404 && !payload?.error) {
                throw new Error('Live publishing runs on the deployed Vercel site (/api/publish). You can still click "Preview on this device" locally.');
            }
            throw new Error(payload?.error || `Publish failed (HTTP ${response.status}).`);
        }

        els.publishPasscode.value = '';
        if (payload?.data) {
            safeStorageSet(
                STORAGE_KEYS.customData,
                JSON.stringify({ data: payload.data, isPendingDeploy: true })
            );
            activateDataset(payload.data, {
                isCustom: true,
                isPendingDeploy: true,
                preferredSection: state.sectionId
            });
        }

        const sectionsText = (payload?.sectionIds || []).join(', ');
        const msg = `Published ${sectionsText}! Vercel is redeploying — it will be live for everyone in ~30 seconds.`;
        showImportFeedback(
            msg,
            'success',
            payload?.commitUrl ? { label: 'View commit', url: payload.commitUrl } : null
        );
        announce(`Published timetable for ${sectionsText}`);
    } catch (err) {
        showImportFeedback(err.message || 'Could not publish timetable.', 'error');
    } finally {
        els.publishLiveBtn.disabled = false;
        els.publishLiveBtn.textContent = 'Publish for everyone';
    }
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

function bindEvents() {
    els.sectionSelect.addEventListener('change', () => {
        state.sectionId = els.sectionSelect.value;
        safeStorageSet(STORAGE_KEYS.section, state.sectionId);
        updateUrlParams();
        renderAll();
        announce(`Switched to ${state.sectionId}`);
    });

    els.resetDataBtn.addEventListener('click', () => {
        safeStorageRemove(STORAGE_KEYS.customData);
        if (state.officialData) {
            activateDataset(state.officialData, { isCustom: false, preferredSection: state.sectionId });
            announce('Reset to official timetable');
        }
    });

    els.openImportBtn.addEventListener('click', () => {
        resetImportDialog();
        els.importDialog.showModal();
    });

    els.importDialog.addEventListener('close', () => {
        els.importDialog.returnValue = '';
    });

    setupDialogLightDismiss(els.importDialog);

    els.fileInput.addEventListener('change', () => {
        const file = els.fileInput.files?.[0];
        if (file) handleExcelFile(file);
    });

    ['dragenter', 'dragover'].forEach(evtName => {
        els.dropzone.addEventListener(evtName, (e) => {
            e.preventDefault();
            els.dropzone.classList.add('is-dragover');
        });
    });

    ['dragleave', 'drop'].forEach(evtName => {
        els.dropzone.addEventListener(evtName, (e) => {
            e.preventDefault();
            els.dropzone.classList.remove('is-dragover');
        });
    });

    els.dropzone.addEventListener('drop', (e) => {
        const file = e.dataTransfer?.files?.[0];
        if (file) handleExcelFile(file);
    });

    els.publishForm.addEventListener('submit', handlePublishLive);

    els.applyImportBtn.addEventListener('click', () => {
        if (!state.pendingImport) return;
        safeStorageSet(
            STORAGE_KEYS.customData,
            JSON.stringify({ data: state.pendingImport, isPendingDeploy: false })
        );
        activateDataset(state.pendingImport, {
            isCustom: true,
            isPendingDeploy: false,
            preferredSection: state.sectionId
        });
        els.importDialog.close();
        announce(`Previewing imported timetable with ${state.pendingImport.sections.length} sections`);
    });

    els.downloadJsonBtn.addEventListener('click', () => {
        if (!state.pendingImport) return;
        const blob = new Blob([`${JSON.stringify(state.pendingImport, null, 2)}\n`], {
            type: 'application/json'
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'timetable.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    });

    // Refresh "Now / Up Next" indicator every minute while the page stays open
    window.setInterval(() => {
        const section = getCurrentSection();
        if (section && state.day === getTodayWeekday()) {
            renderSchedule(section);
        }
    }, 60_000);
}

async function init() {
    bindEvents();

    try {
        const response = await fetch('./data/timetable.json', { cache: 'no-cache' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        state.officialData = await response.json();
    } catch (err) {
        console.error('Failed to load timetable.json:', err);
        els.pageSubtitle.textContent = 'Could not load timetable data.';
        const errBox = document.createElement('div');
        errBox.className = 'empty-state is-error';
        errBox.textContent = 'Failed to load data/timetable.json. Make sure the site is served over HTTP(S) or import an .xlsx file directly.';
        els.cardsContainer.replaceChildren(errBox);
        return;
    }

    const customRaw = safeStorageGet(STORAGE_KEYS.customData);
    if (customRaw) {
        try {
            const parsedStorage = JSON.parse(customRaw);
            // Support both wrapped { data, isPendingDeploy } and legacy raw timetable object
            const customData = parsedStorage?.data || parsedStorage;
            const isPendingDeploy = Boolean(parsedStorage?.isPendingDeploy);
            const hasSections = Array.isArray(customData?.sections) && customData.sections.length > 0;

            if (hasSections) {
                const officialTime = Date.parse(state.officialData?.generatedAt || '');
                const customTime = Date.parse(customData?.generatedAt || '');
                const deployCaughtUp = isPendingDeploy &&
                    Number.isFinite(officialTime) &&
                    Number.isFinite(customTime) &&
                    officialTime >= customTime;

                if (deployCaughtUp) {
                    safeStorageRemove(STORAGE_KEYS.customData);
                } else {
                    activateDataset(customData, { isCustom: true, isPendingDeploy });
                    return;
                }
            }
        } catch {
            safeStorageRemove(STORAGE_KEYS.customData);
        }
    }

    activateDataset(state.officialData, { isCustom: false, isPendingDeploy: false });
}

init();
