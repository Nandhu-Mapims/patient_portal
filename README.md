# APH Patient Portal

A read-only web portal where patients view their own hospital records from the MAPIMS HIS: visits, lab
tests, scans, medicines, bills, payments, and the documents for each hospital stay (lab investigation chart
and discharge summary). The portal never writes to the HIS.

```
client/   React (Vite) patient app: mobile-first, English
server/   Node/Express API: HIS queries, session, audit log, report proxy
docs/     data-mapping.md: which HIS tables feed each screen
```

## Run locally

Requirements: Node 20 or later, Docker (for MongoDB), and network access to the HIS.

```bash
docker compose up -d                 # MongoDB for the audit log (port 27021)

cd server
cp .env.example .env                 # then set JWT_SECRET (and REPORTS_API_URL when known)
npm install
npm test
npm run dev                          # API on http://localhost:4100

cd ../client
npm install
npm run dev                          # app on http://localhost:5173 (proxies /api to :4100)
```

Production-style run: `cd client && npm run build`, then `cd server && npm start`. The API also serves the
built app on port 4100.

Dev helper: `cd server && npm run try -- <iPat_id> [module]` runs every screen's query for one patient and
prints only to the terminal.

Sync worker (the portal's own copy of HIS records, `docs/data-store-plan.md`). Running it on the VPS, the first
backfill, switching pages to the copy, alerts: `docs/vps-docker.md` (Docker) or `docs/vps-runbook.md` (Linux services in `deploy/`). The commands print
ids, counts and timings only:

```bash
cd server
npm run sync -- worker                               # keep the copy current (run it always; start it BEFORE the backfill)
npm run sync -- patient <UHID>                       # copy one patient now
npm run sync -- backfill all --until 06:00           # copy everyone; resumes where it stopped; run at night
npm run sync -- backfill visits --from N --to N      # one-off range (progress untouched)
npm run sync -- changes --drain 50                   # one change scan now, then copy up to 50 queued patients
npm run sync -- health --test-alert                  # is the copy current; send a test alert
npm run sync -- status                               # progress, queue and record counts
npm run sync -- clear --yes                          # delete the copy (development only)
npm run compare -- --sample 300                      # live HIS vs copy for 300 random copied patients
npm run compare -- --recent 150 --queue              # check the worker's latest copies; queue any mismatch for repair
```

Pages read records through `src/records/`: `DATA_SOURCE` (every module) or `DATA_SOURCE_<MODULE>` (one module, e.g.
`DATA_SOURCE_LAB`, `DATA_SOURCE_PHARMACY_BILLS`) in `.env` = `live` (HIS, default), `store` (copy only) or `store+live`
(copy when the patient is copied, else HIS). Scan reports (PACS) and the current admission are always live.

## Security model

- **Login: development only.** Entering a UHID signs the patient in (`AUTH_MODE=uhid`). Replace this before
  go-live, and don't expose the development server to the internet.
- **Patient identity** comes from a signed, httpOnly session cookie. The patient ID is never read from the
  URL or request body. Detail lookups (a bill, an admission) also filter on the session's patient, so
  changing an ID in the URL returns 404.
- **HIS access.** The HIS endpoint takes raw SQL strings, so values go into SQL only through `sqlInt` and
  `sqlUhid` (`server/src/his/sql.js`), and a guard rejects any statement containing write or DDL keywords. A
  concurrency limit (`HIS_MAX_CONCURRENCY`) and timeouts protect the live hospital database.
- **Reports** are fetched by the server from the report service and PACS Connect, but only after checking that
  the admission or study belongs to the patient. The browser never learns those services' addresses. PDFs are
  drawn page by page in the portal's viewer with no download, print or share option, and the server refuses a
  report URL opened directly in a tab or frame (`viewerOnly`: it needs the viewer's `X-Portal-Viewer` header).
- **Screenshots and screen recording cannot be blocked by a website** (only a native app can, on Android).
  The portal deters them: reports carry a UHID + date/time watermark, the page is hidden whenever the portal
  is not the active window or Print Screen is pressed, Ctrl+P / Ctrl+S are blocked, and printing gives a
  blank page. During development the guard can be switched off with `VITE_PRIVACY_GUARD=off` in
  `client/.env` (read at build time); remove it before the go-live build.
- **No browser caching** of patient data (`Cache-Control: no-store`). The server keeps each patient's lab
  list in memory for 2 minutes (`server/src/his/cache.js`), and the app keeps responses in memory for 1 minute.
  Both are cleared on restart or reload, and the app's copy is also cleared on sign-in and sign-out.
- An **audit log** in MongoDB stores who viewed what (identifiers only, no medical content). A second
  collection, `patientLastSeen`, keeps each patient's last sign-in time so the portal can show what is new
  since then.

## Open items

1. Real login (for example an OTP to the registered mobile) before go-live.
2. Report service (`REPORTS_API_URL`): restrict it to the portal VPS and use HTTPS before go-live.
3. Confirm the lab and radiology "report ready" rules with the lab and radiology teams, and the IP payment
   view with finance (see `docs/data-mapping.md`).
4. Pharmacy counter bills (not shown yet).
8. PACS Connect (`PACS_API_URL`): restrict it to the portal VPS and use HTTPS before go-live.
5. HTTPS reverse proxy on the VPS, with `COOKIE_SECURE=true` and `NODE_ENV=production`.
6. Ask the HIS vendor for a covering index on `KMCH_Lab.dbo.Task_List_Dtl` (see `docs/data-mapping.md`,
   "Lab query performance"). Without it, lab tests for very long histories take several seconds the first time.
7. Links to other hospital sites, set in `client/.env` and read at build time: appointment booking
   (`VITE_APPOINTMENT_URL`, the booking section https://adhiparasakthihospitals.com/#book-appointment), master health checkup
   (`VITE_HEALTH_CHECKUP_URL`) and patient feedback (`VITE_FEEDBACK_URL`). They open in a new tab and receive no
   patient details.
