import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildBookmarkletHref,
    calculateAttendanceStats,
    computeSemesterSummary,
    decodeImportHash,
    encodeImportHash,
    formatStatusAdvice,
    getSampleAttendanceData,
    matchTimetableCourseToAttendance,
    parseDetailLog,
    parsePortalText,
    validateAttendanceDataset
} from '../lib/attendance-parser.js';

test('calculateAttendanceStats computes exact canMiss and needToAttend at 75%', () => {
    const safe = calculateAttendanceStats(40, 50, 75); // 80% -> can miss 3 (40/53=75.47%, 40/54=74.07%)
    assert.equal(safe.status, 'safe');
    assert.equal(safe.canMiss, 3);
    assert.equal(safe.needToAttend, 0);

    const exact = calculateAttendanceStats(30, 40, 75); // 75.00% -> on edge, can miss 0
    assert.equal(exact.status, 'watch');
    assert.equal(exact.meetsTarget, true);
    assert.equal(exact.canMiss, 0);

    const short = calculateAttendanceStats(28, 44, 75); // 63.64% -> (28+20)/(44+20)=48/64=75%
    assert.equal(short.status, 'short');
    assert.equal(short.meetsTarget, false);
    assert.equal(short.needToAttend, 20);
    assert.equal(formatStatusAdvice(short), 'Attend next 20 classes to reach 75%');

    const zero = calculateAttendanceStats(0, 0, 75);
    assert.equal(zero.status, 'neutral');
    assert.equal(zero.percent, 0);

    const hundred = calculateAttendanceStats(9, 10, 100);
    assert.equal(hundred.status, 'short');
    assert.equal(hundred.needToAttend, Infinity);
});

test('computeSemesterSummary calculates both weighted lecture % and subject average %', () => {
    const subjects = [
        { code: 'S1', name: 'Sub 1', total: 10, present: 10, absent: 0 }, // 100%
        { code: 'S2', name: 'Sub 2', total: 90, present: 63, absent: 27 } // 70%
    ];
    const summary = computeSemesterSummary(subjects, 85);
    assert.equal(summary.totalLectures, 100);
    assert.equal(summary.totalPresent, 73);
    assert.equal(summary.totalAbsent, 27);
    assert.equal(Number(summary.weightedPercent.toFixed(2)), 73);
    assert.equal(Number(summary.averagePercent.toFixed(2)), 85);
    assert.equal(summary.portalPercent, 85);
});

test('parsePortalText parses TSV copy-paste including metadata and non-standard codes', () => {
    const pasted = [
        'Semester',
        'Sem III',
        'Group/Section:- DEMO-SEC-01',
        'Subject Code\tSubject Name\tTotal Lecture\tPresent\tAbsent\t(%)\tAction',
        '25CS101\tProgramming Basics\t40\t32\t8\t80\t',
        '25CS102\tAlgorithms Lab\t20\t15\t5\t75\t',
        'HCL Tech.\tHCL Tech.\t10\t10\t0\t100\t',
        'Total:-\t\t70\t57\t13\t81.429\t',
        'Attendance % : 85'
    ].join('\n');

    const result = parsePortalText(pasted);
    assert.equal(result.kind, 'summary');
    assert.equal(result.semester, 'Sem III');
    assert.equal(result.groupSection, 'DEMO-SEC-01');
    assert.equal(result.portalPercent, 85);
    assert.equal(result.subjects.length, 3);
    assert.equal(result.subjects[2].code, 'HCL Tech.');
    assert.equal(result.subjects[0].present, 32);
    assert.equal(result.subjects[0].absent, 8);
});

test('parsePortalText handles wrapped mobile paste format', () => {
    const wrapped = [
        '25CS301',
        'OOPS Concept',
        '50',
        '40',
        '10',
        '80',
        '25CS302',
        'Operating Systems',
        '30 21 9 70'
    ].join('\n');

    const result = parsePortalText(wrapped);
    assert.equal(result.kind, 'summary');
    assert.equal(result.subjects.length, 2);
    assert.equal(result.subjects[0].code, '25CS301');
    assert.equal(result.subjects[1].present, 21);
});

test('parsePortalText safely extracts tables from HTML and ignores script tags', () => {
    const html = `
        <html><body>
            <script>window.pwned = true;</script>
            <select><option>Sem II</option><option selected>Sem III</option></select>
            <p>Group/Section:- SAMPLE-GRP</p>
            <table>
                <tr><th>Subject Code</th><th>Subject Name</th><th>Total Lecture</th><th>Present</th><th>Absent</th><th>(%)</th><th>Action</th></tr>
                <tr><td>25MA101</td><td>Mathematics &amp; Logic</td><td>40</td><td>34</td><td>6</td><td>85</td><td><button>+</button></td></tr>
                <tr><td>Total:-</td><td></td><td>40</td><td>34</td><td>6</td><td>85</td><td></td></tr>
            </table>
            <p>Attendance % : 85</p>
        </body></html>
    `;
    const result = parsePortalText(html);
    assert.equal(result.kind, 'summary');
    assert.equal(result.semester, 'Sem III');
    assert.equal(result.subjects.length, 1);
    assert.equal(result.subjects[0].name, 'Mathematics & Logic');
});

test('parseDetailLog extracts [+] modal date-wise P/A entries and header', () => {
    const raw = [
        'View Attendance :',
        '25VA302~Cloud Fundamentals',
        'Att Date\tNo Of Lecture\tAttendance',
        '06 Oct 2026\t1\tP',
        '07 Oct 2026\t2\tA',
        '08 Oct 2026\t1\tP',
        'Showing 1 to 3 of 3 entries'
    ].join('\n');

    const parsed = parseDetailLog(raw);
    assert.equal(parsed.subjectCode, '25VA302');
    assert.equal(parsed.subjectName, 'Cloud Fundamentals');
    assert.equal(parsed.entries.length, 3);
    assert.equal(parsed.entries[1].lectures, 2);
    assert.equal(parsed.entries[1].status, 'A');
    assert.equal(parsed.entries[0].sortKey, 20261006);
});

test('parsePortalText detects standalone pasted [+] log', () => {
    const raw = '10 Oct 2026 1 P\n12 Oct 2026 1 A\n14 Oct 2026 2 P';
    const parsed = parsePortalText(raw);
    assert.equal(parsed.kind, 'detail-log');
    assert.equal(parsed.entries.length, 3);
});

test('matchTimetableCourseToAttendance resolves exact, wildcard, and alias subjects without lab collision', () => {
    const subjects = [
        { code: '25CS301', name: 'OOPS with C++' },
        { code: '25CS351', name: 'OOPS with C++ Lab' },
        { code: '25OE310', name: 'Discrete Mathematics' },
        { code: '25VASV301', name: 'Verbal Ability' }
    ];

    assert.equal(
        matchTimetableCourseToAttendance({ courseCode: '25CS301', courseName: 'Object Oriented Programming Paradigm' }, subjects)?.code,
        '25CS301'
    );
    assert.equal(
        matchTimetableCourseToAttendance({ courseCode: '25OE3XX', courseName: 'Discrete Structure' }, subjects)?.code,
        '25OE310'
    );
    assert.equal(
        matchTimetableCourseToAttendance({ courseCode: 'VA', courseName: 'Verbal Ability' }, subjects)?.code,
        '25VASV301'
    );
    assert.equal(
        matchTimetableCourseToAttendance({ courseCode: '', courseName: 'OOPS with C++ Lab' }, subjects)?.code,
        '25CS351'
    );
});

test('encodeImportHash and decodeImportHash round-trip cleanly and reject garbage', () => {
    const sample = getSampleAttendanceData();
    const hash = encodeImportHash(sample);
    const decoded = decodeImportHash(hash);
    assert.equal(decoded.kind, 'dataset');
    assert.equal(decoded.dataset.semesters[0].subjects.length, sample.semesters[0].subjects.length);

    // Single-semester ERP snapshot should merge as 'summary' instead of overwriting other semesters
    const singleSemHash = encodeImportHash({
        schemaVersion: 1,
        semester: 'Sem III',
        portalPercent: 82.96,
        subjects: sample.semesters[0].subjects
    });
    const singleDecoded = decodeImportHash(singleSemHash);
    assert.equal(singleDecoded.kind, 'summary');
    assert.equal(singleDecoded.semester, 'Sem III');
    assert.equal(singleDecoded.portalPercent, 82.96);

    assert.equal(decodeImportHash('#import=!!!invalid!!!'), null);
    assert.equal(decodeImportHash('#other=123'), null);

    // #autosync= marks single-semester ERP payload for autoSave merge
    const autoHash = encodeImportHash({
        schemaVersion: 1,
        semester: 'Sem III',
        portalPercent: 80,
        subjects: sample.semesters[0].subjects
    }).replace(/^#import=/, '#autosync=');
    const autoDecoded = decodeImportHash(autoHash);
    assert.equal(autoDecoded.kind, 'summary');
    assert.equal(autoDecoded.autoSave, true);
});

test('buildBookmarkletHref generates a read-only javascript URL pointing to viewer', () => {
    const href = buildBookmarkletHref('https://abes-timetable.vercel.app/attendance.html');
    assert.ok(href.startsWith('javascript:'));
    const decoded = decodeURIComponent(href.slice('javascript:'.length));
    assert.ok(decoded.includes('https://abes-timetable.vercel.app/attendance.html'));
    assert.ok(!decoded.includes('password'));
    assert.ok(!decoded.includes('cookie'));
    assert.ok(!decoded.includes('fetch('));
});

test('validateAttendanceDataset sanitizes invalid/oversized values', () => {
    const invalid = validateAttendanceDataset({ subjects: [{ code: 'CS1', name: 'Test', total: 10, present: 99 }] });
    assert.equal(invalid.semesters[0].subjects[0].present, 10);
    assert.equal(invalid.semesters[0].subjects[0].absent, 0);
    assert.equal(validateAttendanceDataset({}), null);
});
