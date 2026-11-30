# Plan: the portal's own copy of patient records

Status: written 25 Nov 2026. **Phases 1-5 done 26 Nov 2026** (section 12): every HIS module copies and matches the live pages; census "Zpatients" are excluded; the sync worker keeps the copy within about 10 minutes of HIS; every page can read the copy (dev server: `DATA_SOURCE=store+live`). Phase 6: alerts and VPS runbook done (`docs/vps-runbook.md`); backups planned later (decision 26 Nov 2026). Next: the VPS run.
Approval (section 9) is needed before copying all patients.

## 1. Goal

Today every portal page reads live from HIS, and scan reports come from PACS Connect. If HIS is ever shut down or
replaced, patients would lose their records in the portal.

So the portal will keep **its own copy of the HIS records** it shows patients, in its own database:

- **Copied from HIS:** patient details, visits, lab tests and results, medicines, bills, surgeries, physio,
  insurance, photo and discharge summaries.
- **Not copied: scan reports.** They stay live from PACS Connect, as today: both the study list and
  the final PDFs (decision, 25 Nov 2026). HIS has no scan report text anyway. `KMCH_Radiology` holds orders
  and status only: its `Proc_Result` table has 0 rows.
- **The report service is no longer needed.** It only turns HIS data into PDFs:
  - the lab chart comes from the lab results we already copy;
  - the discharge summary is stored in HIS as HTML (`Mast_Dis_Summary.cSummary`).

The portal then reads HIS records only from its own copy. If HIS is closed, those keep working with
everything copied up to that day. Scan reports depend on PACS Connect staying up.

**Still true:**
- HIS and PACS are only ever read. The sync uses the existing `hisQuery` guard, which blocks any write.
- Reports stay view-only.
- Word scan reports are never fetched.

## 2. What is stored, and how big

Estimated 25 Nov 2026 from the portal's own queries on sampled patients and catalog row counts. Expect ±30%.

| Data | Source | Records | Size now | Per year |
|---|---|---|---|---|
| Patient details (incl. mobile for login), address | HIS `Mast_Patient`, `Mast_Pat_Addr` | 5.29 M | 2.5 GB | +0.15 GB |
| OP visits and IP stays (+ stay details) | `Mast_OP_Admission`, `Mast_IP_Admission`, billing | 6.44 M | 1.5 GB | +0.4 GB |
| Lab tests and result values (incl. culture) | `EMR_Orders`, `KMCH_Lab` | 1.29 M tests | 1.9 GB | +0.7 GB |
| Scan orders and status | `EMR_Rad_Orders`, `KMCH_Radiology` | 0.39 M | 0.15 GB | +0.05 GB |
| Prescriptions, free pharmacy medicines | `Emr_Meds`, `KMCH_Pharmacy` | 1.7 M | 0.6 GB | +0.2 GB |
| Bills, bill lines, receipts, insurance | `KMCH_Billing` | 1.2 M bills | 1.3 GB | +0.4 GB |
| Surgeries, physiotherapy | `KMCH_OT`, `ASTIL_Physiotherapy` | 62 k | 0.03 GB | small |
| Discharge summaries (HTML, average 42 KB) | `Mast_Dis_Summary` | 58 k | 2.4 GB | +1.5 GB |
| Patient photos (JPEG, about 7 KB each) | `Mast_Patient_IDProof` | 1.6 k | 0.01 GB | small |
| **Total** | | | **~10.5 GB raw, about 5 GB in MongoDB** | **~3.5 GB** |

Scan reports are not stored. They are fetched live from PACS, which would otherwise add 20–35 GB of PDFs.

**Measured 26 Nov 2026** (section 12, phase 3): with census "Zpatients" left out, the copy is about **6 GB on
disk** (compressed, with indexes), growing about 1.5–2 GB a year. The full backfill takes **about 6 hours**.

**Server:** 50 GB SSD and 8 GB RAM, plus a **separate** backup disk or server of the same size.

## 3. How it works

```
          (read-only, throttled)
HIS SQL  ────────────────────►  Sync worker  ──►  MongoDB (records)  ──►  Portal API  ──►  Patients
                                (separate process)                          ▲
PACS Connect (scan list + final PDFs, live, as today)  ───────────────────────┘
```

- **The sync worker** is a separate Node process (`server/src/sync/`) that shares the portal's query code. It
  runs on its own schedule. If it stops, the portal keeps serving the last copy.
- **The portal API** reads from MongoDB only. A per-module switch (`DATA_SOURCE` = `live` | `store` |
  `store+live`) lets us move one page at a time and go back if needed (section 7).

### Reuse, not rewrite

The query modules in `server/src/his/queries/` already produce exactly what each page shows. The same goes for
their mapping functions: `labStatus`, `toResultRow`, `toCulture`, `groupSurgeries`, `physioStatus`,
`settlement`, `insuranceView`, the address rule, and so on. The sync calls the same code and stores the result,
so the copy holds the same values as the live pages.

One change is needed in each module. Today every query filters on one patient (`where iPat_id = …`). Each will
take a **scope** instead:
- one patient (as now), or
- a range of record IDs (for the first full copy, 5,000 records per query).

The SELECT, the joins and the mapping stay the same.

## 4. Database design (MongoDB)

One collection per record type. Every document has the same envelope:

```js
{
  _id: 'op:1234567',          // source + source primary key: re-syncing the same record overwrites it
  patId: 987654,              // HIS iPat_id (indexed), uhid: '<UHID>' (indexed)
  date: '2026-11-20T10:15:00',// for newest-first lists
  data: { ... },              // exactly the object the page shows today
  hash: 'sha1…',              // of data: unchanged records are not rewritten
  syncedAt: ISODate, removedAt: ISODate | null  // removed = no longer returned by HIS (cancelled, deactivated)
}
```

**Collections:**
- `patients`: profile, mobile, UHID, and a photo reference. Login looks up here.
- `visits`, `stays`, `labTests` (with result values and culture inside), `scanOrders`, `prescriptions`,
  `freeMedicines`, `bills` (with lines inside), `receipts`, `insurance`, `surgeries`, `physio`,
  `dischargeSummaries`.
- `syncState`: per source, the last successful run, last ID copied, errors and lag. **No patient data.**

Scans have no collection. The Scans tab keeps calling PACS live (`server/src/pacs/client.js`, unchanged).

**Rules carried over:**
- A record is "removed" when HIS no longer returns it, for example a cancelled bill. It is hidden from patients,
  not deleted, so the copy matches HIS.
- A discharge summary is shown only once signed (`bSign = 1`).
- Its HTML is cleaned with an allow-list before saving: no scripts, styles or links. It is never shown raw.

## 5. The first full copy (backfill)

Run at night (10 pm–6 am), with at most 2–4 HIS queries at a time (`HIS_MAX_CONCURRENCY`). It can be paused
and resumed: each step saves the last ID it finished in `syncState`.

| Order | Step | How | HIS load / time |
|---|---|---|---|
| 1 | Patients (login needs these first) | `Mast_Patient` + address by `iPat_id` range, 5,000 per query | ~1,060 queries, 1 night |
| 2 | Visits and stays | by `iOP_id` / `iIP_id` range | ~1,300 queries, 1 night |
| 3 | Bills, receipts, insurance | by bill / receipt ID range | ~1,000 queries, 1 night |
| 4 | Lab tests, then result values for final tests | by order ID range, then results in 250-test chunks (as `labTaskSummary` does) | ~3,000 queries, 2–3 nights |
| 5 | Prescriptions, pharmacy, scan orders | by ID range | ~800 queries, 1 night |
| 6 | Surgeries, physio, photos | by ID range (small tables) | minutes |
| 7 | Discharge summaries | by `iDisChrg_id` range, 200 per query (large HTML) | ~300 queries, 1 night |

**About 8–10 nights** in total. Each step's row counts are checked against HIS when it finishes.

## 6. Keeping it up to date (incremental sync)

Most HIS tables have only a **created** date, and few have a true "modified" date. Status changes are stored
as their own unindexed dates (lab approval, discharge, bill cancellation, surgery completion). So the sync
re-copies **patients who had recent activity**, and their whole record is refreshed together.

**Every 10 minutes: patients with new activity.**
- Find patients with new rows since the last run, using indexed date columns:
  - `Mast_OP_Admission.dOP_dt` and `Mast_IP_Admission.dIP_dt` / `dCreate_dt`
  - `EMR_Orders.dEMR_Order_Dt`, `EMR_Rad_Orders.dEMR_Rad_Order_Dt`, `EMR_Meds.dEMR_Meds_dt`, `EMR_Pres.dEMR_Pres_dt`
  - `Bill_Header.dBill_dt` / `dCreate_dt` and `IP_Bill_Header.dBill_dt`
  - `KMCH_Pharmacy.PatMeds_Issue.dCreate_dt` and `Sales_Return.dCreate_dt`
  - `Mast_Patient.dReg_dt` (new registrations)
- Queue those patients and re-copy each one with the per-patient queries the portal uses today.
- Expected 1,500–3,000 patients a day, about 15 queries each.

**Every night: last 7 days.**
- Re-copy every patient with activity in the last 7 days.
- This picks up lab results approved later, discharges, final IP bills, surgery completion, physio completion
  and signed discharge summaries.
- Lab result values are fetched only for tests that were not final in the copy.

**Every week (Sunday night): last 60 days, plus profile changes.**
- Re-copy patients active in the last 60 days, for late corrections and cancellations.
- Profile edits: `Mast_Patient.dModify_dt` / `dSAupdateddt` (not indexed, so this is one scan a week). Then
  re-copy those patients' details.

**Nightly reconciliation.** Compare counts per source table between HIS and the copy for the last 30 days. Any
gap re-queues those patients. Only counts go to the log, no patient values.

**When a patient signs in.** If the patient's copy is older than 10 minutes, queue a refresh. The pages show
the copy straight away.

## 7. Switching the portal to read from the copy

1. **Add a records layer** (`server/src/records/`): one function per page, for example `records.visits(patId)`.
   It reads MongoDB, or live HIS, according to `DATA_SOURCE` for that module. Routes call this instead of
   the query modules.
2. **Build a comparison tool:** `npm run compare -- --sample 300`. For sampled patients it compares the live
   result with the copy, module by module, and prints **mismatch counts only**. A module switches to `store`
   when 300 patients match, ignoring records newer than the last sync.
3. **Trial mode `store+live`:** read the copy; if a patient isn't copied yet, read live and queue a copy.
4. **Login** moves to `patients` in MongoDB last, after the patient backfill and comparison pass. Login then
   works without HIS.
5. **New page changes:**
   - Stay documents show the discharge summary from the stored HTML and the lab chart from stored lab results,
     instead of report service PDFs.
   - Scan reports: no change, still live from PACS.
   - Pages show "Records updated <time>" from `syncState`.
6. **AI insights, health timeline, checkup suggestion:** these are built from the same lists, so they read
   the copy automatically. No change in what is sent to the AI: still no name or UHID.

## 8. Security and running it

- **Encryption at rest:**
  - full-disk encryption (BitLocker/LUKS) on the database disk;
  - MongoDB with authentication, listening only on localhost or the private network.
- **Access:** only the portal API and the sync worker can reach the database, each with its own MongoDB user;
  the sync worker is the only writer. The existing audit log keeps recording every patient view.
- **Backups:**
  - nightly encrypted `mongodump` to a separate server or disk;
  - keep 30 days of backups;
  - **test a restore every month.**
  - Once HIS is closed, this backup is the only other copy.
- **Monitoring:** alert IT by email or WhatsApp when:
  - a sync step fails three times;
  - lag is over 1 hour (daytime);
  - reconciliation finds gaps;
  - the disk is over 80% full.
- **HIS load:** backfill only at night, at most 4 queries at a time, and slow queries are logged (`HIS_SLOW_MS`).
  Pause backfill straight away if HIS staff report slowness.
- **No patient data in logs or the repo:** sync logs hold IDs, counts and timings only, as now.

### If HIS is closed (runbook)

1. Run a final full re-copy of the last 60 days, plus reconciliation for all tables.
2. Set `DATA_SOURCE=store` for every module and stop the sync worker.
3. Show "Records up to <date>" on the pages.
4. Keep backups running. Records remain viewable for as long as the retention policy says (section 9).
5. **For a new HIS:** write a new reader for it that fills the same collections. The portal pages don't change.

Scan reports are not covered by this runbook. They need PACS Connect to stay running. If PACS is ever
to be closed, copying its final PDFs (about 20–35 GB) can be added then. The date-range query and
`/file?format=pdf` support it.

## 9. Approvals and decisions needed before building

| # | Decision | Who |
|---|---|---|
| 1 | The portal may keep a copy of patient records. This reverses the earlier "fetch and display only" rule. | Management, privacy officer |
| 2 | How long records are kept, and what happens to a deceased or inactive patient's copy | Medical records (MRD), legal |
| 3 | Where the copy is hosted: a hospital server, or a VPS in India; disk encryption; who holds the keys | IT, privacy officer |
| 4 | Discharge summary shown as HTML instead of the report service PDF, and only once signed | MRD |
| 5 | Night window and query limit for the backfill | HIS vendor / IT |
| 6 | Firewall for PACS before go-live (already an open item; it stays in use for scans) | IT / network |

## 10. Phases and effort (one developer)

| Phase | Work | Effort |
|---|---|---|
| 0 | Approvals in section 9 (in parallel; build starts after #1 and #3) | — |
| 1 | Foundation: MongoDB collections and indexes, sync worker skeleton, `syncState`, hash-based upsert, encryption helpers. Scope refactor and backfill for **patients + visits** only | 4–5 days |
| 2 | Comparison tool; switch visits to `store+live` on the dev server; check against live | 2 days |
| 3 | Scope refactor and backfill for the other HIS modules: bills, lab + results, medicines, pharmacy, surgeries, physio, insurance, photos, discharge summaries (with HTML cleaning) | 7–8 days |
| 4 | Incremental sync (10 min / nightly / weekly), reconciliation, sign-in refresh | 4–5 days |
| 5 | Records layer, all pages to `store+live`, login from the copy, "Records updated" note, discharge summary HTML view | 4–5 days |
| 6 | Backups, restore test, alerts, runbook; full backfill on the live server (about 8–10 nights) | 3 days + backfill |
| **Total** | | **about 5 weeks**, plus the night backfill |

Each phase ends with `npm test` passing and a comparison run on test UHIDs. Phases 1–2 also prove the
approach on one module before the rest is built.

## 11. Risks

| Risk | What we do |
|---|---|
| Backfill slows HIS for staff | Night only, max 4 queries, pausable, slow-query log; small batches |
| A change in HIS is missed (no "modified" date on most tables) | Re-copy whole patients on activity; nightly 7-day and weekly 60-day sweeps; nightly count reconciliation |
| HIS vendor changes table structure | The comparison tool and reconciliation will show it; the sync stops a module on query errors rather than storing bad data |
| The copy shows something HIS has since corrected | Same as above; the page shows "Records updated <time>" |
| A stored copy of medical records is a bigger privacy responsibility | Encryption, separate DB users, audit, backups with restore tests, retention policy, approvals before build |
| PACS Connect is down or closed | Scan reports show "temporarily unavailable", as today; all other records still work from the copy. PDF copying can be added later (runbook note) |

## 12. Progress

### Phase 1: done 26 Nov 2026

**Built:**
- **Shared scope** (`patScope` in `server/src/his/sql.js`): the profile and visits SQL now run for one
  patient or for an `iPat_id` range, at most 20,000 ids, with the same joins and rules. Page results are
  unchanged.
- **Query functions for the sync:** `listProfiles(scope)` adds `dead` for sign-in; `listVisitsInScope(scope)`
  adds `patId`.
- **Store** (`server/src/store/`):
  - collections `patients` (with `uhid` and `dead` outside `data`), `visits` and `syncState`;
  - the record envelope from section 4;
  - `planWrites`, which adds new records, rewrites changed ones (by hash), skips unchanged ones, marks
    records HIS no longer returns as removed, and restores them if they come back.
- **Sync worker** (`server/src/sync/`, `npm run sync`):
  - `patient <UHID>`, `backfill`, `status`, and `clear` (development only);
  - the backfill resumes from its last batch, stops between batches on Ctrl+C, `--until HH:MM` or
    `--max-batches`, and retries a failed batch three times;
  - `--from/--to` runs a one-off range without touching saved progress.
- **Tests:** `server/test/store.test.js` covers scope safety, the write plan and the row-to-record mapping.

**Checked on live HIS** (counts only printed):
- For 5 test patients, the copied profile and visits are identical to what the pages return. A second sync
  rewrote nothing.
- Speed: 1,000 patients take about 1.4 s and their visits about 0.8 s. **The full patients + visits backfill
  is about 4 hours, one night.**
- Resume, one-off ranges and the repeat run all behaved as expected.
- The local test copy was deleted afterwards.

**Not yet:**
- Blood group from the lab (`getLabBloodGroup`) is still read live; it moves with the lab module in phase 3.
- Pages still read live HIS (phase 2 onwards).

### Phase 2: done 26 Nov 2026

**Built:**
- **Records layer** (`server/src/records/index.js`): `records.visits(patId)` and `records.profile(patId)`.
  Every page that read visits or the profile now goes through it: Visits, My details, Home dashboard,
  timeline, "new since last visit", AI insights, and the stay-report warm-up.
  - The source per module is set in `.env`: `DATA_SOURCE` (all modules), or `DATA_SOURCE_VISITS` /
    `DATA_SOURCE_PATIENTS`, each `live`, `store` or `store+live`.
  - In `store+live`, HIS answers when the patient isn't copied yet, when MongoDB is down, or when the copy
    can't be read.
- **Coverage** (`server/src/store/coverage.js`): which patients each module has been copied for, as merged
  `iPat_id` ranges in `syncState` (`coverage:<module>`). Every sync adds its range. This is how a patient
  with no visits ("copied, none") is told apart from one not copied yet.
- **Comparison tool** (`npm run compare -- --sample 300` or `--uhids a,b`): compares live HIS with the copy
  per patient and module. It prints counts, record ids and field names only, never values. Records missing
  from the copy that are dated within the last day count as "newer than the copy" (phase 4 picks them up),
  not as mismatches.
- **Tests:** `server/test/records.test.js` covers source choice, ranges and the diff, bringing the total
  to 100 tests.

**Checked on live HIS** (dev copy of 30,007 patient ids: the latest 20,000 plus 10 random older blocks of
1,000 plus the test UHIDs):
- `compare --sample 300`: **visits 300/300 identical** (395 records), **profile 300/300 identical**.
- `compare` on the 8 test UHIDs with long histories: visits 8/8 (76 records), profile 8/8.
- The dev server runs with `DATA_SOURCE_VISITS=store+live`:
  - **Proof the page reads the copy:** with one visit hidden in the copy only, the Visits API returned 5
    where HIS has 6. After a re-sync it returned 6.
  - A patient who isn't copied got their visits from HIS.
  - Profile, dashboard, timeline and "new since last visit" respond normally.

**Known limits (until phase 4):** the copy only changes when the sync runs, so a visit made after the copy
won't show in `store+live` until that patient is synced again. Keep production on `live` until the
incremental sync is in place.

### Phase 3: done 26 Nov 2026

**Census entries left out** (user decision): `Mast_Patient.iPat_Type_id = 62`, the "Zpatient" dummy
registrations (by patient type only; 493,903 since Mar 2024).
- `patScope` excludes them from every query, so neither the pages nor the copy read them.
- They cannot sign in.
- See `docs/data-mapping.md`.

**Every HIS module can now be copied.** Each query function runs for one patient (pages) or a patient
range (copy) with the same SQL and grouping code, in `server/src/his/queries/*`, as
`<x>ByPatient(scope)`. The sync worker's module list is in `server/src/sync/modules.js`:

| Module | Collections |
|---|---|
| `patients` | `patients` |
| `visits` | `visits` |
| `lab` | `labTests`, `labResults` (with trend points), `bloodGroups` |
| `scans` | `scanOrders` (HIS order and status only; the reports stay live from PACS) |
| `medicines` | `prescriptions`, `freeMedicines` |
| `pharmacyBills` | `pharmacyBills` |
| `bills` | `bills`, `billLines`, `receipts` |
| `insurance` | `insurance` |
| `surgeries` | `surgeries` |
| `physio` | `physio` |
| `stays` | `stayDetails` |
| `discharge` | `dischargeSummaries` (list, plus the summary HTML cleaned by `store/sanitize.js`) |
| `photos` | `photos` |

**Main design points:**
- **Lab results:** one test's result sheet is now built by `assembleLabResult`, shared by the page and by a
  batch loader (`labResultsForTests`, 200 tests per query) instead of 2–4 queries per test.
- **Order:** every copied record keeps its position in the page list (`seq`), and pages read in that order.
- **Fixed order where HIS had none:** lab components, cultures, and stay transfusions and schemes now have an
  explicit order.
- **Backfill speed:** the pause between batches is 0.1 s, and the batch size adapts (doubles when a batch
  takes under 1.5 s, up to 20,000 ids; halves over 10 s or after a failed try).
- **Shorter fingerprint:** 22 characters.

**Checked:**
- **The pages are unchanged by the refactor.** Fingerprints of every page's output for 45 patients were taken
  before the change: 965 of 965 were identical afterwards. After the census rule, the only changes were the
  5 census patients in that set, whose pages are now empty.
- **`npm run compare`, all 18 checks:** 300 random patients matched (every check MATCH). The 10 test patients
  with long histories matched too: 698 lab tests, 259 result sheets, 428 prescriptions, 426 pharmacy bills,
  37 surgeries, 119 physio sessions, 84 bills with their lines, 184 receipts, 15 stays and 12 discharge
  summaries, all identical and in the same order.
- **Real MongoDB size of the test copy:** 109,912 records took 58 MB on disk (compressed, with indexes).
  Discharge summaries average 8.4 KB once cleaned, against 42 KB of raw HIS HTML.
  - Projected full copy without census: **about 6 GB on disk** (5.5–6.5 GB), growing about 1.5–2 GB a year.
  - This is more than the earlier page-data estimate (4.3 GB) because about 15 million small records each
    carry an envelope and index entries.
- **Measured speed:**
  - Latest 20,000 patient ids (densest range), all modules: 284 s.
  - 100,000 old patient ids: 185 s (adaptive batches; lab batches grew to 20,000 ids at about 0.5 s each).
  - **Projected full backfill: about 6 hours, one night.**
- 105 server tests pass, including new ones for the lab assembly, the HTML cleaning, record order and
  batch sizing.

**Not yet:**
- Pages other than Visits still read live HIS. Switching them is phase 5.
- The copy only changes when the sync runs; the 10-minute incremental sync is phase 4.
- The current admission (ward, bed, running bill) stays live only. It changes by the hour, and nobody is
  admitted once HIS is closed.

### Phase 4: done 26 Nov 2026

**How the copy stays current** (`server/src/sync/changes.js`, `worker.js`, `queue.js`; run with
`npm run sync -- worker`):
- **New rows, every 10 min.** 25 HIS tables are watched by their identity key: "id above the last one
  seen" is an index seek, whatever the table's size. The tables cover registrations, OP visits, stays,
  lab and scan orders and **their lines** (tests are added to existing orders), cancellations,
  prescriptions, OP and IP bills, receipts, deposits, refunds, scheme entries, pharmacy issues, receipts
  and returns, OT bookings and jobs, physio orders and cancellations, photos and discharge summaries.
  Their patients are queued with the modules involved. Census entries and inactive registrations are
  dropped.
- **Open items, every 10 min.** Whatever is still in progress in the copy is looked up in HIS by id:
  - lab tests not final (status fields, components approved and signed, cancellation);
  - scans not reported;
  - stays not discharged (each inpatient's stay details are re-copied every scan, since diet and blood
    entries add no watched row);
  - discharge summaries unsigned or under two weeks old (signature and discharge date);
  - physio sessions in progress;
  - planned surgeries.
- **Settle.** Patients found by one scan are re-copied once more on the next, because a bill's lines or
  a stay's details can arrive after the first row.
- **Recent registrations.** The profiles of the newest 3,000 patient ids are re-copied every scan in
  one range query, because new registrations are often corrected in the first hours.
- **Sign-in.** When pages read the copy and the patient's copy is over 10 minutes old, they go to the
  front of the queue. Sign-in itself is never delayed.
- **Queue.** One entry per patient with merged modules: sign-in first, then open-item changes, then new
  rows. Two patients are copied at a time, and a failure goes to the back of the queue.
- **Weekly full refresh.** Every module for every patient, in the IST night window
  (`SYNC_REFRESH_DAY/START/END`, default Sunday 22:00–06:00). It resumes the next night until done and
  catches edits that add no row (a cancelled bill, a corrected profile). The first week after start
  counts as done, because the backfill has just run.
- **Start the worker before the backfill.** Its first scan records the starting ids, so nothing added
  during the backfill is missed. On this dev PC the copy was made before the worker existed, and the
  patients admitted in between were exactly the mismatches found.

**Measured on live HIS (daytime):**
- **One 10-minute cycle is about 30 seconds of work.**
  - Scan: 6–7 s.
  - About 100 light re-copies (inpatients' stay details, single modules): about 3 s.
  - 30–50 full re-copies of patients with new activity: 10–20 s.
- A typical scan finds about 10–25 OP visits, 2–10 lab orders, 10–20 bills and receipts, and a few
  pharmacy issues, scheme entries and photos (these log counts still included Zpatients; only the
  queue left them out. Fixed 30 Nov 2026).
- `npm run compare -- --recent N` (the worker's latest copies):
  - Two real gaps were found and fixed: tests added to existing orders, and summaries' corrected
    discharge dates.
  - After the fixes, `--queue` repaired the patients affected by the dev gap above. The 40 most recent
    copies then matched on 16 of 18 checks. The rest were records changed in HIS while the comparison
    ran (lab tests being approved), which the next scan picks up.
- **A change in HIS reaches the copy within about 10–12 minutes**, and at once for a patient signing in.
- 112 server tests pass, including new ones for the IST night window, refresh cycles, queue merging and
  the new-row queries.

**To run on the VPS:**
- Run `npm run sync -- worker` always, as its own process (systemd, pm2 or a container with restart
  always).
- Start it, then run `npm run sync -- backfill all` once at night.
- Check with `npm run sync -- status`.
- Run `npm run compare -- --sample 300 --queue` now and then.

**Next: phase 5.** Pages read the copy (`DATA_SOURCE=store+live`), sign-in from the copy, a "Records
updated" note, and the discharge summary shown from the copy.

### Phase 5: done 26 Nov 2026

**Every page can read the copy.**
- `server/src/records/index.js` has one function per page: profile, photo, visits, own-stay check, lab
  list, result sheet, trend, blood group, scan orders, prescriptions, free medicines, pharmacy bills,
  bills, bill lines, receipts, insurance, surgeries, physio, stay details and discharge summaries.
- All routes, Home, the timeline, "new since last visit", AI Insights and the stay-report warm-up go
  through it.
- `.env`: `DATA_SOURCE` sets every module; `DATA_SOURCE_<MODULE>` overrides one (e.g.
  `DATA_SOURCE_PHARMACY_BILLS`). Each is `live`, `store` or `store+live`.
- **Stays live on purpose:** the scan report list and files (PACS) and the current admission card. With
  every module on `store` (HIS closed), the admission card is empty.

**Sign-in from the copy** (`DATA_SOURCE_PATIENTS`):
- In `store+live`, a UHID found in the copy signs in from it. A patient registered since the last scan
  is looked up in HIS.
- Census entries are never in the copy.

**"Records updated ..." note** (`GET /me/records-status`, `client/src/components/RecordsNote.jsx`):
- Above every page when it shows the copy: "Records updated <time of the worker's last scan, IST>".
- "Updating your records…" while the patient is in the worker's queue (just after sign-in).
- Nothing is shown when records are read live.

**Stay documents from the copy**, when the discharge module reads the copy:
- **Discharge summary:** the copy's cleaned HTML (`GET /me/stays/:ipId/summary`, viewer-only), shown in
  a sandboxed frame with no permissions and a block-all content policy, with the watermark. Viewer:
  `client/src/components/StayDocViewer.jsx`.
- **Lab investigation chart:** the stay's final tests with results (`GET /me/stays/:ipId/lab-chart`).
- The report service is no longer needed in this mode.
- **Finding:** HIS almost never sets the discharge summary's "signed" flag (`bSign = 1` on 7 of the latest
  5,000). So, like the report service, a summary is shown when it has content. The copy shows more
  summaries than the report service: on the test patients, 12 against 7.

**Checked on live HIS:**
- **End to end, every endpoint:** a server reading the copy (`DATA_SOURCE=store+live`) against one forced
  to live HIS, for the 10 test patients. **308 of 308 responses were identical**: every list, 59 result
  sheets, 41 bills' lines, 14 stays' details and lab charts, and 10 trends.
- **Proof the pages read the copy:** with one lab test and one bill hidden in the copy only, the copy
  server showed 84 tests and 10 bills, against HIS's 85 and 11.
- **`npm run compare`, two new checks:**
  - `labTrend`: 227 of 227 trends identical, after one fix (the trend's `paramId` is text, as HIS returns
    it).
  - `signIn`: 110 of 110 identical.
- **Discharge summaries from the copy:** all 12 open, as clean HTML (no scripts, links, images or styles),
  averaging 7.2 KB. They are refused (403) outside the portal viewer.
- **Screenshots** (desktop and phone): summary viewer, lab chart, and the note on Home and Visits.
- 112 server tests pass; the client builds (the new viewer is a 6 KB chunk loaded only when opened).

**Not yet / follow-ups:**
- **AI Insights:** five extra HIS queries are not in the copy yet (vitals, diagnosis codes, medicine
  generics, billed packages, recent lab values). With HIS closed, Insights would show "some records
  unavailable".
- **Decision for medical records (section 9 #4):** the signed flag can't be used, as above. Show
  summaries as the report service does (current), or not at all until HIS records signing?
- **Sign-in is rate limited (20 per 10 minutes per address), as before.** Bulk test runs from one PC hit it.

### Phase 6 (alerts and VPS runbook): done 26 Nov 2026. Backups are planned later.

**Alerts:**
- **Heartbeat:** the worker records one every 5 s (`worker:heartbeat` in `syncState`), with its last good
  scan and how many scans in a row have failed.
- **Monitor:** the portal API checks it every minute (`server/src/sync/monitor.js`, on when pages read the
  copy). It posts to `SYNC_ALERT_WEBHOOK_URL` when a problem starts, every 6 hours while it lasts, and when
  it clears.
- **Problem codes:** `WORKER_STOPPED`, `WORKER_NEVER_STARTED`, `SCAN_STALE`, `SCAN_FAILING`, `QUEUE_BACKLOG`
  and `DATABASE_DOWN`.
- **Uptime monitor:** `GET /api/health/sync` answers 200, or 503 with the codes, optionally behind
  `SYNC_HEALTH_TOKEN`.
- **By hand:** `npm run sync -- health [--test-alert]`.
- Alerts carry codes, times and counts only.
- **Tested on this PC** with a local webhook receiver: a test alert; "PROBLEM WORKER_NEVER_STARTED" 30 s
  after the API started; "RESOLVED" a minute after the worker started; `/api/health/sync` 503 then 200; and
  stopping the worker (below).

**Runbook:** `docs/vps-runbook.md`, with systemd units in `deploy/` (`aph-portal-api.service`,
`aph-portal-sync.service`). It covers:
- server and MongoDB setup (localhost only, authentication on);
- settings;
- starting the worker first, then the one-night backfill;
- checking with `compare`, then switching to `store+live`;
- alerts and the uptime monitor;
- day-to-day commands;
- what to do if HIS is closed.

**Tests:** 114 server tests pass, including the health rules and the alert start, remind and clear logic.

### Decisions: 30 Nov 2026

- **Zpatients are decided by patient type only** (`Mast_Patient.iPat_Type_id = 62`). Bills, visits and price lists
  are not part of the rule. `KMCH_Billing.Mast_ConcessionSource` names type 62 ZPATIENT. The 547 such patients with
  a 2026 visit marked as another type stay ignored; other patients' visits marked type 62 stay shown.
- **A discharge summary is final, and shown, once the patient is discharged** (`Mast_IP_Admission.dDisCharge_Dt`),
  signed or not. Before discharge it is a draft and is not shown. This replaces the phase 5 rule, and the signed-only
  rule tried the same day (HIS signed 19 of 14,059 summaries since Jan 2026).
  - It applies to the copy and to the report service PDF (`summaryIsFinal` in `queries/discharge.js`).
  - A draft's text is not copied.
  - Every save of a summary adds a row to `Mast_Dis_summary_log`; the worker watches it, so an edit after discharge
    reaches the copy at the next scan.

### AI Health Insights from the copy: 30 Nov 2026

- **Module `insights`** (collection `insightRecords`, one record per patient who has any): vitals and medicine
  generics of the last 24 months, diagnosis codes, billed packages. The lab's critical limits and range text are
  kept with each copied result's trend points. Setting: `DATA_SOURCE_INSIGHTS`.
- **Kept current:** vitals, stay and visit diagnoses and billed packages are watched as new rows; prescriptions and
  OP bills also queue this module. Edits without a new row wait for the weekly refresh.
- **Admission unknown** (HIS closed or down): a patient with an open stay from the last 90 days counts as admitted,
  so a checkup is not suggested to someone in a hospital bed.
- **Fixed order:** lab values use the newest result row first, so a test shows its newest normal range. 271 of 272
  live fingerprints (34 patients) were unchanged; one AI view differs in two range texts.
- **Checked with HIS unreachable** (dead HIS address, `DATA_SOURCE=store`) against live HIS, 34 patients: all signed
  in, and Insights and 17 other pages were identical. Not compared: "new since last visit" (it depends on the previous
  sign-in). The current admission card is empty by design.
- **Size:** 758 of about 13,800 recent patients have a record, about 5 KB each.
- **Existing copies need `backfill insights` and `backfill lab --restart` once.** Do not run a backfill beside the worker in working
  hours: each process has its own limit of 4 HIS queries, and one test run timed out HIS.
