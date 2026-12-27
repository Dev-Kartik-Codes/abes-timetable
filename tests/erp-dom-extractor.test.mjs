import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildPostLoginNavScript,
    buildWebViewExtractorScript,
    detectErpPageAndNavigate,
    extractAttendanceFromDocument
} from '../lib/erp-dom-extractor.js';

function makeMockDocument({ selectedSem = 'Sem III', groupText = 'Group/Section:- DEMO-SEC-01', percentText = 'Attendance % : 85', modalHeader = '', subjectRows = [], detailRows = [] }) {
    const makeCell = (text) => ({ textContent: text });
    const makeRow = (cells) => ({
        querySelectorAll(sel) {
            return sel.includes('td') ? cells.map(makeCell) : [];
        }
    });

    const tables = [];
    if (subjectRows.length) {
        tables.push({ querySelectorAll: (sel) => (sel === 'tr' ? subjectRows.map(makeRow) : []) });
    }
    if (detailRows.length) {
        tables.push({ querySelectorAll: (sel) => (sel === 'tr' ? detailRows.map(makeRow) : []) });
    }

    const lines = [groupText, percentText, modalHeader].filter(Boolean).join('\n');

    return {
        body: { innerText: lines, textContent: lines },
        querySelectorAll(sel) {
            if (sel === 'table') return tables;
            if (sel === 'select') {
                return selectedSem
                    ? [{ selectedIndex: 0, options: [{ textContent: selectedSem }] }]
                    : [];
            }
            return [];
        }
    };
}

test('extractAttendanceFromDocument extracts summary table, metadata, and open [+] detail log', () => {
    const doc = makeMockDocument({
        selectedSem: 'Sem III',
        groupText: 'Group/Section:- DEMO-SEC-21',
        percentText: 'Attendance % : 87.5',
        modalHeader: 'View Attendance : 25CS301~OOPS Demo',
        subjectRows: [
            ['Subject Code', 'Subject Name', 'Total Lecture', 'Present', 'Absent', '(%)', 'Action'],
            ['25CS301', 'OOPS Demo', '40', '34', '6', '85', '+'],
            ['HCL Tech.', 'HCL Tech.', '10', '9', '1', '90', '+'],
            ['Total:-', '', '50', '43', '7', '86', '']
        ],
        detailRows: [
            ['Att Date', 'No Of Lecture', 'Attendance'],
            ['06 Oct 2026', '1', 'P'],
            ['07 Oct 2026', '2', 'A']
        ]
    });

    const result = extractAttendanceFromDocument(doc);
    assert.equal(result.ok, true);
    assert.equal(result.payload.semester, 'Sem III');
    assert.equal(result.payload.groupSection, 'DEMO-SEC-21');
    assert.equal(result.payload.portalPercent, 87.5);
    assert.equal(result.payload.subjects.length, 2);
    assert.equal(result.payload.subjects[1].code, 'HCL Tech.');
    assert.equal(result.payload.subjects[0].history.length, 2);
    assert.equal(result.payload.subjects[0].history[1].lectures, 2);
    assert.equal(result.payload.subjects[0].history[1].status, 'A');
});

test('extractAttendanceFromDocument extracts standalone [+] modal log', () => {
    const doc = makeMockDocument({
        selectedSem: '',
        groupText: '',
        percentText: '',
        modalHeader: 'View Attendance : 25VA302~Cloud Basics',
        detailRows: [
            ['Att Date', 'No Of Lecture', 'Attendance'],
            ['10 Oct 2026', '1', 'P'],
            ['12 Oct 2026', '1', 'A']
        ]
    });

    const result = extractAttendanceFromDocument(doc);
    assert.equal(result.ok, true);
    assert.equal(result.payload.kind, 'detail-log');
    assert.equal(result.payload.subjectCode, '25VA302');
    assert.equal(result.payload.entries.length, 2);
});

test('extractAttendanceFromDocument returns friendly error on login/non-attendance screen', () => {
    const doc = makeMockDocument({
        selectedSem: '',
        groupText: '',
        percentText: '',
        subjectRows: []
    });
    const result = extractAttendanceFromDocument(doc);
    assert.equal(result.ok, false);
    assert.match(result.error, /No attendance table found/i);
});

test('buildWebViewExtractorScript compiles cleanly and never references credentials, cookies, or network APIs', () => {
    const script = buildWebViewExtractorScript();
    new Function(script);
    assert.ok(!/document\.cookie/i.test(script));
    assert.ok(!/localStorage|sessionStorage/i.test(script));
    assert.ok(!/fetch\(|XMLHttpRequest/i.test(script));
    assert.ok(!/\.click\(|\.submit\(/i.test(script));
    assert.ok(!/querySelectorAll\(['"]input/i.test(script));
});

test('detectErpPageAndNavigate stays idle on login, OTP, and reCAPTCHA screens', () => {
    const loginDoc = {
        location: { pathname: '/Login.aspx' },
        querySelector: (sel) => (sel.includes('password') ? {} : null),
        querySelectorAll: () => []
    };
    assert.deepEqual(detectErpPageAndNavigate(loginDoc), { state: 'login' });

    const recaptchaDoc = {
        location: { pathname: '/' },
        querySelector: (sel) => (sel.includes('recaptcha') ? {} : null),
        querySelectorAll: () => []
    };
    assert.deepEqual(detectErpPageAndNavigate(recaptchaDoc), { state: 'login' });
});

test('detectErpPageAndNavigate expands My Attendance then navigates to View Attendance', () => {
    let clickedMenu = false;
    const dashboardDoc = {
        location: { pathname: '/Dashboard.aspx' },
        querySelector: () => null,
        querySelectorAll(sel) {
            if (sel === 'table') return [];
            if (sel.includes('a, button')) {
                return [{ tagName: 'A', textContent: 'My Attendance', children: [], click: () => { clickedMenu = true; } }];
            }
            return [];
        }
    };
    assert.deepEqual(detectErpPageAndNavigate(dashboardDoc), { state: 'navigated', action: 'clicked-my-attendance' });
    assert.equal(clickedMenu, true);

    let assignedUrl = '';
    const expandedDoc = {
        location: { pathname: '/Dashboard.aspx', assign: (u) => { assignedUrl = u; } },
        querySelector: () => null,
        querySelectorAll(sel) {
            if (sel === 'table') return [];
            if (sel.includes('a, button')) {
                return [{
                    tagName: 'A',
                    textContent: 'View Attendance',
                    href: 'https://erp.abes.ac.in/Student/Attendance.aspx',
                    getAttribute: () => '/Student/Attendance.aspx',
                    children: [],
                    click: () => {}
                }];
            }
            return [];
        }
    };
    assert.deepEqual(detectErpPageAndNavigate(expandedDoc), { state: 'navigated', action: 'clicked-view-attendance' });
    assert.equal(assignedUrl, 'https://erp.abes.ac.in/Student/Attendance.aspx');
});

test('detectErpPageAndNavigate waits for XHR then reports ready once rows load', () => {
    const waitingDoc = {
        location: { pathname: '/Student/Attendance.aspx' },
        querySelector: () => null,
        querySelectorAll(sel) {
            if (sel === 'table') {
                return [{
                    querySelectorAll: () => [{
                        querySelectorAll: () => ['Subject Code', 'Subject Name', 'Total Lecture'].map(t => ({ textContent: t }))
                    }]
                }];
            }
            return [];
        }
    };
    assert.deepEqual(detectErpPageAndNavigate(waitingDoc), { state: 'waiting' });

    const readyDoc = {
        location: { pathname: '/Student/Attendance.aspx' },
        querySelector: () => null,
        querySelectorAll(sel) {
            if (sel === 'table') {
                return [{
                    querySelectorAll: () => [
                        { querySelectorAll: () => ['Subject Code', 'Subject Name', 'Total', 'Present', 'Absent'].map(t => ({ textContent: t })) },
                        { querySelectorAll: () => ['25CS301', 'OOPS Demo', '40', '34', '6'].map(t => ({ textContent: t })) }
                    ]
                }];
            }
            return [];
        }
    };
    assert.deepEqual(detectErpPageAndNavigate(readyDoc), { state: 'ready', subjectCount: 1 });
});

test('buildPostLoginNavScript compiles cleanly and never reads input values, cookies, or sends network requests', () => {
    const script = buildPostLoginNavScript();
    new Function(script);
    assert.ok(!/document\.cookie/i.test(script));
    assert.ok(!/\.value\b/i.test(script));
    assert.ok(!/localStorage|sessionStorage/i.test(script));
    assert.ok(!/fetch\(|XMLHttpRequest/i.test(script));
});
