/**
 * Vercel Serverless Function: POST /api/publish
 *
 * Accepts an uploaded .xlsx workbook (base64) plus an admin passcode,
 * re-parses the workbook server-side with the shared parser, validates it,
 * and commits the updated data/timetable.json to GitHub so Vercel redeploys
 * the live timetable for everyone.
 *
 * Required Vercel Environment Variables:
 *   GITHUB_TOKEN     - Fine-grained PAT with Contents: Read & write on this repo
 *   PUBLISH_PASSCODE - Shared passcode required to publish live updates
 *
 * Optional Environment Variables:
 *   GITHUB_REPO      - Defaults to "Dev-Kartik-Codes/abes-timetable"
 *   GITHUB_BRANCH    - Defaults to "main"
 *   DATA_PATH        - Defaults to "data/timetable.json"
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { basename } from 'node:path';
import { parseTimetableWorkbook } from '../lib/timetable-parser.js';

const MAX_XLSX_BYTES = 3 * 1024 * 1024; // 3 MB (keeps base64 JSON under Vercel's 4.5 MB limit)
const MAX_JSON_BODY_BYTES = 4.4 * 1024 * 1024;
const DEFAULT_REPO = 'Dev-Kartik-Codes/abes-timetable';
const DEFAULT_BRANCH = 'main';
const DEFAULT_DATA_PATH = 'data/timetable.json';

function sendJson(res, status, payload) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(JSON.stringify(payload));
}

function sha256Buffer(value) {
    return createHash('sha256').update(String(value), 'utf8').digest();
}

function passcodesMatch(provided, expected) {
    return timingSafeEqual(sha256Buffer(provided), sha256Buffer(expected));
}

function sanitizeFilename(raw) {
    const cleaned = basename(String(raw || 'timetable.xlsx'))
        .replace(/[\r\n\t\0<>:"/\\|?*]+/g, ' ')
        .trim()
        .slice(0, 120);
    if (!cleaned) return 'timetable.xlsx';
    return /\.xlsx$/i.test(cleaned) ? cleaned : `${cleaned}.xlsx`;
}

function encodeRepoPath(repoPath) {
    return repoPath
        .split('/')
        .filter(Boolean)
        .map(segment => encodeURIComponent(segment))
        .join('/');
}

async function readJsonBody(req) {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
        return req.body;
    }
    if (typeof req.body === 'string') {
        return JSON.parse(req.body);
    }
    if (Buffer.isBuffer(req.body)) {
        return JSON.parse(req.body.toString('utf8'));
    }

    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > MAX_JSON_BODY_BYTES) {
            const err = new Error('Upload is too large (max 3 MB .xlsx file).');
            err.statusCode = 413;
            throw err;
        }
        chunks.push(buf);
    }
    if (total === 0) return {};
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function githubRequest(url, token, options = {}) {
    return fetch(url, {
        ...options,
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'abes-timetable-publisher',
            ...(options.headers || {})
        }
    });
}

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return sendJson(res, 405, { error: 'Method not allowed. Use POST.' });
    }

    const githubToken = process.env.GITHUB_TOKEN || '';
    const expectedPasscode = process.env.PUBLISH_PASSCODE || '';
    const repo = (process.env.GITHUB_REPO || DEFAULT_REPO).trim();
    const branch = (process.env.GITHUB_BRANCH || DEFAULT_BRANCH).trim();
    const dataPath = (process.env.DATA_PATH || DEFAULT_DATA_PATH).trim().replace(/^\/+/, '');

    if (!githubToken || !expectedPasscode) {
        return sendJson(res, 503, {
            error: 'Live publishing is not configured yet. Add GITHUB_TOKEN and PUBLISH_PASSCODE in Vercel Environment Variables and redeploy.'
        });
    }

    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
        return sendJson(res, 500, { error: 'Invalid GITHUB_REPO configuration.' });
    }

    let body;
    try {
        body = await readJsonBody(req);
    } catch (err) {
        return sendJson(res, err.statusCode || 400, {
            error: err.statusCode === 413 ? err.message : 'Invalid JSON request body.'
        });
    }

    const passcode = typeof body?.passcode === 'string' ? body.passcode : '';
    if (!passcode || !passcodesMatch(passcode, expectedPasscode)) {
        return sendJson(res, 401, { error: 'Incorrect admin passcode.' });
    }

    const rawBase64 = typeof body?.xlsxBase64 === 'string'
        ? body.xlsxBase64.replace(/^data:[^;]+;base64,/i, '').trim()
        : '';
    if (!rawBase64) {
        return sendJson(res, 400, { error: 'Missing .xlsx file data.' });
    }

    const xlsxBytes = Buffer.from(rawBase64, 'base64');
    if (xlsxBytes.length === 0) {
        return sendJson(res, 400, { error: 'Uploaded file is empty or invalid base64.' });
    }
    if (xlsxBytes.length > MAX_XLSX_BYTES) {
        return sendJson(res, 413, { error: 'Excel file exceeds the 3 MB limit.' });
    }

    const sourceFile = sanitizeFilename(body?.filename);
    const generatedAt = new Date().toISOString();

    let parsed;
    try {
        parsed = await parseTimetableWorkbook(xlsxBytes, { sourceFile, generatedAt });
    } catch (err) {
        return sendJson(res, 400, {
            error: err?.message || 'Could not parse the uploaded .xlsx workbook.'
        });
    }

    const totalClasses = parsed.sections.reduce((sum, s) => sum + s.classes.length, 0);
    if (parsed.sections.length === 0 || totalClasses === 0) {
        return sendJson(res, 400, { error: 'Workbook did not contain any valid classes.' });
    }

    const jsonText = `${JSON.stringify(parsed, null, 2)}\n`;
    const contentsBaseUrl = `https://api.github.com/repos/${repo}/contents/${encodeRepoPath(dataPath)}`;

    // 1. Look up existing file SHA on GitHub (if present)
    let existingSha = undefined;
    try {
        const getRes = await githubRequest(`${contentsBaseUrl}?ref=${encodeURIComponent(branch)}`, githubToken);
        if (getRes.ok) {
            const existing = await getRes.json();
            if (existing?.sha) existingSha = existing.sha;
        } else if (getRes.status !== 404) {
            const detail = getRes.status === 401 || getRes.status === 403
                ? 'GitHub token lacks Contents Read/Write permission for this repository.'
                : `GitHub lookup failed (HTTP ${getRes.status}).`;
            return sendJson(res, 502, { error: detail });
        }
    } catch {
        return sendJson(res, 502, { error: 'Failed to reach GitHub API.' });
    }

    // 2. Commit updated data/timetable.json to GitHub (triggers Vercel auto-redeploy)
    const wefSuffix = parsed.meta.effectiveFrom ? ` (w.e.f. ${parsed.meta.effectiveFrom})` : '';
    const commitMessage = `chore: publish timetable from ${sourceFile}${wefSuffix}`;

    let putRes;
    try {
        putRes = await githubRequest(contentsBaseUrl, githubToken, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: commitMessage,
                content: Buffer.from(jsonText, 'utf8').toString('base64'),
                branch,
                ...(existingSha ? { sha: existingSha } : {})
            })
        });
    } catch {
        return sendJson(res, 502, { error: 'Failed to commit update to GitHub API.' });
    }

    if (putRes.status === 409) {
        return sendJson(res, 409, {
            error: 'Another update was published at the same time. Please try again.'
        });
    }

    if (!putRes.ok) {
        const detail = putRes.status === 401 || putRes.status === 403
            ? 'GitHub token was rejected or lacks Contents Write permission.'
            : `GitHub commit failed (HTTP ${putRes.status}).`;
        return sendJson(res, 502, { error: detail });
    }

    const commitData = await putRes.json();

    return sendJson(res, 200, {
        ok: true,
        sourceFile: parsed.sourceFile,
        generatedAt: parsed.generatedAt,
        effectiveFrom: parsed.meta.effectiveFrom,
        sectionIds: parsed.sections.map(s => s.id),
        totalClasses,
        commitSha: commitData?.commit?.sha || '',
        commitUrl: commitData?.commit?.html_url || '',
        data: parsed
    });
}
