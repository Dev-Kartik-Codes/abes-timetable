/**
 * Dynamic parser for ABES Engineering College Excel timetables.
 * Zero dependencies — runs identically in Node.js (GitHub Actions / CLI) and browsers.
 */

import { readXlsxWorkbook } from './xlsx-reader.js';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const WEEKDAY_REGEX = /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;
const TIME_RANGE_REGEX = /(\d{1,2})\s*[:.]\s*(\d{2})\s*[-–—to]+\s*(\d{1,2})\s*[:.]\s*(\d{2})/i;
const COURSE_CODE_TOKEN_REGEX = /^\d{2}[A-Z]{2,4}\d{2,3}[A-Z0-9]*$/i;
const LEGEND_ENTRY_REGEX = /^([A-Za-z0-9]{2,}(?:XX)?|[A-Za-z][A-Za-z ]{2,20})\s*[-–:]\s*(.+)$/;
const ROOM_LINE_REGEX = /^(?:(?:KC|BH|AB|RJ|RB|LT|TB|CB|NB|LAB|ROOM)\b|B\d\s*-|CC\s*-)/i;

function collapseSpaces(str) {
    return String(str || '').replace(/[\t ]+/g, ' ').trim();
}

function cleanLines(str) {
    return String(str || '')
        .split('\n')
        .map(collapseSpaces)
        .filter(Boolean);
}

/**
 * Convert a single clock token (e.g. "8.50", "1:10", "12:20") to 24-hour minutes.
 * In college schedules, hours 1..7 represent PM (13:00..19:00).
 */
export function toMinutes24(hour, minute) {
    let h = hour;
    if (h >= 1 && h <= 7) h += 12;
    return h * 60 + minute;
}

function format12Hour(totalMinutes) {
    const h24 = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseTimeRange(raw) {
    const m = TIME_RANGE_REGEX.exec(String(raw || ''));
    if (!m) return null;
    const sh = parseInt(m[1], 10);
    const sm = parseInt(m[2], 10);
    const eh = parseInt(m[3], 10);
    const em = parseInt(m[4], 10);
    if (sh > 23 || eh > 23 || sm > 59 || em > 59) return null;

    let startMin = toMinutes24(sh, sm);
    let endMin = toMinutes24(eh, em);
    // Handle edge case like 12:20-1:10 where end hour wrapped
    if (endMin <= startMin && eh < 12) {
        endMin += 12 * 60;
    }

    return {
        startMin,
        endMin,
        start: format12Hour(startMin),
        end: format12Hour(endMin),
        label: `${format12Hour(startMin)}-${format12Hour(endMin)}`
    };
}

function buildMergeIndex(merges) {
    const byCell = new Map();
    for (const range of merges) {
        for (let r = range.startRow; r <= range.endRow; r++) {
            for (let c = range.startCol; c <= range.endCol; c++) {
                byCell.set(`${r},${c}`, range);
            }
        }
    }
    return byCell;
}

function getRawCell(sheet, r, c) {
    return sheet.cells.get(`${r},${c}`) || '';
}

function getEffectiveCell(sheet, mergeIndex, r, c) {
    const merge = mergeIndex.get(`${r},${c}`);
    if (merge) {
        return getRawCell(sheet, merge.startRow, merge.startCol);
    }
    return getRawCell(sheet, r, c);
}

function normalizeSectionName(name, meta) {
    const trimmed = collapseSpaces(name);
    if (trimmed) return trimmed;
    if (meta.section) return meta.section;
    return 'Section';
}

function normalizeAliasKey(text) {
    return collapseSpaces(text)
        .toUpperCase()
        .replace(/SKIIL/g, 'SKILL')
        .replace(/[^A-Z0-9]+/g, ' ')
        .trim();
}

function extractMetadata(sheet, gridStartRow) {
    const meta = {
        college: '',
        course: '',
        department: '',
        semester: '',
        section: '',
        session: '',
        effectiveFrom: '',
        classroom: '',
        programLeader: '',
        mentors: []
    };

    const topEnd = Math.min(sheet.maxRow, Math.max(gridStartRow, 10));
    for (let r = 0; r < topEnd; r++) {
        for (let c = 0; c < sheet.maxCol; c++) {
            const val = collapseSpaces(getRawCell(sheet, r, c));
            if (!val) continue;

            if (!meta.college && /ABES\s+Engineering/i.test(val)) {
                meta.college = collapseSpaces(val.replace(/,(\S)/g, ', $1'));
            }
            const courseMatch = /^Course\s*:\s*(.+)/i.exec(val);
            if (courseMatch) meta.course = collapseSpaces(courseMatch[1]);

            const deptMatch = /^DEPARTMENT\s*:\s*(.+)/i.exec(val);
            if (deptMatch) meta.department = collapseSpaces(deptMatch[1]);

            const semSecMatch = /^Semester\s*\/\s*Section\s*:\s*([^/]+)\/\s*(.+)/i.exec(val);
            if (semSecMatch) {
                meta.semester = collapseSpaces(semSecMatch[1]);
                meta.section = collapseSpaces(semSecMatch[2]);
            }

            const wefMatch = /w\.?\s*e\.?\s*f\.?\s*:?\s*(.+)/i.exec(val);
            if (wefMatch) meta.effectiveFrom = collapseSpaces(wefMatch[1]);

            if (/^Session\b/i.test(val)) {
                meta.session = collapseSpaces(
                    val.replace(/^Session\s*:?\s*/i, '').replace(/,(\S)/g, ', $1')
                );
            }

            const roomMatch = /^Class\s*Room(?:\s*No\.?)?\s*:\s*(.+)/i.exec(val);
            if (roomMatch) meta.classroom = collapseSpaces(roomMatch[1]);
        }
    }

    return meta;
}

function findTimeHeader(sheet, mergeIndex) {
    const searchRows = Math.min(sheet.maxRow, 20);
    for (let r = 0; r < searchRows; r++) {
        const slots = [];
        for (let c = 1; c < sheet.maxCol; c++) {
            const text = collapseSpaces(getEffectiveCell(sheet, mergeIndex, r, c));
            const range = parseTimeRange(text);
            if (range) {
                // Period number is typically in the row just above the time row
                const periodRaw = r > 0 ? collapseSpaces(getEffectiveCell(sheet, mergeIndex, r - 1, c)) : '';
                const period = /^\d+$/.test(periodRaw) ? parseInt(periodRaw, 10) : null;
                slots.push({ col: c, period, ...range });
            }
        }
        if (slots.length >= 4) {
            return { headerRow: r, slots };
        }
    }
    return null;
}

function findDayBlocks(sheet, mergeIndex, startRow) {
    const blocks = [];
    const visited = new Set();

    for (let r = startRow; r < sheet.maxRow; r++) {
        if (visited.has(r)) continue;
        const raw = collapseSpaces(getEffectiveCell(sheet, mergeIndex, r, 0));
        const match = WEEKDAY_REGEX.exec(raw);
        if (!match) continue;

        const canonicalDay = WEEKDAYS.find(d => d.toLowerCase() === match[1].toLowerCase());
        const merge = mergeIndex.get(`${r},0`);
        const blockStart = merge ? merge.startRow : r;
        const blockEnd = merge ? merge.endRow : r;

        for (let rr = blockStart; rr <= blockEnd; rr++) visited.add(rr);
        blocks.push({ day: canonicalDay, startRow: blockStart, endRow: blockEnd });
    }

    return blocks;
}

function splitNameAndFaculty(rhs) {
    // Legend items look like:
    // "Operating System- Ms. Shalini"
    // "Employability Skills (logical Reasoning , Quant, Apti etc) -Ms. Yamini Jain (YJ)"
    // "Holistic Skill & Innovation III -- Mr. Sunil/ Ms. Manisha"
    // "Data Visualization using Python - Mr. Vikky/ Mr. Sunil"
    const normalized = collapseSpaces(rhs).replace(/\s*--+\s*/g, ' - ');
    const match = /^(.*?)\s*-\s*((?:Mr|Ms|Mrs|Dr|Prof|Er)\.?\s*.+)$/i.exec(normalized);
    if (match) {
        return {
            name: collapseSpaces(match[1]),
            faculty: collapseSpaces(match[2])
        };
    }
    const lastDash = normalized.lastIndexOf(' - ');
    if (lastDash !== -1) {
        return {
            name: collapseSpaces(normalized.slice(0, lastDash)),
            faculty: collapseSpaces(normalized.slice(lastDash + 3))
        };
    }
    return { name: normalized, faculty: '' };
}

function deriveAliasesForLegendEntry(code, name) {
    const aliases = new Set();
    const upperCode = code.toUpperCase();
    aliases.add(normalizeAliasKey(upperCode));

    const upperName = name.toUpperCase();
    if (upperName.includes('DISCRETE STRUCTURE') || upperCode.includes('OE3')) {
        aliases.add('DSTL');
    }
    if (upperName.includes('TECHNICAL COMMUNICATION')) {
        aliases.add('TC');
    }
    if (upperName.includes('EMPLOYABILITY SKILLS')) {
        aliases.add('ES');
    }
    if (upperName.includes('VERBAL ABILITY') || upperCode === 'VERBAL ABILITY') {
        aliases.add('VA');
        aliases.add('VERBAL ABILITY');
    }
    if (upperName.includes('HOLISTIC SKILL')) {
        aliases.add('HOLISTIC SKILL');
        aliases.add('HOLISTIC');
    }

    return [...aliases].filter(Boolean);
}

function parseLegendAndFooter(sheet, afterRow) {
    const courses = {};
    const aliasMap = new Map();
    let programLeader = '';
    const mentors = [];

    for (let r = afterRow; r < sheet.maxRow; r++) {
        // Check footer metadata first
        const rowCells = [];
        for (let c = 0; c < sheet.maxCol; c++) {
            const v = collapseSpaces(getRawCell(sheet, r, c));
            if (v) rowCells.push({ c, v });
        }
        if (rowCells.length === 0) continue;

        const first = rowCells[0].v;
        if (/^Program\s*Leader\s*:/i.test(first)) {
            const after = collapseSpaces(first.replace(/^Program\s*Leader\s*:/i, ''));
            programLeader = after || (rowCells[1]?.v ?? '');
            continue;
        }
        if (/^Class\s*Mentor\s*\d*\s*:/i.test(first)) {
            const after = collapseSpaces(first.replace(/^Class\s*Mentor\s*\d*\s*:/i, ''));
            const mentorName = after || (rowCells[1]?.v ?? '');
            if (mentorName) mentors.push(mentorName);
            continue;
        }
        if (/Time\s*Table\s*I\/C|HOD-/i.test(first) || rowCells.some(cell => /Time\s*Table\s*I\/C|HOD-/i.test(cell.v))) {
            continue;
        }

        // Parse course legend entries from any non-empty cell in the row (typically col A and col G)
        for (const { v } of rowCells) {
            const entryMatch = LEGEND_ENTRY_REGEX.exec(v);
            if (!entryMatch) continue;

            let rawCode = collapseSpaces(entryMatch[1]);
            const rhs = entryMatch[2];
            const isVerbalAbility = /^verbal\s+ability$/i.test(rawCode);
            const looksLikeCode = COURSE_CODE_TOKEN_REGEX.test(rawCode) || /^2\d[A-Z]{2,4}[0-9X]{2,}$/i.test(rawCode);
            if (!looksLikeCode && !isVerbalAbility) continue;

            const code = isVerbalAbility ? 'VA' : rawCode.toUpperCase();
            const { name, faculty } = isVerbalAbility
                ? { name: 'Verbal Ability', faculty: collapseSpaces(rhs) }
                : splitNameAndFaculty(rhs);

            if (!name) continue;
            courses[code] = {
                code,
                name,
                faculty
            };

            for (const alias of deriveAliasesForLegendEntry(code, name)) {
                aliasMap.set(alias, code);
            }
        }
    }

    return { courses, aliasMap, programLeader, mentors };
}

function classifyType(code, courseName, rawText, isSplitBatch, hasMultipleCodes) {
    const combined = `${code} ${courseName} ${rawText}`.toUpperCase();
    if (hasMultipleCodes) return 'Elective';
    if (/\bWORKSHOP\b/.test(combined) || /2\dVA\d*51\b/.test(code)) return 'Workshop';
    if (isSplitBatch || /\bLAB\b/.test(combined) || /\bPRACTICAL\b/.test(combined) || /2\d[A-Z]{2}3?5\d\b/.test(code)) {
        if (/HOLISTIC/.test(combined)) return 'Other';
        return 'Practical';
    }
    if (/HOLISTIC|MENTOR|CLUB|LIBRARY|SPORTS|ZERO\s+HOUR/.test(combined)) return 'Other';
    if (/^VA$|^ES$|EMPLOYABILITY|VERBAL\s+ABILITY/.test(combined)) return 'Skill';
    return 'Lecture';
}

function resolveCourseInfo(rawCode, courses, aliasMap) {
    const cleaned = collapseSpaces(rawCode);
    const parts = cleaned.split('/').map(p => collapseSpaces(p)).filter(Boolean);

    if (parts.length > 1 && parts.every(p => COURSE_CODE_TOKEN_REGEX.test(p))) {
        const matched = parts.map(p => courses[p.toUpperCase()]).filter(Boolean);
        return {
            code: parts.map(p => p.toUpperCase()).join(' / '),
            name: matched.length > 0 ? matched.map(m => m.name).join(' / ') : cleaned,
            hasMultipleCodes: true,
            legendFaculty: matched.map(m => m.faculty).filter(Boolean).join(' / ')
        };
    }

    const aliasKey = normalizeAliasKey(cleaned);
    const mappedCode = aliasMap.get(aliasKey);
    if (mappedCode && courses[mappedCode]) {
        const info = courses[mappedCode];
        return {
            code: info.code,
            name: info.name,
            hasMultipleCodes: false,
            legendFaculty: info.faculty
        };
    }

    const upper = cleaned.toUpperCase();
    if (courses[upper]) {
        return {
            code: courses[upper].code,
            name: courses[upper].name,
            hasMultipleCodes: false,
            legendFaculty: courses[upper].faculty
        };
    }

    const displayName = aliasKey === 'HOLISTIC SKILL'
        ? 'Holistic Skill & Innovation III'
        : cleaned;
    return {
        code: aliasKey === 'HOLISTIC SKILL' ? 'HOLISTIC' : cleaned,
        name: displayName,
        hasMultipleCodes: false,
        legendFaculty: ''
    };
}

function normalizeLabRoom(text) {
    return collapseSpaces(text).replace(/\bLAB\s*[-:]?\s*(\d+)/i, 'LAB $1');
}

function parseCellContent(rawText, courses, aliasMap, defaultClassroom) {
    const lines = cleanLines(rawText);
    if (lines.length === 0) return null;

    const joined = lines.join(' ');
    if (/^LUNCH\b/i.test(joined)) {
        return { isLunch: true };
    }

    // Check inline lab format: e.g. "25CS353 LAB 9 (G1) AR/Dr. SEEMA" or "25CS352 LAB 9 (G2)\nDr. SEEMA/Ms. Shalini"
    const labMatch = /^([A-Za-z0-9/]+)\s+(LAB\s*\d+[A-Za-z0-9-]*)\s*\(\s*(G\d+|B\d+)\s*\)\s*(.*)$/i.exec(lines[0]);
    if (labMatch) {
        const courseInfo = resolveCourseInfo(labMatch[1], courses, aliasMap);
        const venue = normalizeLabRoom(labMatch[2]);
        const group = labMatch[3].toUpperCase();
        const trailingFaculty = collapseSpaces(labMatch[4]);
        const extraLines = lines.slice(1).join(' / ');
        const faculty = collapseSpaces([trailingFaculty, extraLines].filter(Boolean).join(' '));
        const type = classifyType(courseInfo.code, courseInfo.name, joined, true, false);
        return {
            isLunch: false,
            courseCode: courseInfo.code,
            courseName: courseInfo.name,
            faculty: faculty || courseInfo.legendFaculty,
            venue,
            group,
            type,
            raw: joined
        };
    }

    // General multi-line format:
    // Line 0: course code / name (e.g. "25CS301", "DSTL", "25VA301/25VA302", "HOLISTIC SKIIL")
    // Subsequent lines: faculty and/or room override(s)
    const firstLine = lines[0];
    let codePart = firstLine;
    let inlineFaculty = '';
    let group = null;

    // Handle "25VA301/ VIPIN" or similar single-line fallback
    if (lines.length === 1 && /\s+/.test(firstLine)) {
        const groupInline = /\(\s*(G\d+|B\d+)\s*\)/i.exec(firstLine);
        if (groupInline) {
            group = groupInline[1].toUpperCase();
        }
        const splitSpace = /^(\S+)\s+(.+)$/.exec(firstLine);
        if (splitSpace && COURSE_CODE_TOKEN_REGEX.test(splitSpace[1].replace(/\/$/, ''))) {
            codePart = splitSpace[1].replace(/\/$/, '');
            inlineFaculty = collapseSpaces(splitSpace[2]);
        }
    }

    const facultyParts = [];
    const venueParts = [];
    if (inlineFaculty) facultyParts.push(inlineFaculty);

    for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        const groupMatch = /\(\s*(G\d+|B\d+)\s*\)/i.exec(line);
        if (groupMatch && !group) group = groupMatch[1].toUpperCase();

        if (ROOM_LINE_REGEX.test(line)) {
            venueParts.push(line);
        } else if (/(?:^|\s)((?:KC|BH|AB|RJ|RB)\s*[- ]?(?:[A-Z]+\s*[- ]?)?\d{2,3}[A-Z]?)$/i.test(line)) {
            const roomAtEnd = /^(.*?)\s+((?:KC|BH|AB|RJ|RB)\s*[- ]?(?:[A-Z]+\s*[- ]?)?\d{2,3}[A-Z]?)$/i.exec(line);
            if (roomAtEnd && roomAtEnd[1]) facultyParts.push(collapseSpaces(roomAtEnd[1]));
            venueParts.push(collapseSpaces(roomAtEnd[2]));
        } else {
            facultyParts.push(line);
        }
    }

    const courseInfo = resolveCourseInfo(codePart, courses, aliasMap);
    const faculty = collapseSpaces(facultyParts.join(' / ')) || courseInfo.legendFaculty;
    const venue = venueParts.length > 0 ? venueParts.join(' · ') : defaultClassroom;
    const type = classifyType(courseInfo.code, courseInfo.name, joined, Boolean(group), courseInfo.hasMultipleCodes);

    return {
        isLunch: false,
        courseCode: courseInfo.code,
        courseName: courseInfo.name,
        faculty,
        venue,
        group,
        type,
        raw: joined
    };
}

function parseSectionSheet(sheet) {
    const mergeIndex = buildMergeIndex(sheet.merges);
    const header = findTimeHeader(sheet, mergeIndex);
    if (!header) return null;

    const dayBlocks = findDayBlocks(sheet, mergeIndex, header.headerRow + 1);
    if (dayBlocks.length === 0) return null;

    const meta = extractMetadata(sheet, header.headerRow);
    const lastDayRow = Math.max(...dayBlocks.map(d => d.endRow));
    const { courses, aliasMap, programLeader, mentors } = parseLegendAndFooter(sheet, lastDayRow + 1);

    meta.programLeader = programLeader;
    meta.mentors = mentors;

    const sectionId = normalizeSectionName(sheet.name, meta);
    const slotByCol = new Map(header.slots.map(s => [s.col, s]));
    const timeSlots = header.slots.map(s => ({
        period: s.period,
        start: s.start,
        end: s.end,
        startMin: s.startMin,
        endMin: s.endMin,
        label: s.label,
        isLunch: false
    }));

    const classes = [];
    const lunchCols = new Set();

    for (const block of dayBlocks) {
        const consumedMerges = new Set();

        for (let r = block.startRow; r <= block.endRow; r++) {
            for (const slot of header.slots) {
                const c = slot.col;
                const merge = mergeIndex.get(`${r},${c}`);
                const mergeKey = merge
                    ? `${merge.startRow},${merge.startCol}-${merge.endRow},${merge.endCol}`
                    : `${r},${c}`;

                if (consumedMerges.has(mergeKey)) continue;
                consumedMerges.add(mergeKey);

                const rawText = getEffectiveCell(sheet, mergeIndex, r, c);
                if (!rawText || !collapseSpaces(rawText)) continue;

                const parsed = parseCellContent(rawText, courses, aliasMap, meta.classroom);
                if (!parsed) continue;

                if (parsed.isLunch) {
                    lunchCols.add(c);
                    continue;
                }

                // Determine exact time span from merge columns (falls back to single slot)
                const startCol = merge ? Math.max(merge.startCol, slot.col) : c;
                const endCol = merge ? merge.endCol : c;
                const startSlot = slotByCol.get(startCol) || slot;
                let endSlot = startSlot;
                for (let cc = startCol; cc <= endCol; cc++) {
                    const candidate = slotByCol.get(cc);
                    if (candidate && candidate.endMin > endSlot.endMin) {
                        endSlot = candidate;
                    }
                }

                classes.push({
                    day: block.day,
                    start: startSlot.start,
                    end: endSlot.end,
                    startMin: startSlot.startMin,
                    endMin: endSlot.endMin,
                    time: `${startSlot.start}-${endSlot.end}`,
                    courseCode: parsed.courseCode,
                    courseName: parsed.courseName,
                    faculty: parsed.faculty,
                    venue: parsed.venue,
                    group: parsed.group,
                    type: parsed.type
                });
            }
        }
    }

    // Mark lunch slot(s)
    for (const slot of timeSlots) {
        const headerSlot = header.slots.find(s => s.startMin === slot.startMin && s.endMin === slot.endMin);
        if (headerSlot && lunchCols.has(headerSlot.col)) {
            slot.isLunch = true;
        }
    }

    // Sort classes chronologically per day, then group (G1 before G2)
    classes.sort((a, b) => {
        const dayDiff = WEEKDAYS.indexOf(a.day) - WEEKDAYS.indexOf(b.day);
        if (dayDiff !== 0) return dayDiff;
        if (a.startMin !== b.startMin) return a.startMin - b.startMin;
        if (a.endMin !== b.endMin) return a.endMin - b.endMin;
        return String(a.group || '').localeCompare(String(b.group || ''));
    });

    // Merge consecutive identical classes (same day, course, faculty, venue, group, type)
    const mergedClasses = [];
    for (const item of classes) {
        const prev = mergedClasses.findLast(
            existing =>
                existing.day === item.day &&
                existing.endMin === item.startMin &&
                existing.courseCode === item.courseCode &&
                existing.faculty === item.faculty &&
                existing.venue === item.venue &&
                existing.group === item.group &&
                existing.type === item.type
        );
        if (prev) {
            prev.end = item.end;
            prev.endMin = item.endMin;
            prev.time = `${prev.start}-${prev.end}`;
        } else {
            mergedClasses.push({ ...item });
        }
    }

    const lunchSlot = timeSlots.find(s => s.isLunch) || null;
    const days = WEEKDAYS.filter(d => mergedClasses.some(item => item.day === d));
    const groups = [...new Set(mergedClasses.map(item => item.group).filter(Boolean))].sort();

    return {
        id: sectionId,
        label: sectionId,
        sheetName: sheet.name,
        meta,
        days,
        groups,
        lunch: lunchSlot ? { start: lunchSlot.start, end: lunchSlot.end, startMin: lunchSlot.startMin, endMin: lunchSlot.endMin, time: lunchSlot.label } : null,
        courses: Object.values(courses),
        classes: mergedClasses
    };
}

/**
 * Parse an .xlsx buffer (ArrayBuffer or Uint8Array) into the normalized timetable JSON schema.
 */
export async function parseTimetableWorkbook(input, options = {}) {
    const workbook = await readXlsxWorkbook(input);
    const visibleSheets = workbook.sheets.filter(sheet => !sheet.hidden);

    const sections = [];
    const skippedSheets = [];

    for (const sheet of visibleSheets) {
        const parsed = parseSectionSheet(sheet);
        if (parsed && parsed.classes.length > 0) {
            sections.push(parsed);
        } else {
            skippedSheets.push(sheet.name);
        }
    }

    if (sections.length === 0) {
        throw new Error(
            'No valid section timetable sheets were found. Make sure section tabs (e.g. CSE-21) are visible and list weekdays (Monday–Friday) in Column A.'
        );
    }

    // Aggregate top-level metadata from the first valid section
    const primaryMeta = sections[0].meta;
    const allGroups = [...new Set(sections.flatMap(s => s.groups))].sort();

    return {
        schemaVersion: 1,
        generatedAt: options.generatedAt || new Date().toISOString(),
        sourceFile: options.sourceFile || '',
        meta: {
            college: primaryMeta.college || 'ABES Engineering College, Ghaziabad',
            course: primaryMeta.course || 'B.Tech',
            department: primaryMeta.department || '',
            semester: primaryMeta.semester || '',
            session: primaryMeta.session || '',
            effectiveFrom: primaryMeta.effectiveFrom || ''
        },
        groups: allGroups,
        sections,
        skippedSheets
    };
}
