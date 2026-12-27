import { getSampleAttendanceData, sanitizeText, validateAttendanceDataset } from './attendance-parser.js';

const BLOCKED_LEGACY_HOSTS = new Set(['erp.abes.ac.in', 'www.erp.abes.ac.in']);

/**
 * Validates an authorized JSON API base URL configured by the college / ERP team.
 * Rejects plain http (except localhost/127.0.0.1 dev servers) and rejects the legacy
 * HTML/reCAPTCHA portal host so credentials are never posted to the wrong target.
 */
export function validateApiBaseUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) {
        return { ok: false, error: 'Enter the official API base URL (e.g. https://attendance-api.abes.ac.in/v1).' };
    }

    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch {
        return { ok: false, error: 'That is not a valid URL.' };
    }

    const host = parsed.hostname.toLowerCase();
    const isLocalDev = host === 'localhost' || host === '127.0.0.1';

    if (BLOCKED_LEGACY_HOSTS.has(host)) {
        return {
            ok: false,
            error: 'Use the new read-only JSON API endpoint provided by the college ERP team, not the legacy erp.abes.ac.in HTML portal.'
        };
    }

    if (parsed.protocol !== 'https:' && !(isLocalDev && parsed.protocol === 'http:')) {
        return { ok: false, error: 'API endpoint must use HTTPS (plain HTTP is allowed only on localhost).' };
    }

    const normalized = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
    return { ok: true, url: normalized };
}

function generateDemoOtp() {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        const buf = new Uint32Array(1);
        crypto.getRandomValues(buf);
        return String(100000 + (buf[0] % 900000));
    }
    return String(Math.floor(100000 + Math.random() * 900000));
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function normalizeOtpError(payload, status) {
    if (payload && typeof payload.error === 'string' && payload.error.trim()) {
        return sanitizeText(payload.error, 200);
    }
    if (status === 401) return 'Invalid admission number, password, or OTP.';
    if (status === 429) return 'Too many attempts. Please wait a minute and try again.';
    return `ERP API request failed (HTTP ${status}).`;
}

/**
 * Creates a client for either:
 * - Demo mode (`mode: 'demo'`): simulates the exact 2-step OTP flow locally with
 *   anonymized sample data (never transmits or stores passwords).
 * - Official API mode (`mode: 'api'`): calls the college team's documented JSON API
 *   conforming to docs/ERP_API_CONTRACT.md.
 */
export function createAttendanceApiClient({ mode = 'demo', baseUrl = '', fetchImpl = null, demoDelayMs = 450 } = {}) {
    if (mode === 'demo') {
        let activeSession = null;

        return {
            mode: 'demo',

            async requestOtp({ admissionNo, password }) {
                const cleanAdm = sanitizeText(admissionNo, 40);
                if (!cleanAdm) throw new Error('Enter a test admission number (e.g. 2025DEMO001).');
                if (!password) throw new Error('Enter any test password to preview the OTP step.');

                if (demoDelayMs > 0) await delay(demoDelayMs);

                const demoOtp = generateDemoOtp();
                const sessionToken = `demo-${Date.now()}`;
                activeSession = {
                    sessionToken,
                    demoOtp,
                    expiresAt: Date.now() + 5 * 60 * 1000
                };

                // Intentionally discard password immediately — never stored or returned.
                return {
                    sessionToken,
                    deliveryHint: 'registered mobile / email (Demo preview — no SMS sent)',
                    expiresInSec: 300,
                    resendAfterSec: 30,
                    demoOtp
                };
            },

            async verifyOtp({ sessionToken, otp }) {
                if (!activeSession || activeSession.sessionToken !== sessionToken) {
                    throw new Error('OTP session expired. Request a new OTP.');
                }
                if (Date.now() > activeSession.expiresAt) {
                    activeSession = null;
                    throw new Error('OTP expired. Request a new OTP.');
                }
                const cleanOtp = sanitizeText(otp, 10).replace(/\D/g, '');
                if (cleanOtp !== activeSession.demoOtp) {
                    throw new Error(`Invalid demo OTP. Enter the preview code shown above (${activeSession.demoOtp}).`);
                }

                if (demoDelayMs > 0) await delay(demoDelayMs);
                activeSession = null;

                const sample = getSampleAttendanceData();
                sample.isSample = true;
                return {
                    accessToken: `demo-token-${Date.now()}`,
                    expiresInSec: 900,
                    dataset: sample
                };
            },

            async fetchSubjectLogs({ semester, subjectCode }) {
                if (demoDelayMs > 0) await delay(Math.min(250, demoDelayMs));
                const sample = getSampleAttendanceData();
                const sem = sample.semesters.find(s => s.label === semester) || sample.semesters[0];
                const sub = sem?.subjects.find(s => s.code === subjectCode);
                return { entries: sub?.history || [] };
            }
        };
    }

    const check = validateApiBaseUrl(baseUrl);
    if (!check.ok) {
        throw new Error(check.error);
    }
    const cleanBase = check.url;
    const doFetch = fetchImpl || globalThis.fetch.bind(globalThis);

    async function jsonRequest(path, { method = 'GET', body = null, accessToken = '' } = {}) {
        const headers = { Accept: 'application/json' };
        if (body !== null) headers['Content-Type'] = 'application/json';
        if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

        const response = await doFetch(`${cleanBase}${path}`, {
            method,
            headers,
            body: body !== null ? JSON.stringify(body) : undefined,
            credentials: 'omit',
            cache: 'no-store'
        });

        let payload = null;
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }

        if (!response.ok) {
            throw new Error(normalizeOtpError(payload, response.status));
        }
        return payload;
    }

    return {
        mode: 'api',
        baseUrl: cleanBase,

        async requestOtp({ admissionNo, password }) {
            const cleanAdm = sanitizeText(admissionNo, 40);
            if (!cleanAdm || !password) {
                throw new Error('Enter your admission number and password.');
            }
            const data = await jsonRequest('/request-otp', {
                method: 'POST',
                body: { admissionNo: cleanAdm, password }
            });
            if (!data?.sessionToken || typeof data.sessionToken !== 'string') {
                throw new Error('API response missing sessionToken.');
            }
            return {
                sessionToken: data.sessionToken,
                deliveryHint: sanitizeText(data.deliveryHint || 'your registered mobile number / email', 120),
                expiresInSec: Number(data.expiresInSec) || 300,
                resendAfterSec: Number(data.resendAfterSec) || 30
            };
        },

        async verifyOtp({ sessionToken, otp }) {
            const cleanOtp = sanitizeText(otp, 10).replace(/\D/g, '');
            if (!sessionToken) throw new Error('Request an OTP first.');
            if (cleanOtp.length < 4) throw new Error('Enter the OTP sent to your registered mobile / email.');

            const data = await jsonRequest('/verify-otp', {
                method: 'POST',
                body: { sessionToken, otp: cleanOtp }
            });

            if (!data?.accessToken || typeof data.accessToken !== 'string') {
                throw new Error('API response missing accessToken.');
            }

            let dataset = validateAttendanceDataset(data.attendance || data.dataset || data);
            if (!dataset) {
                const attendanceData = await jsonRequest('/attendance', {
                    method: 'GET',
                    accessToken: data.accessToken
                });
                dataset = validateAttendanceDataset(attendanceData);
            }

            if (!dataset) {
                throw new Error('Attendance payload returned by API did not match the expected schema.');
            }
            dataset.isSample = false;

            return {
                accessToken: data.accessToken,
                expiresInSec: Number(data.expiresInSec) || 900,
                dataset
            };
        },

        async fetchAttendance({ accessToken, semester = '' }) {
            const query = semester ? `?semester=${encodeURIComponent(semester)}` : '';
            const payload = await jsonRequest(`/attendance${query}`, {
                method: 'GET',
                accessToken
            });
            const dataset = validateAttendanceDataset(payload);
            if (!dataset) {
                throw new Error('Attendance payload returned by API did not match the expected schema.');
            }
            dataset.isSample = false;
            return dataset;
        },

        async fetchSubjectLogs({ accessToken, semester, subjectCode }) {
            const params = new URLSearchParams();
            if (semester) params.set('semester', semester);
            const path = `/attendance/${encodeURIComponent(subjectCode)}/logs${params.toString() ? `?${params}` : ''}`;
            const payload = await jsonRequest(path, {
                method: 'GET',
                accessToken
            });
            return {
                entries: Array.isArray(payload?.entries) ? payload.entries : []
            };
        }
    };
}
