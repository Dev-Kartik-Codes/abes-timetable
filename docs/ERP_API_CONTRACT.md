# Minimal Read-Only ERP Attendance API Contract

This document defines the minimal JSON API that the college / eKdanta ERP team can expose alongside the existing portal **without modifying the live ERP UI** or scraping HTML.

Once deployed under an HTTPS origin (e.g., `https://attendance-api.abes.ac.in/v1`), students can sign in directly from `attendance.html` using the **Admission Number + Password → Get OTP → Verify OTP** flow built into this frontend.

> **Why a dedicated read-only API?**
> - Zero disturbance to the existing ERP frontend or admin modules.
> - Zero scraping or bypassing of anti-bot / reCAPTCHA protections.
> - Passwords and OTPs are never logged or stored by `abes-timetable`.
> - Responses are tiny JSON payloads (~2 KB), so mobile load times are near-instant.

---

## Base URL & CORS

- Must use **HTTPS** (plain HTTP is rejected by `lib/attendance-api.js` except on `localhost` / `127.0.0.1`).
- Set `Access-Control-Allow-Origin` strictly to the approved frontend origin(s), e.g.:
  - `https://abes-timetable.vercel.app`
- Allow headers: `Content-Type`, `Authorization`.
- Do **not** point `attendance.html` directly at `https://erp.abes.ac.in` (the client rejects it).

---

## Endpoints

### 1. Request OTP
`POST /request-otp`

Verifies the student's ERP password hash and dispatches a short-lived numeric OTP to their registered mobile number and/or email. **Never return or log the password.**

**Request body:**
```json
{
  "admissionNo": "2025XXXXXX",
  "password": "********"
}
```

**Response (`200 OK`):**
```json
{
  "sessionToken": "opaque-random-short-lived-token",
  "deliveryHint": "••••••1234 / registered email",
  "expiresInSec": 300,
  "resendAfterSec": 30
}
```

**Errors:** `401` (invalid credentials), `429` (rate limit exceeded).

---

### 2. Verify OTP
`POST /verify-otp`

Validates the OTP against the hashed value tied to `sessionToken` (single-use, max 5 attempts).

**Request body:**
```json
{
  "sessionToken": "opaque-random-short-lived-token",
  "otp": "482910"
}
```

**Response (`200 OK`):**
```json
{
  "accessToken": "short-lived-bearer-token",
  "expiresInSec": 900,
  "attendance": {
    "schemaVersion": 1,
    "activeSemesterId": "Sem III",
    "semesters": [
      {
        "id": "Sem III",
        "label": "Sem III",
        "groupSection": "CSE-2 SEC-XX",
        "portalPercent": 82.7,
        "syncedAt": "2026-12-27T06:00:00.000Z",
        "subjects": [
          {
            "code": "25CS301",
            "name": "OOPS with C++",
            "total": 55,
            "present": 43,
            "absent": 12,
            "reportedPercent": 78.18
          }
        ]
      }
    ]
  }
}
```

*(Optionally omit `attendance` from `/verify-otp`; the frontend will automatically call `GET /attendance` with the returned `accessToken`.)*

---

### 3. Get Attendance Summary (Optional refresh / semester switch)
`GET /attendance?semester=Sem%20III`  
Header: `Authorization: Bearer <accessToken>`

Returns the same `{ schemaVersion, activeSemesterId, semesters }` JSON object as above.

---

### 4. Get Subject Day-by-Day Log (Mirrors `[+]` popup)
`GET /attendance/:subjectCode/logs?semester=Sem%20III`  
Header: `Authorization: Bearer <accessToken>`

**Response (`200 OK`):**
```json
{
  "subjectCode": "25VA302",
  "entries": [
    { "date": "06 Oct 2026", "lectures": 1, "status": "P" },
    { "date": "17 Nov 2026", "lectures": 1, "status": "A" }
  ]
}
```

---

## Minimum Security Checklist for Deployment

1. **Read-only DB credentials** for attendance tables (`SELECT` only — no write access to academic/finance/admin tables).
2. **Scoped bearer tokens** (`accessToken` valid 15–60 min, scoped solely to that student's own attendance).
3. **Hashed, single-use OTPs** expiring in 5 minutes with attempt caps (`<= 5` tries) and per-IP / per-admission-number rate limiting.
4. **No plaintext password/OTP logging** in application logs, error trackers, or analytics.
5. **Parameterized SQL queries** and strict input validation on `admissionNo`, `semester`, and `subjectCode`.
6. **Authorized abuse protection** as required by college IT policy (e.g., Turnstile/reCAPTCHA verified server-side, or campus-approved SSO).

## Connecting the Frontend

Open `attendance.html`, expand **Connect official ERP API (Tech team)** inside the Sign-In card, paste the deployed `https://...` base URL, and save. The frontend automatically switches from **Demo Preview** to the official endpoint.
