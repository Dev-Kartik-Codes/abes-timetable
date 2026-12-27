import test from 'node:test';
import assert from 'node:assert/strict';
import { createAttendanceApiClient, validateApiBaseUrl } from '../lib/attendance-api.js';

test('validateApiBaseUrl allows HTTPS and localhost dev, rejects legacy portal and plain HTTP', () => {
    assert.deepEqual(
        validateApiBaseUrl('https://attendance-api.abes.ac.in/v1/'),
        { ok: true, url: 'https://attendance-api.abes.ac.in/v1' }
    );
    assert.deepEqual(
        validateApiBaseUrl('http://localhost:8080/api'),
        { ok: true, url: 'http://localhost:8080/api' }
    );
    assert.equal(validateApiBaseUrl('https://erp.abes.ac.in').ok, false);
    assert.equal(validateApiBaseUrl('https://erp.abes.ac.in/login').ok, false);
    assert.equal(validateApiBaseUrl('http://example.edu/api').ok, false);
    assert.equal(validateApiBaseUrl('not-a-url').ok, false);
});

test('demo client runs full 2-step OTP flow with randomized code and rejects wrong OTP', async () => {
    const client = createAttendanceApiClient({ mode: 'demo', demoDelayMs: 0 });
    const otpRes = await client.requestOtp({ admissionNo: '2025DEMO001', password: 'demo-password' });
    assert.match(otpRes.demoOtp, /^\d{6}$/);
    assert.ok(otpRes.sessionToken);

    await assert.rejects(
        () => client.verifyOtp({ sessionToken: otpRes.sessionToken, otp: '000000' }),
        /Invalid demo OTP/
    );

    const verified = await client.verifyOtp({ sessionToken: otpRes.sessionToken, otp: otpRes.demoOtp });
    assert.ok(verified.accessToken);
    assert.equal(verified.dataset.isSample, true);
    assert.ok(verified.dataset.semesters[0].subjects.length >= 5);

    const logs = await client.fetchSubjectLogs({ semester: 'Sem III', subjectCode: '25CS301' });
    assert.ok(logs.entries.length > 0);
});

test('official API client follows documented REST contract without leaking password past request-otp', async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
        calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
        if (url.endsWith('/request-otp')) {
            return new Response(JSON.stringify({
                sessionToken: 'sess-123',
                deliveryHint: '••••4321',
                expiresInSec: 300
            }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.endsWith('/verify-otp')) {
            return new Response(JSON.stringify({
                accessToken: 'tok-abc',
                expiresInSec: 900
            }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.endsWith('/attendance')) {
            return new Response(JSON.stringify({
                schemaVersion: 1,
                semester: 'Sem III',
                portalPercent: 80,
                subjects: [{ code: 'CS101', name: 'Intro CS', total: 10, present: 8, absent: 2 }]
            }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.includes('/attendance/CS101/logs')) {
            return new Response(JSON.stringify({
                entries: [{ date: '10 Oct 2026', lectures: 1, status: 'P' }]
            }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    };

    const client = createAttendanceApiClient({
        mode: 'api',
        baseUrl: 'https://attendance-api.example.edu/v1',
        fetchImpl: mockFetch
    });

    const otpStep = await client.requestOtp({ admissionNo: 'ADM123', password: 'secret' });
    assert.equal(otpStep.sessionToken, 'sess-123');
    assert.equal(calls[0].body.password, 'secret');

    const verified = await client.verifyOtp({ sessionToken: otpStep.sessionToken, otp: '654321' });
    assert.equal(verified.accessToken, 'tok-abc');
    assert.equal(verified.dataset.isSample, false);
    assert.equal(verified.dataset.semesters[0].subjects[0].code, 'CS101');
    assert.equal(calls[1].body.password, undefined);
    assert.equal(calls[2].headers.Authorization, 'Bearer tok-abc');

    const logs = await client.fetchSubjectLogs({ accessToken: verified.accessToken, semester: 'Sem III', subjectCode: 'CS101' });
    assert.equal(logs.entries.length, 1);
    assert.equal(calls[3].headers.Authorization, 'Bearer tok-abc');
});
