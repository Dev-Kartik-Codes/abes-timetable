export const ATTENDANCE_SCHEMA_VERSION = 1;
export const DEFAULT_PORTAL_URL = 'https://erp.abes.ac.in';
export const DEFAULT_TARGET_PERCENT = 75;
export const MAX_IMPORT_HASH_LENGTH = 120_000;

const MONTH_INDEX = {
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11
};

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function sanitizeText(value, maxLen = 240) {
    if (typeof value !== 'string') return '';
    return value
        .replace(CONTROL_CHARS_RE, '')
        .replace(/\u00A0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}

export function normalizeCode(code) {
    return sanitizeText(String(code || ''), 40).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function clampNumber(value, min, max, fallback = min) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
}

export function isValidHttpUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return false;
    try {
        const parsed = new URL(value.trim());
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
        return false;
    }
}

export function formatPercent(value, decimals = 2) {
    const num = Number(value);
    if (!Number.isFinite(num)) return '0%';
    const rounded = num.toFixed(decimals).replace(/\.?0+$/, '');
    return `${rounded}%`;
}

/**
 * Exact integer-safe attendance stats relative to targetPercent (e.g. 75).
 */
export function calculateAttendanceStats(presentInput, totalInput, targetInput = DEFAULT_TARGET_PERCENT) {
    const total = Math.max(0, Math.round(Number(totalInput) || 0));
    const present = Math.min(total, Math.max(0, Math.round(Number(presentInput) || 0)));
    const absent = total - present;
    const target = clampNumber(targetInput, 1, 100, DEFAULT_TARGET_PERCENT);
    const targetScaled = Math.round(target * 100); // basis points: 75% => 7500
    const percent = total > 0 ? (present / total) * 100 : 0;

    if (total === 0) {
        return {
            present,
            absent,
            total,
            percent: 0,
            targetPercent: target,
            meetsTarget: true,
            status: 'neutral',
            canMiss: 0,
            needToAttend: 0
        };
    }

    const meetsTarget = present * 10000 >= targetScaled * total;

    if (meetsTarget) {
        let canMiss = Math.max(0, Math.floor((present * 10000) / targetScaled - total));
        while (canMiss > 0 && present * 10000 < targetScaled * (total + canMiss)) {
            canMiss -= 1;
        }
        while (present * 10000 >= targetScaled * (total + canMiss + 1)) {
            canMiss += 1;
        }
        return {
            present,
            absent,
            total,
            percent,
            targetPercent: target,
            meetsTarget: true,
            status: canMiss === 0 ? 'watch' : 'safe',
            canMiss,
            needToAttend: 0
        };
    }

    if (targetScaled >= 10000) {
        return {
            present,
            absent,
            total,
            percent,
            targetPercent: target,
            meetsTarget: false,
            status: 'short',
            canMiss: 0,
            needToAttend: Infinity
        };
    }

    let needToAttend = Math.max(
        1,
        Math.ceil((targetScaled * total - present * 10000) / (10000 - targetScaled))
    );
    while (needToAttend > 1 && (present + needToAttend - 1) * 10000 >= targetScaled * (total + needToAttend - 1)) {
        needToAttend -= 1;
    }
    while ((present + needToAttend) * 10000 < targetScaled * (total + needToAttend)) {
        needToAttend += 1;
    }

    return {
        present,
        absent,
        total,
        percent,
        targetPercent: target,
        meetsTarget: false,
        status: 'short',
        canMiss: 0,
        needToAttend
    };
}

export function formatStatusAdvice(stats) {
    if (stats.total === 0) return 'No lectures recorded yet';
    const tgt = formatPercent(stats.targetPercent, 1);
    if (stats.meetsTarget) {
        if (stats.canMiss === 0) {
            return `On the edge — attend next class to stay ≥ ${tgt}`;
        }
        return `Can miss ${stats.canMiss} more ${stats.canMiss === 1 ? 'class' : 'classes'} (stays ≥ ${tgt})`;
    }
    if (!Number.isFinite(stats.needToAttend)) {
        return `Cannot reach ${tgt} after an absence`;
    }
    return `Attend next ${stats.needToAttend} ${stats.needToAttend === 1 ? 'class' : 'classes'} to reach ${tgt}`;
}

export function computeSemesterSummary(subjects, portalPercent = null) {
    let totalLectures = 0;
    let totalPresent = 0;
    let totalAbsent = 0;
    let percentSum = 0;
    let countedSubjects = 0;

    for (const subject of subjects || []) {
        const total = Math.max(0, Math.round(Number(subject.total) || 0));
        const present = Math.min(total, Math.max(0, Math.round(Number(subject.present) || 0)));
        const absent = total - present;
        totalLectures += total;
        totalPresent += present;
        totalAbsent += absent;
        if (total > 0) {
            percentSum += (present / total) * 100;
            countedSubjects += 1;
        }
    }

    const weightedPercent = totalLectures > 0 ? (totalPresent / totalLectures) * 100 : 0;
    const averagePercent = countedSubjects > 0 ? percentSum / countedSubjects : 0;
    const validPortalPercent =
        portalPercent !== null && portalPercent !== undefined && Number.isFinite(Number(portalPercent))
            ? clampNumber(portalPercent, 0, 100, null)
            : null;

    return {
        totalLectures,
        totalPresent,
        totalAbsent,
        weightedPercent,
        averagePercent,
        portalPercent: validPortalPercent,
        subjectCount: (subjects || []).length
    };
}

/**
 * Parses dates like "06 Oct 2026", "6-Oct-2026", "2026-10-06", "06/10/2026".
 * Returns a numeric YYYYMMDD sortKey (or 0 if unparseable) and normalized display string.
 */
export function parseAttendanceDate(raw) {
    const text = sanitizeText(raw, 40);
    if (!text) return { display: '', sortKey: 0 };

    // "06 Oct 2026" or "06-Oct-2026"
    let match = text.match(/^(\d{1,2})[\s\-/]+([A-Za-z]{3,9})[\s\-/,]+(\d{4})$/);
    if (match) {
        const day = Number(match[1]);
        const month = MONTH_INDEX[match[2].toLowerCase()];
        const year = Number(match[3]);
        if (month !== undefined && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
            const shortMonth = match[2].slice(0, 3);
            const displayMonth = shortMonth.charAt(0).toUpperCase() + shortMonth.slice(1).toLowerCase();
            return {
                display: `${String(day).padStart(2, '0')} ${displayMonth} ${year}`,
                sortKey: year * 10000 + (month + 1) * 100 + day
            };
        }
    }

    // ISO "2026-10-06"
    match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (match) {
        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            return {
                display: `${String(day).padStart(2, '0')} ${names[month - 1]} ${year}`,
                sortKey: year * 10000 + month * 100 + day
            };
        }
    }

    // "06/10/2026" (DD/MM/YYYY - standard Indian format)
    match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (match) {
        const day = Number(match[1]);
        const month = Number(match[2]);
        const year = Number(match[3]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            return {
                display: `${String(day).padStart(2, '0')} ${names[month - 1]} ${year}`,
                sortKey: year * 10000 + month * 100 + day
            };
        }
    }

    return { display: text, sortKey: 0 };
}

function normalizeHistoryStatus(raw) {
    const token = sanitizeText(raw, 20).toUpperCase();
    if (token === 'P' || token === 'PRESENT') return 'P';
    if (token === 'A' || token === 'ABSENT') return 'A';
    if (token === 'L' || token === 'LEAVE' || token === 'OD' || token === 'MEDICAL') return token === 'L' ? 'L' : token;
    return null;
}

function extractCsvCells(line) {
    const cells = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                current += '"';
                i += 1;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (ch === ',' && !inQuotes) {
            cells.push(sanitizeText(current));
            current = '';
        } else {
            current += ch;
        }
    }
    cells.push(sanitizeText(current));
    return cells;
}

function splitRow(line) {
    if (line.includes('\t')) {
        return line.split('\t').map(s => sanitizeText(s));
    }
    if (line.includes('|')) {
        return line.split('|').map(s => sanitizeText(s)).filter(Boolean);
    }
    if (line.includes(',')) {
        const csvCells = extractCsvCells(line);
        if (csvCells.length >= 3) return csvCells;
    }
    return null;
}

function parseIntStrict(value) {
    const clean = sanitizeText(String(value ?? ''), 20);
    if (!/^\d{1,5}$/.test(clean)) return null;
    return Number(clean);
}

function parsePercentStrict(value) {
    const clean = sanitizeText(String(value ?? ''), 20).replace(/%$/, '').trim();
    if (!/^\d{1,3}(?:\.\d+)?$/.test(clean)) return null;
    const num = Number(clean);
    return Number.isFinite(num) && num >= 0 && num <= 100 ? num : null;
}

function isHeaderNoiseLine(line) {
    const lower = line.toLowerCase();
    return (
        lower.startsWith('subject code') ||
        lower.startsWith('att date') ||
        lower.startsWith('showing ') ||
        lower === 'previous' ||
        lower === 'next' ||
        lower === 'my attendance' ||
        lower === 'academic attendance' ||
        lower === 'view attendance' ||
        lower === 'search:' ||
        lower.startsWith('©') ||
        lower.includes('ekdanta-dashboard')
    );
}

/**
 * Safely parse HTML into an inert document without executing scripts or inserting into the live DOM.
 */
function parseHtmlInert(html) {
    if (typeof Document !== 'undefined' && typeof Document.parseHTML === 'function') {
        return Document.parseHTML(html);
    }
    if (typeof DOMParser !== 'undefined') {
        return new DOMParser().parseFromString(html, 'text/html');
    }
    return null;
}

/**
 * Fallback regex HTML table extractor for Node.js tests where DOMParser is unavailable.
 * Only reads plain text content of cells; never renders HTML.
 */
function decodeBasicEntities(text) {
    return text
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'");
}

function extractTablesFromHtmlString(html) {
    const doc = parseHtmlInert(html);
    if (doc) {
        const tables = Array.from(doc.querySelectorAll('table')).map(table =>
            Array.from(table.querySelectorAll('tr')).map(tr =>
                Array.from(tr.querySelectorAll('th, td')).map(cell => sanitizeText(cell.textContent || ''))
            ).filter(row => row.some(Boolean))
        ).filter(rows => rows.length > 0);

        const bodyText = sanitizeText((doc.body?.textContent || '').replace(/\r?\n/g, '\n'));
        const selectedSemester = Array.from(doc.querySelectorAll('select option[selected]'))
            .map(opt => sanitizeText(opt.textContent || ''))
            .find(t => /sem/i.test(t)) || '';

        const rawLines = (doc.body?.textContent || '')
            .replace(/\r?\n/g, '\n')
            .split('\n')
            .map(l => sanitizeText(l))
            .filter(Boolean);

        return { tables, rawLines, bodyText, selectedSemester };
    }

    // Pure-JS fallback for non-DOM environments (Node test runner)
    const cleanHtml = html
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');

    const tables = [];
    const tableRe = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
    let tableMatch;
    while ((tableMatch = tableRe.exec(cleanHtml)) !== null) {
        const rows = [];
        const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
        let trMatch;
        while ((trMatch = trRe.exec(tableMatch[1])) !== null) {
            const cells = [];
            const cellRe = /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;
            let cellMatch;
            while ((cellMatch = cellRe.exec(trMatch[1])) !== null) {
                const text = decodeBasicEntities(cellMatch[1].replace(/<[^>]+>/g, ' '));
                cells.push(sanitizeText(text));
            }
            if (cells.some(Boolean)) rows.push(cells);
        }
        if (rows.length > 0) tables.push(rows);
    }

    const stripped = decodeBasicEntities(cleanHtml.replace(/<\/(?:p|div|tr|li|h[1-6]|option|br)>/gi, '\n').replace(/<[^>]+>/g, ' '));
    const rawLines = stripped.split('\n').map(l => sanitizeText(l)).filter(Boolean);
    const semMatch = cleanHtml.match(/<option\b[^>]*\bselected\b[^>]*>([^<]*sem[^<]*)<\/option>/i);
    const selectedSemester = semMatch ? sanitizeText(decodeBasicEntities(semMatch[1])) : '';
    return { tables, rawLines, bodyText: rawLines.join(' '), selectedSemester };
}

function extractSubjectHeaderFromText(lines) {
    for (const line of lines) {
        const clean = line.replace(/^view\s+attendance\s*:?\s*/i, '').trim();
        const match = clean.match(/^([A-Za-z0-9.\- ]{2,24})~(.{2,140})$/);
        if (match) {
            return {
                subjectCode: sanitizeText(match[1], 40),
                subjectName: sanitizeText(match[2], 160)
            };
        }
    }
    return { subjectCode: '', subjectName: '' };
}

export function normalizeHistoryEntry(raw, fallbackSource = 'erp') {
    if (!raw || typeof raw !== 'object') return null;
    const { display, sortKey } = parseAttendanceDate(raw.date || raw.attDate || '');
    const lectures = clampNumber(raw.lectures ?? raw.noOfLecture ?? 1, 1, 12, 1);
    const status = normalizeHistoryStatus(raw.status || raw.attendance || '');
    if (!display || !status) return null;
    return {
        date: display,
        sortKey: Number(raw.sortKey) > 0 ? Number(raw.sortKey) : sortKey,
        lectures: Math.round(lectures),
        status,
        source: raw.source === 'local' ? 'local' : fallbackSource
    };
}

export function parseDetailLogRows(rows, hintLines = []) {
    const entries = [];
    let skipped = 0;

    for (const rawCells of rows) {
        const cells = rawCells.map(c => sanitizeText(c)).filter(Boolean);
        if (cells.length < 2) continue;
        const firstLower = cells[0].toLowerCase();
        if (firstLower === 'att date' || firstLower === 'date' || firstLower.startsWith('showing ')) {
            continue;
        }

        const dateInfo = parseAttendanceDate(cells[0]);
        if (dateInfo.sortKey === 0) {
            skipped += 1;
            continue;
        }

        let lectures = 1;
        let status = null;

        if (cells.length >= 3) {
            const parsedCount = parseIntStrict(cells[1]);
            if (parsedCount !== null && parsedCount >= 1 && parsedCount <= 12) {
                lectures = parsedCount;
                status = normalizeHistoryStatus(cells[2]);
            } else {
                status = normalizeHistoryStatus(cells[1]) || normalizeHistoryStatus(cells[2]);
            }
        } else {
            status = normalizeHistoryStatus(cells[1]);
        }

        if (!status) {
            skipped += 1;
            continue;
        }

        entries.push({
            date: dateInfo.display,
            sortKey: dateInfo.sortKey,
            lectures,
            status,
            source: 'erp'
        });
    }

    entries.sort((a, b) => a.sortKey - b.sortKey);
    const header = extractSubjectHeaderFromText(hintLines);
    return {
        kind: 'detail-log',
        subjectCode: header.subjectCode,
        subjectName: header.subjectName,
        entries,
        warnings: skipped > 0 ? [`Skipped ${skipped} unrecognized row${skipped === 1 ? '' : 's'}.`] : []
    };
}

/**
 * Parses day-by-day log text pasted from the ERP `[+]` modal (`View Attendance :`).
 */
export function parseDetailLog(rawText) {
    const input = String(rawText || '').trim();
    if (!input) {
        return { kind: 'detail-log', subjectCode: '', subjectName: '', entries: [], warnings: ['No input provided.'] };
    }

    if (/<(?:table|tr|td|html)\b/i.test(input)) {
        const { tables, rawLines } = extractTablesFromHtmlString(input);
        let best = { entries: [] };
        for (const table of tables) {
            const candidate = parseDetailLogRows(table, rawLines);
            if (candidate.entries.length > best.entries.length) {
                best = candidate;
            }
        }
        if (best.entries.length > 0) return best;
    }

    const lines = input
        .split(/\r?\n/)
        .map(l => l.replace(CONTROL_CHARS_RE, '').replace(/\u00A0/g, ' ').trim())
        .filter(Boolean);
    const rows = [];

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const cleanLine = sanitizeText(line);
        if (isHeaderNoiseLine(cleanLine)) continue;

        const split = splitRow(line);
        if (split && split.length >= 2) {
            rows.push(split);
            continue;
        }

        // Space-separated: "06 Oct 2026 1 P" or "06 Oct 2026 P"
        const spaceMatch = cleanLine.match(
            /^(\d{1,2}[\s\-/]+[A-Za-z]{3,9}[\s\-/,]+\d{4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}\/\d{4})\s+(?:(\d{1,2})\s+)?(P|A|L|OD|Present|Absent|Leave)$/i
        );
        if (spaceMatch) {
            rows.push([spaceMatch[1], spaceMatch[2] || '1', spaceMatch[3]]);
            continue;
        }

        // Multi-line wrapped mobile copy:
        // Line i:   06 Oct 2026
        // Line i+1: 1
        // Line i+2: P
        const dateOnly = parseAttendanceDate(cleanLine);
        if (dateOnly.sortKey > 0 && i + 1 < lines.length) {
            const next1 = sanitizeText(lines[i + 1]);
            const nextCount = parseIntStrict(next1);
            if (nextCount !== null && i + 2 < lines.length && normalizeHistoryStatus(lines[i + 2])) {
                rows.push([cleanLine, next1, sanitizeText(lines[i + 2])]);
                i += 2;
                continue;
            }
            if (normalizeHistoryStatus(next1)) {
                rows.push([cleanLine, '1', next1]);
                i += 1;
            }
        }
    }

    return parseDetailLogRows(rows, lines.map(l => sanitizeText(l)));
}

function parseSubjectCells(rawCells, warnings) {
    // Strip trailing empty cells (like the Action [+] column)
    const cells = rawCells.map(c => sanitizeText(c));
    while (cells.length > 0 && cells[cells.length - 1] === '') {
        cells.pop();
    }
    if (cells.length < 4) return null;

    const first = cells[0].toLowerCase();
    if (
        first === 'subject code' ||
        first === 'code' ||
        first.startsWith('total:') ||
        first === 'total' ||
        first === 'total:-'
    ) {
        return null;
    }

    // Standard ERP table: [Code, Name, Total, Present, Absent, Percent?]
    const code = sanitizeText(cells[0], 40);
    const name = sanitizeText(cells[1], 160);
    if (!code || !name) return null;

    let total = null;
    let present = null;
    let absent = null;
    let reportedPercent = null;

    if (cells.length >= 5) {
        total = parseIntStrict(cells[2]);
        present = parseIntStrict(cells[3]);
        absent = parseIntStrict(cells[4]);
        if (cells.length >= 6) {
            reportedPercent = parsePercentStrict(cells[5]);
        }
    } else if (cells.length === 4) {
        total = parseIntStrict(cells[2]);
        present = parseIntStrict(cells[3]);
        if (total !== null && present !== null) {
            absent = Math.max(0, total - present);
        }
    }

    if (total === null || present === null || absent === null) return null;
    if (total > 2000 || present > 2000 || absent > 2000) return null;
    if (present > total) {
        warnings.push(`${code}: present (${present}) exceeded total (${total}); clamped.`);
        present = total;
    }
    if (present + absent !== total) {
        warnings.push(`${code}: present + absent (${present + absent}) didn't equal total (${total}).`);
    }

    return {
        code,
        name,
        total,
        present,
        absent: total - present,
        reportedPercent,
        history: []
    };
}

function extractSemesterMetadata(lines, fallbackSemester = '') {
    let semester = fallbackSemester;
    let groupSection = '';
    let portalPercent = null;

    for (const line of lines) {
        if (!semester) {
            const semMatch = line.match(/\b(Sem(?:ester)?\s*(?:[IVX]{1,4}|[1-8](?:st|nd|rd|th)?))\b/i);
            if (semMatch) {
                semester = sanitizeText(semMatch[1], 32);
            }
        }
        if (!groupSection) {
            const grpMatch = line.match(/Group\s*\/\s*Section\s*:?-?\s*(.+)/i);
            if (grpMatch) {
                groupSection = sanitizeText(grpMatch[1], 240);
            }
        }
        if (portalPercent === null) {
            const pctMatch = line.match(/Attendance\s*%\s*:?\s*(\d{1,3}(?:\.\d+)?)/i);
            if (pctMatch) {
                const parsed = parsePercentStrict(pctMatch[1]);
                if (parsed !== null) portalPercent = parsed;
            }
        }
    }

    return {
        semester: semester || 'Sem III',
        groupSection,
        portalPercent
    };
}

export function normalizeSubjectRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const code = sanitizeText(String(raw.code || ''), 40);
    const name = sanitizeText(String(raw.name || code), 160);
    if (!code && !name) return null;

    const total = clampNumber(Math.round(Number(raw.total) || 0), 0, 5000, 0);
    const present = clampNumber(Math.round(Number(raw.present) || 0), 0, total, 0);
    const localPresentDelta = clampNumber(Math.round(Number(raw.localPresentDelta) || 0), 0, 500, 0);
    const localAbsentDelta = clampNumber(Math.round(Number(raw.localAbsentDelta) || 0), 0, 500, 0);
    const reportedPercent = raw.reportedPercent !== undefined && raw.reportedPercent !== null
        ? parsePercentStrict(raw.reportedPercent)
        : null;

    const history = Array.isArray(raw.history)
        ? raw.history.map(item => normalizeHistoryEntry(item)).filter(Boolean).slice(-600)
        : [];
    history.sort((a, b) => a.sortKey - b.sortKey);

    return {
        code: code || name.slice(0, 16),
        name: name || code,
        total,
        present,
        absent: total - present,
        reportedPercent,
        localPresentDelta,
        localAbsentDelta,
        history
    };
}

export function validateAttendanceDataset(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const rawSemesters = Array.isArray(raw.semesters)
        ? raw.semesters
        : Array.isArray(raw.subjects)
            ? [{
                id: sanitizeText(raw.semester || 'Sem III', 40) || 'Sem III',
                label: sanitizeText(raw.semester || 'Sem III', 40) || 'Sem III',
                groupSection: sanitizeText(raw.groupSection || '', 240),
                portalPercent: raw.portalPercent ?? null,
                syncedAt: typeof raw.syncedAt === 'string' ? raw.syncedAt : new Date().toISOString(),
                subjects: raw.subjects
            }]
            : null;

    if (!rawSemesters || rawSemesters.length === 0) return null;

    const semesters = [];
    for (const sem of rawSemesters.slice(0, 16)) {
        if (!sem || typeof sem !== 'object' || !Array.isArray(sem.subjects)) continue;
        const label = sanitizeText(String(sem.label || sem.id || 'Sem III'), 40) || 'Sem III';
        const id = sanitizeText(String(sem.id || label), 40) || label;
        const subjects = sem.subjects.map(normalizeSubjectRecord).filter(Boolean).slice(0, 40);
        if (subjects.length === 0) continue;

        semesters.push({
            id,
            label,
            groupSection: sanitizeText(String(sem.groupSection || ''), 240),
            portalPercent: sem.portalPercent !== null && sem.portalPercent !== undefined
                ? parsePercentStrict(sem.portalPercent)
                : null,
            syncedAt: typeof sem.syncedAt === 'string' && !Number.isNaN(Date.parse(sem.syncedAt))
                ? sem.syncedAt
                : new Date().toISOString(),
            subjects
        });
    }

    if (semesters.length === 0) return null;

    return {
        schemaVersion: ATTENDANCE_SCHEMA_VERSION,
        portalUrl: isValidHttpUrl(raw.portalUrl) ? raw.portalUrl.trim() : DEFAULT_PORTAL_URL,
        targetPercent: clampNumber(raw.targetPercent, 1, 100, DEFAULT_TARGET_PERCENT),
        activeSemesterId: semesters.some(s => s.id === raw.activeSemesterId)
            ? raw.activeSemesterId
            : semesters[0].id,
        isSample: Boolean(raw.isSample),
        semesters
    };
}

/**
 * Smart auto-detect parser for JSON backup, bookmarklet payload, saved HTML, TSV, CSV,
 * copied portal text, or day-by-day `[+]` modal logs.
 */
export function parsePortalText(rawText) {
    const input = String(rawText || '').trim();
    if (!input) {
        return { kind: 'error', error: 'Paste the attendance table from the ERP portal (or select a saved file) first.' };
    }

    // 1. JSON backup / bookmarklet export
    if (input.startsWith('{') || input.startsWith('[')) {
        try {
            const parsed = JSON.parse(input);
            const maybeWrapped = Array.isArray(parsed) ? { subjects: parsed } : parsed;
            if (maybeWrapped?.kind === 'detail-log' && Array.isArray(maybeWrapped.entries)) {
                return {
                    kind: 'detail-log',
                    subjectCode: sanitizeText(maybeWrapped.subjectCode || '', 40),
                    subjectName: sanitizeText(maybeWrapped.subjectName || '', 160),
                    entries: maybeWrapped.entries.map(e => normalizeHistoryEntry(e)).filter(Boolean),
                    warnings: []
                };
            }
            // Single-semester ERP snapshot (bookmarklet / Android WebView) merges cleanly
            // without wiping other saved semesters or existing day-by-day [+] logs.
            if (!Array.isArray(maybeWrapped?.semesters) && Array.isArray(maybeWrapped?.subjects)) {
                const validated = validateAttendanceDataset(maybeWrapped);
                if (validated) {
                    const firstSem = validated.semesters[0];
                    return {
                        kind: 'summary',
                        semester: firstSem.label,
                        groupSection: firstSem.groupSection,
                        portalPercent: firstSem.portalPercent,
                        subjects: firstSem.subjects,
                        warnings: []
                    };
                }
            }
            const validated = validateAttendanceDataset(maybeWrapped);
            if (validated) {
                const firstSem = validated.semesters[0];
                return {
                    kind: 'dataset',
                    dataset: validated,
                    semester: firstSem.label,
                    groupSection: firstSem.groupSection,
                    portalPercent: firstSem.portalPercent,
                    subjects: firstSem.subjects,
                    warnings: []
                };
            }
        } catch {
            // Fall through to HTML/text parsing
        }
    }

    const warnings = [];

    // 2. Saved HTML page or pasted HTML table
    if (/<(?:table|tr|td|html|tbody)\b/i.test(input)) {
        const { tables, rawLines, selectedSemester } = extractTablesFromHtmlString(input);
        let bestSubjects = [];
        let detailLog = null;

        for (const table of tables) {
            const localWarnings = [];
            const candidate = [];
            for (const row of table) {
                const subject = parseSubjectCells(row, localWarnings);
                if (subject) candidate.push(subject);
            }
            if (candidate.length > bestSubjects.length) {
                bestSubjects = candidate;
                warnings.length = 0;
                warnings.push(...localWarnings);
            }

            if (candidate.length === 0) {
                const logCandidate = parseDetailLogRows(table, rawLines);
                if (logCandidate.entries.length > (detailLog?.entries.length || 0)) {
                    detailLog = logCandidate;
                }
            }
        }

        if (bestSubjects.length > 0) {
            const meta = extractSemesterMetadata(rawLines, selectedSemester);
            if (detailLog && detailLog.entries.length > 0 && detailLog.subjectCode) {
                const targetCode = normalizeCode(detailLog.subjectCode);
                const targetSub = bestSubjects.find(s => normalizeCode(s.code) === targetCode);
                if (targetSub) {
                    targetSub.history = detailLog.entries;
                }
            }
            return {
                kind: 'summary',
                ...meta,
                subjects: bestSubjects,
                warnings
            };
        }

        if (detailLog && detailLog.entries.length > 0) {
            return detailLog;
        }
    }

    // 3. Plain text / TSV / CSV / space-separated / mobile wrapped paste
    const rawLines = input
        .split(/\r?\n/)
        .map(l => l.replace(CONTROL_CHARS_RE, '').replace(/\u00A0/g, ' ').trim())
        .filter(Boolean);
    const cleanLines = rawLines.map(l => sanitizeText(l));
    const meta = extractSemesterMetadata(cleanLines);
    const subjects = [];
    const seenCodes = new Set();

    const pushUniqueSubject = (subject) => {
        if (!subject) return;
        const key = `${normalizeCode(subject.code)}::${subject.name.toLowerCase()}`;
        if (seenCodes.has(key)) return;
        seenCodes.add(key);
        subjects.push(subject);
    };

    for (let i = 0; i < rawLines.length; i += 1) {
        const line = rawLines[i];
        const cleanLine = cleanLines[i];
        if (isHeaderNoiseLine(cleanLine) || /^total\s*:?-?/i.test(cleanLine) || /^attendance\s*%/i.test(cleanLine) || /^group\s*\/\s*section/i.test(cleanLine)) {
            continue;
        }

        const split = splitRow(line);
        if (split && split.length >= 4) {
            const subject = parseSubjectCells(split, warnings);
            if (subject) {
                pushUniqueSubject(subject);
                continue;
            }
        }

        // Single-line space-separated row: "25CS301 OOPS with C++ 55 43 12 78.18"
        const spaceMatch = cleanLine.match(
            /^([A-Za-z0-9][A-Za-z0-9.\-]{1,18}|HCL\s+Tech\.?)\s+(.{2,140}?)\s+(\d{1,4})\s+(\d{1,4})\s+(\d{1,4})(?:\s+(\d{1,3}(?:\.\d+)?)\s*%?)?$/i
        );
        if (spaceMatch) {
            const subject = parseSubjectCells(
                [spaceMatch[1], spaceMatch[2], spaceMatch[3], spaceMatch[4], spaceMatch[5], spaceMatch[6] || ''],
                warnings
            );
            if (subject) {
                pushUniqueSubject(subject);
                continue;
            }
        }

        // Wrapped mobile paste:
        // Line i:   25CS301
        // Line i+1: OOPS with C++
        // Line i+2: 55 43 12 78.18  (OR lines i+2..i+4 are 55, 43, 12)
        if (
            /^([A-Za-z0-9]{4,14}|HCL\s+Tech\.?)$/i.test(cleanLine) &&
            i + 2 < cleanLines.length &&
            !/^\d+$/.test(cleanLines[i + 1])
        ) {
            const numsInline = cleanLines[i + 2].match(/^(\d{1,4})\s+(\d{1,4})\s+(\d{1,4})(?:\s+(\d{1,3}(?:\.\d+)?)\s*%?)?$/);
            if (numsInline) {
                const subject = parseSubjectCells(
                    [cleanLine, cleanLines[i + 1], numsInline[1], numsInline[2], numsInline[3], numsInline[4] || ''],
                    warnings
                );
                if (subject) {
                    pushUniqueSubject(subject);
                    i += 2;
                    continue;
                }
            }

            if (i + 4 < cleanLines.length) {
                const t = parseIntStrict(cleanLines[i + 2]);
                const p = parseIntStrict(cleanLines[i + 3]);
                const a = parseIntStrict(cleanLines[i + 4]);
                if (t !== null && p !== null && a !== null && p <= t) {
                    const pct = i + 5 < cleanLines.length ? parsePercentStrict(cleanLines[i + 5]) : null;
                    const subject = parseSubjectCells(
                        [cleanLine, cleanLines[i + 1], String(t), String(p), String(a), pct !== null ? String(pct) : ''],
                        warnings
                    );
                    if (subject) {
                        pushUniqueSubject(subject);
                        i += pct !== null ? 5 : 4;
                    }
                }
            }
        }
    }

    if (subjects.length > 0) {
        return {
            kind: 'summary',
            ...meta,
            subjects,
            warnings
        };
    }

    // 4. Maybe the student pasted a `[+]` day-by-day popup log directly!
    const detailLog = parseDetailLog(input);
    if (detailLog.entries.length > 0) {
        return detailLog;
    }

    return {
        kind: 'error',
        error: 'Could not detect any attendance rows. Copy the full subject table (Subject Code through %) from My Attendance → View Attendance, or paste a day-by-day subject log.'
    };
}

/**
 * Matches a course from data/timetable.json to a subject in the student's ERP attendance list.
 * Handles wildcard codes like 25OE3XX => 25OE310 and aliases like VA => 25VASV301 (Verbal Ability).
 */
export function matchTimetableCourseToAttendance(course, subjects) {
    if (!course || !Array.isArray(subjects) || subjects.length === 0) return null;

    const courseCode = normalizeCode(course.courseCode || course.code || '');
    const courseName = sanitizeText(course.courseName || course.name || '', 160).toLowerCase();
    const isLabCourse = /\b(lab|practical|workshop)\b/i.test(courseName);

    // 1. Exact code match
    if (courseCode && !courseCode.includes('X')) {
        const exact = subjects.find(s => normalizeCode(s.code) === courseCode);
        if (exact) return exact;
    }

    // 2. Wildcard code match (e.g. 25OE3XX matches 25OE310)
    if (courseCode && courseCode.includes('X')) {
        const pattern = new RegExp(`^${courseCode.replace(/X+/g, '[A-Z0-9]+')}$`);
        const wildcardMatches = subjects.filter(s => pattern.test(normalizeCode(s.code)));
        if (wildcardMatches.length === 1) return wildcardMatches[0];
        if (wildcardMatches.length > 1) {
            const labFiltered = wildcardMatches.find(s => /\b(lab|practical|workshop)\b/i.test(s.name) === isLabCourse);
            if (labFiltered) return labFiltered;
        }
    }

    // 3. Normalized name / token overlap match (keeping lab vs theory distinct)
    const tokenize = (str) =>
        str
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter(w => w.length >= 2 && !['with', 'using', 'and', 'the', 'for', 'of', 'in', 'to'].includes(w));

    const targetTokens = tokenize(courseName);
    if (targetTokens.length === 0) return null;

    let best = null;
    let bestScore = 0;

    for (const subject of subjects) {
        const subName = subject.name.toLowerCase();
        if (subName === courseName) return subject;

        const subIsLab = /\b(lab|practical|workshop)\b/i.test(subName);
        if (subIsLab !== isLabCourse && !/\bworkshop\b/i.test(courseName)) continue;

        const subTokens = new Set(tokenize(subName));
        if (subTokens.size === 0) continue;

        let overlap = 0;
        for (const tok of targetTokens) {
            if (subTokens.has(tok)) {
                overlap += 1;
            } else if (tok.length >= 5) {
                for (const st of subTokens) {
                    if (st.length >= 5 && (st.startsWith(tok.slice(0, 5)) || tok.startsWith(st.slice(0, 5)))) {
                        overlap += 0.8;
                        break;
                    }
                }
            }
        }

        const score = overlap / Math.min(targetTokens.length, subTokens.size);
        if (score >= 0.7 && score > bestScore) {
            bestScore = score;
            best = subject;
        }
    }

    return best;
}

/**
 * URL-safe Base64 UTF-8 encoder/decoder for private #import=... hash handoff.
 * Hash fragments are never transmitted to the web server.
 */
export function encodeImportHash(payload) {
    const json = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
    }
    const base64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `#import=${base64}`;
}

export function decodeImportHash(hashString) {
    const raw = String(hashString || '');
    let prefix = '';
    if (raw.startsWith('#import=')) prefix = '#import=';
    else if (raw.startsWith('#autosync=')) prefix = '#autosync=';
    else return null;

    if (raw.length > MAX_IMPORT_HASH_LENGTH) {
        return null;
    }
    const encoded = raw.slice(prefix.length);
    if (!/^[A-Za-z0-9\-_]+$/.test(encoded)) return null;

    try {
        const padded = encoded.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(encoded.length / 4) * 4, '=');
        const binary = atob(padded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
        }
        const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        const parsed = JSON.parse(json);
        const result = parsePortalText(JSON.stringify(parsed));
        if (result && result.kind !== 'error' && prefix === '#autosync=') {
            result.autoSave = true;
        }
        return result;
    } catch {
        return null;
    }
}

/**
 * Generates a read-only bookmarklet that extracts ONLY the visible attendance table
 * (and open day-by-day `[+]` modal, if visible) from the student's already-logged-in ERP tab.
 * Never reads passwords, OTPs, cookies, or submits requests.
 */
export function buildBookmarkletHref(targetUrl) {
    const safeTarget = isValidHttpUrl(targetUrl) ? targetUrl.trim() : 'https://abes-timetable.vercel.app/attendance.html';
    const script = `(()=>{const c=s=>(s||'').replace(/\\s+/g,' ').trim();const ts=[...document.querySelectorAll('table')];let subs=[];let detail=null;for(const t of ts){const rows=[...t.querySelectorAll('tr')].map(r=>[...r.querySelectorAll('th,td')].map(x=>c(x.textContent))).filter(r=>r.length>=3);const sCand=rows.filter(r=>/^\\d+$/.test(r[2])&&/^\\d+$/.test(r[3])&&/^\\d+$/.test(r[4])&&!/^total/i.test(r[0])).map(r=>({code:r[0],name:r[1],total:+r[2],present:+r[3],absent:+r[4],reportedPercent:parseFloat(r[5])||null,history:[]}));if(sCand.length>subs.length)subs=sCand;const dCand=rows.filter(r=>/^\\d{1,2}\\s+[A-Za-z]{3,9}\\s+\\d{4}$/.test(r[0])&&/^[PAL]$/i.test(r[2])).map(r=>({date:r[0],lectures:+r[1]||1,status:r[2].toUpperCase()}));if(dCand.length>0&&(!detail||dCand.length>detail.entries.length))detail={entries:dCand}}if(!subs.length&&!detail){alert('Open My Attendance → View Attendance on the ERP portal first.');return}const txt=document.body.innerText||'';const sem=(document.querySelector('select option[selected]')||{}).textContent||(txt.match(/Sem(?:ester)?\\s*(?:[IVX]{1,4}|[1-8])/i)||['Sem III'])[0];const grp=(txt.match(/Group\\s*\\/\\s*Section\\s*:?-?\\s*([^\\n]+)/i)||['',''])[1];const pctM=txt.match(/Attendance\\s*%\\s*:?\\s*(\\d+(?:\\.\\d+)?)/i);const hdrM=txt.match(/View\\s+Attendance\\s*:\\s*([^\\n~]+)~([^\\n]+)/i);const payload=subs.length?{schemaVersion:1,semester:c(sem),groupSection:c(grp),portalPercent:pctM?+pctM[1]:null,syncedAt:new Date().toISOString(),subjects:subs}:{kind:'detail-log',subjectCode:hdrM?c(hdrM[1]):'',subjectName:hdrM?c(hdrM[2]):'',entries:detail.entries};if(subs.length&&detail&&hdrM){const m=subs.find(x=>x.code.replace(/[^A-Z0-9]/gi,'').toUpperCase()===c(hdrM[1]).replace(/[^A-Z0-9]/gi,'').toUpperCase());if(m)m.history=detail.entries}const b=new TextEncoder().encode(JSON.stringify(payload));let s='';for(const x of b)s+=String.fromCharCode(x);const h='#import='+btoa(s).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');const u=${JSON.stringify(safeTarget)}+h;if(u.length>58000){navigator.clipboard?.writeText(JSON.stringify(payload));alert('Data copied to clipboard (too large for URL). Paste it into Import on ABES Attendance.');return}window.open(u,'_blank','noopener')})()`;
    return `javascript:${encodeURIComponent(script)}`;
}

/**
 * Fully anonymized sample dataset for trying the Attendance UI with zero personal info.
 */
export function getSampleAttendanceData() {
    const nowIso = new Date().toISOString();
    return {
        schemaVersion: ATTENDANCE_SCHEMA_VERSION,
        portalUrl: DEFAULT_PORTAL_URL,
        targetPercent: DEFAULT_TARGET_PERCENT,
        activeSemesterId: 'Sem III',
        isSample: true,
        semesters: [
            {
                id: 'Sem III',
                label: 'Sem III',
                groupSection: 'Sample Demo Batch (No real student data)',
                portalPercent: 80.56,
                syncedAt: nowIso,
                subjects: [
                    {
                        code: '25CS301',
                        name: 'Object Oriented Programming Paradigm',
                        total: 40,
                        present: 32,
                        absent: 8,
                        reportedPercent: 80,
                        localPresentDelta: 0,
                        localAbsentDelta: 0,
                        history: [
                            { date: '14 Oct 2026', sortKey: 20261014, lectures: 1, status: 'P', source: 'erp' },
                            { date: '16 Oct 2026', sortKey: 20261016, lectures: 1, status: 'P', source: 'erp' },
                            { date: '21 Oct 2026', sortKey: 20261021, lectures: 1, status: 'A', source: 'erp' },
                            { date: '23 Oct 2026', sortKey: 20261023, lectures: 1, status: 'P', source: 'erp' },
                            { date: '04 Nov 2026', sortKey: 20261104, lectures: 1, status: 'P', source: 'erp' },
                            { date: '06 Nov 2026', sortKey: 20261106, lectures: 1, status: 'A', source: 'erp' },
                            { date: '18 Nov 2026', sortKey: 20261118, lectures: 1, status: 'P', source: 'erp' },
                            { date: '20 Nov 2026', sortKey: 20261120, lectures: 1, status: 'P', source: 'erp' }
                        ]
                    },
                    {
                        code: '25CS302',
                        name: 'Operating System',
                        total: 36,
                        present: 27,
                        absent: 9,
                        reportedPercent: 75,
                        localPresentDelta: 0,
                        localAbsentDelta: 0,
                        history: [
                            { date: '12 Oct 2026', sortKey: 20261012, lectures: 1, status: 'P', source: 'erp' },
                            { date: '15 Oct 2026', sortKey: 20261015, lectures: 1, status: 'A', source: 'erp' },
                            { date: '19 Oct 2026', sortKey: 20261019, lectures: 1, status: 'P', source: 'erp' },
                            { date: '26 Oct 2026', sortKey: 20261026, lectures: 1, status: 'P', source: 'erp' },
                            { date: '09 Nov 2026', sortKey: 20261109, lectures: 1, status: 'A', source: 'erp' }
                        ]
                    },
                    {
                        code: '25CS303',
                        name: 'Advance Data Structure',
                        total: 48,
                        present: 39,
                        absent: 9,
                        reportedPercent: 81.25,
                        localPresentDelta: 0,
                        localAbsentDelta: 0,
                        history: []
                    },
                    {
                        code: '25CS351',
                        name: 'Object Oriented Programming Lab',
                        total: 16,
                        present: 14,
                        absent: 2,
                        reportedPercent: 87.5,
                        localPresentDelta: 0,
                        localAbsentDelta: 0,
                        history: []
                    },
                    {
                        code: '25CS352',
                        name: 'Operating System Lab',
                        total: 16,
                        present: 13,
                        absent: 3,
                        reportedPercent: 81.25,
                        localPresentDelta: 0,
                        localAbsentDelta: 0,
                        history: []
                    },
                    {
                        code: '25HU302',
                        name: 'Technical Communication',
                        total: 24,
                        present: 21,
                        absent: 3,
                        reportedPercent: 87.5,
                        localPresentDelta: 0,
                        localAbsentDelta: 0,
                        history: []
                    },
                    {
                        code: '25OE3XX',
                        name: 'Discrete Mathematics',
                        total: 40,
                        present: 28,
                        absent: 12,
                        reportedPercent: 70,
                        localPresentDelta: 0,
                        localAbsentDelta: 0,
                        history: [
                            { date: '07 Oct 2026', sortKey: 20261007, lectures: 1, status: 'P', source: 'erp' },
                            { date: '09 Oct 2026', sortKey: 20261009, lectures: 1, status: 'A', source: 'erp' },
                            { date: '14 Oct 2026', sortKey: 20261014, lectures: 1, status: 'A', source: 'erp' },
                            { date: '16 Oct 2026', sortKey: 20261016, lectures: 1, status: 'P', source: 'erp' },
                            { date: '21 Oct 2026', sortKey: 20261021, lectures: 1, status: 'A', source: 'erp' },
                            { date: '23 Oct 2026', sortKey: 20261023, lectures: 1, status: 'P', source: 'erp' }
                        ]
                    },
                    {
                        code: '25VA302',
                        name: 'Fundamentals of Cloud Computing',
                        total: 28,
                        present: 18,
                        absent: 10,
                        reportedPercent: 64.29,
                        localPresentDelta: 0,
                        localAbsentDelta: 0,
                        history: [
                            { date: '06 Oct 2026', sortKey: 20261006, lectures: 1, status: 'P', source: 'erp' },
                            { date: '08 Oct 2026', sortKey: 20261008, lectures: 1, status: 'P', source: 'erp' },
                            { date: '13 Oct 2026', sortKey: 20261013, lectures: 1, status: 'A', source: 'erp' },
                            { date: '15 Oct 2026', sortKey: 20261015, lectures: 1, status: 'A', source: 'erp' },
                            { date: '20 Oct 2026', sortKey: 20261020, lectures: 1, status: 'P', source: 'erp' },
                            { date: '22 Oct 2026', sortKey: 20261022, lectures: 1, status: 'A', source: 'erp' }
                        ]
                    },
                    {
                        code: '25VA351',
                        name: 'FSD Workshop-I',
                        total: 24,
                        present: 20,
                        absent: 4,
                        reportedPercent: 83.33,
                        localPresentDelta: 0,
                        localAbsentDelta: 0,
                        history: []
                    },
                    {
                        code: 'VA',
                        name: 'Verbal Ability',
                        total: 10,
                        present: 9,
                        absent: 1,
                        reportedPercent: 90,
                        localPresentDelta: 0,
                        localAbsentDelta: 0,
                        history: []
                    }
                ]
            }
        ]
    };
}
