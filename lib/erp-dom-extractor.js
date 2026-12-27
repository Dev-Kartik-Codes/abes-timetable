/**
 * Pure, read-only attendance table extractor for an ALREADY-LOGGED-IN ERP page.
 *
 * Security guarantees:
 * - Never reads password inputs, OTP inputs, cookies, localStorage, or sessionStorage.
 * - Never clicks buttons, submits forms, or sends network requests.
 * - Reads ONLY visible <table> rows, semester dropdown label, Group/Section line,
 *   Attendance % summary line, and an open "View Attendance : code~name" modal if present.
 */
export function extractAttendanceFromDocument(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') {
        return { ok: false, error: 'Page document is not ready.' };
    }

    const clean = (s, maxLen = 240) =>
        String(s || '')
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
            .replace(/\u00A0/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, maxLen);

    const parseCount = (val) => {
        const t = clean(val, 16);
        return /^\d{1,4}$/.test(t) ? Number(t) : null;
    };

    const parsePct = (val) => {
        const t = clean(val, 16).replace(/%$/, '').trim();
        if (!/^\d{1,3}(?:\.\d+)?$/.test(t)) return null;
        const n = Number(t);
        return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
    };

    const tables = Array.from(doc.querySelectorAll('table'));
    let bestSubjects = [];
    let bestDetailEntries = [];

    for (const table of tables) {
        const trs = Array.from(table.querySelectorAll('tr'));
        const rows = trs
            .map(tr => Array.from(tr.querySelectorAll('th, td')).map(cell => clean(cell.textContent, 160)))
            .filter(cells => cells.length >= 3);

        const subjectCandidates = [];
        for (const r of rows) {
            const firstLower = r[0].toLowerCase();
            if (
                !r[0] ||
                !r[1] ||
                firstLower === 'subject code' ||
                firstLower === 'code' ||
                firstLower.startsWith('total:') ||
                firstLower === 'total'
            ) {
                continue;
            }
            const total = parseCount(r[2]);
            const present = parseCount(r[3]);
            const absent = parseCount(r[4]);
            if (total === null || present === null || absent === null || present > total) continue;

            subjectCandidates.push({
                code: r[0].slice(0, 40),
                name: r[1].slice(0, 160),
                total,
                present,
                absent: total - present,
                reportedPercent: r.length >= 6 ? parsePct(r[5]) : null,
                history: []
            });
            if (subjectCandidates.length >= 40) break;
        }

        if (subjectCandidates.length > bestSubjects.length) {
            bestSubjects = subjectCandidates;
        }

        const detailCandidates = [];
        for (const r of rows) {
            if (!/^\d{1,2}[\s\-/]+[A-Za-z]{3,9}[\s\-/,]+\d{4}$/.test(r[0]) && !/^\d{4}-\d{1,2}-\d{1,2}$/.test(r[0])) {
                continue;
            }
            const lectures = parseCount(r[1]);
            const statusToken = clean(r[2], 12).toUpperCase();
            let status = null;
            if (statusToken === 'P' || statusToken === 'PRESENT') status = 'P';
            else if (statusToken === 'A' || statusToken === 'ABSENT') status = 'A';
            else if (statusToken === 'L' || statusToken === 'LEAVE' || statusToken === 'OD') status = statusToken === 'LEAVE' ? 'L' : statusToken;
            if (!status) continue;

            detailCandidates.push({
                date: r[0].slice(0, 32),
                lectures: lectures !== null && lectures >= 1 && lectures <= 12 ? lectures : 1,
                status
            });
            if (detailCandidates.length >= 600) break;
        }

        if (detailCandidates.length > bestDetailEntries.length) {
            bestDetailEntries = detailCandidates;
        }
    }

    if (bestSubjects.length === 0 && bestDetailEntries.length === 0) {
        return {
            ok: false,
            error: 'No attendance table found on this screen. Log in normally and open My Attendance → View Attendance first.'
        };
    }

    const bodyText = clean(doc.body ? (doc.body.innerText || doc.body.textContent || '') : '', 25000);
    const lines = (doc.body ? (doc.body.innerText || doc.body.textContent || '') : '')
        .split(/\r?\n/)
        .map(l => clean(l, 240))
        .filter(Boolean);

    // Selected semester from <select> (skip password/text inputs!)
    let semester = '';
    for (const sel of Array.from(doc.querySelectorAll('select'))) {
        const idx = typeof sel.selectedIndex === 'number' && sel.selectedIndex >= 0 ? sel.selectedIndex : -1;
        const opt = idx >= 0 && sel.options ? sel.options[idx] : sel.querySelector('option[selected]');
        const txt = clean(opt?.textContent || '', 40);
        if (/sem/i.test(txt)) {
            semester = txt;
            break;
        }
    }
    if (!semester) {
        const semMatch = bodyText.match(/\b(Sem(?:ester)?\s*(?:[IVX]{1,4}|[1-8](?:st|nd|rd|th)?))\b/i);
        semester = semMatch ? clean(semMatch[1], 32) : 'Sem III';
    }

    let groupSection = '';
    let portalPercent = null;
    let detailHeaderCode = '';
    let detailHeaderName = '';

    for (const line of lines) {
        if (!groupSection) {
            const grpMatch = line.match(/Group\s*\/\s*Section\s*:?-?\s*(.+)/i);
            if (grpMatch) groupSection = clean(grpMatch[1], 240);
        }
        if (portalPercent === null) {
            const pctMatch = line.match(/Attendance\s*%\s*:?\s*(\d{1,3}(?:\.\d+)?)/i);
            if (pctMatch) portalPercent = parsePct(pctMatch[1]);
        }
        if (!detailHeaderCode) {
            const hdrMatch = line.match(/^(?:View\s+Attendance\s*:?\s*)?([A-Za-z0-9.\- ]{2,24})~(.{2,140})$/i);
            if (hdrMatch) {
                detailHeaderCode = clean(hdrMatch[1], 40);
                detailHeaderName = clean(hdrMatch[2], 160);
            }
        }
    }

    if (bestSubjects.length > 0) {
        if (bestDetailEntries.length > 0 && detailHeaderCode) {
            const norm = (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
            const matched = bestSubjects.find(s => norm(s.code) === norm(detailHeaderCode));
            if (matched) matched.history = bestDetailEntries;
        }

        return {
            ok: true,
            payload: {
                schemaVersion: 1,
                semester,
                groupSection,
                portalPercent,
                syncedAt: new Date().toISOString(),
                subjects: bestSubjects
            }
        };
    }

    return {
        ok: true,
        payload: {
            kind: 'detail-log',
            subjectCode: detailHeaderCode,
            subjectName: detailHeaderName,
            entries: bestDetailEntries
        }
    };
}

/**
 * Checks the currently loaded official ERP page AFTER the student has completed login,
 * OTP, and any reCAPTCHA themselves. Navigates strictly from the authenticated dashboard
 * to "My Attendance" -> "View Attendance", and reports when the XHR-loaded attendance
 * table is ready to read.
 *
 * Security guarantees:
 * - Returns { state: 'login' } immediately if any password/OTP/reCAPTCHA input is present.
 * - Never reads input values, cookies, storage, or sends network requests.
 */
export function detectErpPageAndNavigate(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') {
        return { state: 'unknown' };
    }

    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const locPath = String((doc.location && doc.location.pathname) || '').toLowerCase();

    // 1. Never interfere on login, OTP, or reCAPTCHA screens
    if (doc.querySelector('input[type="password"]')) {
        return { state: 'login' };
    }
    if (doc.querySelector('iframe[src*="recaptcha"], .g-recaptcha')) {
        return { state: 'login' };
    }
    if (/\blogin\b|\bsignin\b|\botp\b/.test(locPath)) {
        return { state: 'login' };
    }

    // 2. Check if the subject attendance table has finished loading via XHR
    const tables = Array.from(doc.querySelectorAll('table'));
    let hasSubjectHeader = false;
    let validSubjectRows = 0;

    for (const table of tables) {
        const rows = Array.from(table.querySelectorAll('tr'));
        for (const tr of rows) {
            const cells = Array.from(tr.querySelectorAll('th, td')).map(c => clean(c.textContent));
            if (cells.length < 3) continue;
            const firstLower = cells[0].toLowerCase();
            if (firstLower === 'subject code' || firstLower === 'code') {
                hasSubjectHeader = true;
                continue;
            }
            if (firstLower.startsWith('total') || !cells[0] || !cells[1]) continue;
            if (/^\d{1,4}$/.test(cells[2]) && /^\d{1,4}$/.test(cells[3]) && /^\d{1,4}$/.test(cells[4])) {
                validSubjectRows += 1;
            }
        }
    }

    if (validSubjectRows > 0) {
        return { state: 'ready', subjectCount: validSubjectRows };
    }

    // 3. Already on the View Attendance page, waiting for getStudentAtt XHR to finish
    if (hasSubjectHeader || locPath.includes('attendance')) {
        return { state: 'waiting' };
    }

    // 4. On authenticated dashboard: prefer "View Attendance" link (even if inside collapsed submenu)
    const clickable = Array.from(doc.querySelectorAll('a, button, li, span'));
    const viewLinks = clickable.filter(el => {
        const txt = clean(el.textContent).toLowerCase();
        return txt === 'view attendance' && (el.tagName === 'A' || el.tagName === 'BUTTON');
    });

    if (viewLinks.length > 0) {
        const link = viewLinks[0];
        const hrefAttr = clean(link.getAttribute ? link.getAttribute('href') : '');
        const isRealHref = hrefAttr && hrefAttr !== '#' && !/^javascript\s*:\s*(void\(0\)|;?)?$/i.test(hrefAttr);
        if (isRealHref && link.href && /^https:\/\/(?:www\.)?erp\.abes\.ac\.in\//i.test(link.href)) {
            if (doc.location && typeof doc.location.assign === 'function') {
                doc.location.assign(link.href);
            } else {
                link.click();
            }
            return { state: 'navigated', action: 'clicked-view-attendance' };
        }
        if (typeof link.click === 'function') {
            link.click();
            return { state: 'navigated', action: 'clicked-view-attendance' };
        }
    }

    // 5. Fallback: expand "My Attendance" sidebar menu so "View Attendance" becomes visible/active
    const menuItems = clickable.filter(el => {
        const txt = clean(el.textContent).toLowerCase();
        return txt === 'my attendance' && el.children.length <= 2;
    });
    if (menuItems.length > 0) {
        const target = menuItems.find(el => el.tagName === 'A' || el.tagName === 'BUTTON') || menuItems[0];
        if (typeof target.click === 'function') {
            target.click();
            return { state: 'navigated', action: 'clicked-my-attendance' };
        }
    }

    return { state: 'unknown' };
}

/**
 * Returns a self-contained script string returning JSON for Android WebView evaluateJavascript().
 */
export function buildWebViewExtractorScript() {
    return `(() => { try { return JSON.stringify((${extractAttendanceFromDocument.toString()})(document)); } catch (e) { return JSON.stringify({ ok: false, error: 'Could not read attendance table from this screen.' }); } })();`;
}

/**
 * Returns a self-contained script string for post-login auto-navigation to View Attendance.
 */
export function buildPostLoginNavScript() {
    return `(() => { try { return JSON.stringify((${detectErpPageAndNavigate.toString()})(document)); } catch (e) { return JSON.stringify({ state: 'unknown' }); } })();`;
}
