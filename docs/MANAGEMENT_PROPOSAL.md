# ABES Unified Timetable & Attendance — Progress & Integration Brief

This summary captures what is **already built and working** on the `feat/attendance` branch, what we discovered from the ERP Network tab, and the smallest possible step needed from the ERP/tech team to switch live login on—**without modifying the existing ERP web UI**.

---

## 1. What Is Already Built (Ready to Demo)

- **Installable Mobile App (PWA):** Unified `Timetable` and `Attendance` navigation bar, manifest with direct app shortcuts, and offline-capable Service Worker (`sw.js`) for instant mobile opening.
- **2-Step OTP Sign-In UI (`attendance.html`):**
  - Admission Number + Password → **Get OTP** → 6-digit OTP → **Verify & View Attendance**.
  - Runs safely in **Demo preview mode** today (never transmits or stores real passwords).
  - Plugs straight into an official HTTPS JSON backend via `lib/attendance-api.js` without changing a line of UI code.
- **Mobile Attendance Dashboard:**
  - Circular progress ring + dual percentage display (**Total Lectures %** weighted by lecture count alongside **Subject avg / Portal %**).
  - Semester selector, configurable target `%` (65%–90%, default 75%), sorting, search, and status filters (`Safe`, `On edge`, `Below target`) with exact *"Can miss X"* / *"Attend next X"* math.
  - **Day-by-day `[+]` log modal:** Dated `P`/`A` history with filters (`All`, `Present`, `Absent`).
  - **Timetable link:** Matches today's scheduled classes from `data/timetable.json` to attendance cards (handling wildcard codes like `25OE3XX` → `25OE310` and `VA` → `25VASV301`).
- **Automated Tests:** 14 unit tests covering attendance math, target edge cases, parser formats, URL-hash handoff, and the API adapter contract.

---

## 2. Key Discovery from the ERP Network Tab

From the DevTools Fetch/XHR trace shared by the tech head, the existing eKdanta ASP.NET portal **already serves attendance as tiny JSON payloads** (`0.3–1.2 kB`):

| Existing XHR Handler | Size | Role |
| --- | --- | --- |
| `getStudentAtt` (×2) | `0.4 kB`, `1.2 kB` | Likely semester/group metadata + subject-wise attendance |
| `Get_SubscriptionPerc` | `0.3 kB` | Likely overall `Attendance %` figure |
| `getEventAtt` | `0.4 kB` | Likely non-academic/event attendance |
| `KeepSessionAlive.aspx` | `0.3 kB` | Confirms ASP.NET session-cookie authentication |

**Why this matters:** No HTML scraping is needed for attendance data, and the ERP team does **not** need to rewrite existing attendance SQL queries or touch the live ERP web pages.

---

## 3. Why Not a Headless Browser Bot?

| Criteria | Headless Browser Bot | Thin Read-Only API / Mobile Token Endpoint |
| --- | --- | --- |
| Disturbs live ERP UI? | Risks breaking/spamming UI | **No** — separate read-only endpoint |
| Student password security | Central bot holds every student's ERP password + OTP | **Safe** — short-lived scoped bearer token only |
| Speed on mobile | 5–15 s per login | **< 1 s** (`~2 kB` JSON total) |
| Load at 9 AM (100+ students) | Heavy RAM (200–500 MB/browser), crashes easily | Tiny, stateless HTTP requests |
| Breaks on reCAPTCHA/HTML tweaks? | Yes, immediately | **No** — stable JSON contract |

---

## 4. Minimum Next Step Needed from ERP / Tech Head

To connect `attendance.html` to live student records (zero installs, zero copy-paste, works on Android & iPhone):

1. **Share sanitized JSON shapes** (keys only, no cookies/personal data) for `getStudentAtt` (both calls), `Get_SubscriptionPerc`, `getEventAtt`, and the `[+]` day-log endpoint so we can match the ERP's native format directly.
2. **Confirm one sanctioned auth path:**
   - Either provide the **mobile-app token API** (if the eKdanta Google Play / App Store app already exposes one), **or**
   - Deploy a thin read-only gateway implementing [ERP_API_CONTRACT.md](ERP_API_CONTRACT.md) with `Access-Control-Allow-Origin: https://abes-timetable.vercel.app`, short-lived bearer tokens, and `SELECT`-only access to attendance tables.
3. Paste the approved `https://...` base URL into **Connect official ERP API (Tech team)** inside `attendance.html` (or configure it as the default in `lib/attendance-api.js`) to go live.
