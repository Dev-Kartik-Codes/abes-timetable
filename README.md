# ABES Timetable

Live site: https://abes-timetable.vercel.app/

Interactive, zero-dependency timetable web app for ABES Engineering College sections. Whenever the college sends a new Excel workbook on WhatsApp, you never have to edit code again.

## Features

- **All sections in one place** (e.g., `CSE-21` through `CSE-26`), auto-detected from visible sheets in the workbook (hidden sheets are ignored automatically).
- **Lab group filter (`All` / `G1` / `G2`)** so students only see their own lab batch.
- **Shareable & remembered preferences** via `localStorage` and URL params (e.g., `?section=CSE-21&batch=G1`).
- **Live status** highlighting the current (`Now`) or upcoming (`Up Next`) class, plus a lunch break divider.
- **Subject legend & mentors** parsed directly from each sheet's footer.
- **Browser `.xlsx` import** (`Import .xlsx` button) to preview any ABES workbook locally on your device or download `timetable.json`.

## Updating the Live Website (Zero Code!)

1. Download the new `.xlsx` timetable file from WhatsApp.
2. Open the [`incoming/`](incoming/) folder in this GitHub repository (works on mobile too).
3. Tap **Add file → Upload files**, drop the `.xlsx`, and commit to `main`.
4. **GitHub Actions** automatically runs `scripts/update-timetable.mjs`, validates and updates [`data/timetable.json`](data/timetable.json), and commits it back to `main`.
5. **Vercel** automatically redeploys `abes-timetable.vercel.app` in ~30 seconds.

> **One-time GitHub setting check:** If the Action ever fails with a `403` when pushing, go to **Settings → Actions → General → Workflow permissions** and enable **Read and write permissions**.

## Local Usage

Parse any ABES Excel workbook locally (requires Node.js 20+, zero `npm install` needed):

```bash
node scripts/update-timetable.mjs path/to/timetable.xlsx data/timetable.json
```

Serve the site locally to preview:

```bash
npx serve .
```

## Project Structure

- `index.html`, `style.css`, `script.js` — static frontend (zero build step)
- `lib/xlsx-reader.js` — zero-dependency OOXML `.xlsx` reader (browser + Node.js)
- `lib/timetable-parser.js` — dynamic ABES section/legend/merge parser
- `scripts/update-timetable.mjs` — CLI wrapper used locally and by GitHub Actions
- `data/timetable.json` — generated schedule consumed by the website
- `incoming/` — drop zone for new `.xlsx` files that triggers auto-updates
- `.github/workflows/update-timetable.yml` — automated parse, validate, commit & push workflow
