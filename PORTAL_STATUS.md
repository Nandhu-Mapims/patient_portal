# APH Patient Portal — Status

Last updated: 23 Nov 2026

✅ Done  🟡 Partly done or waiting for sign-off  ⬜ Not started

The portal is read-only over the live HIS: it only fetches and displays, and never registers, edits or deletes anything.
Reports can be viewed but not downloaded, printed or shared. Data rules for every screen are in [docs/data-mapping.md](docs/data-mapping.md).

## Summary

| Area | Status |
| --- | --- |
| Patient screens (records, reports, bills, stays) | ✅ Built and tested on real patients |
| AI Health Insights (key feature) | 🟡 Working end to end with Gemini (tab built); Sarvam key added, Tamil translation tested; Tamil review pending |
| Login | 🟡 Development login only (UHID, no OTP) |
| Security of report service and PACS | ⬜ See hospital IT |
| Hosting (server, domain, HTTPS) | ⬜ Running only on a local PC |
| Department sign-offs | 🟡 None received yet |
| Release 2 / 3 features (booking, payments, family access…) | ⬜ Not started |

---

## 1. Login and security

| | Item | Notes |
| --- | --- | --- |
| 🟡 | Patient login | UHID-only login for development. **Must be replaced before go-live.** |
| ⬜ | SMS OTP login | Needs the SMS gateway details |
| ⬜ | Account recovery and linking (verified UHID linking) | Planned with OTP login |
| ✅ | Session security | Signed session cookie, sign-out, last sign-in recorded for "New" markers |
| ✅ | Patient can only see their own records | Every query filters by the signed-in patient; ownership checked for stays, bills and reports |
| ✅ | Read-only guard on HIS queries | Every query is checked to be a `SELECT` before it is sent |
| ✅ | Audit log of what each patient viewed | Stored in MongoDB |
| ✅ | Reports view-only | No download, print or share; reports open only inside the portal's viewer |
| 🟡 | Screenshot / screen-recording deterrents | Page hides on PrintScreen and when the window loses focus, Ctrl+P/S blocked, watermark on lab and stay PDFs. **A website cannot fully block screenshots or phone cameras.** Switched **off** in this development copy (`VITE_PRIVACY_GUARD=off` in `client/.env`); remove that line before the go-live build |
| ⬜ | Firewall and HTTPS for the report service and PACS | Needed before go-live |

## 2. Home and profile

| | Item | Notes |
| --- | --- | --- |
| ✅ | Home dashboard | Lab and scan counts, last visit, latest bill, recent reports, help contacts |
| ✅ | "New since last visit" | Summary on Home and "New" badges on lab, scans, visits, bills, medicines, physio |
| ✅ | Current admission card | Shown only while admitted: ward, bed, day of stay, doctor, surgery, diet, approximate bill against deposit |
| ✅ | My details (profile) | View only |
| ⬜ | Profile correction requests | Removed for now; patients are asked to contact the registration desk |
| ✅ | Help, emergency number, hospital contacts | Toll free, emergency, email |
| ⬜ | Next follow-up on Home | Blocked: the HIS has no real follow-up dates. The EMR review date defaults to the next day (ward orders and OP), and the discharge summary review date is almost never filled |
| 🟡 | Tamil language | Headings only (menu, top bar, page titles, tabs, card headings) via the தமிழ் button; records and messages stay in English by decision. Needs a Tamil review |
| ✅ | Text size (A / A+ / A++) | In the top bar on desktop and under More on phones; remembered on the device. The whole layout scales like browser zoom (115% / 130%): menus, spacing and grids reflow to fewer columns (pixel sizes and breakpoints converted to rem / container queries at build time, `client/vite.config.js`). Normal size unchanged. Checked on phone and desktop |
| ✅ | Health timeline (`/timeline`, under My Records) | Visits, hospital stays, lab tests (one entry per order), scans, medicines, surgeries and physiotherapy in one list, newest first, grouped by year; filter by type, search and dates; each entry opens the full record (Reports and Visits open on the right tab). Built from the existing lists, no new HIS queries (about 0.3 s). Checked on desktop and phone, English and Tamil |
| ✅ | My Records page | Each card shows the patient's own counts (e.g. 25 visits · 6 hospital stays · 2 surgeries) and latest date, plus the 5 latest entries from the timeline. One request (the timeline, about 0.3 s); cards still open while counts load. Checked on desktop, phone and A++ |
| ✅ | Patient photo | Shown in the top bar and on My details for patients who have one: `kmch_frontoffice.Mast_Patient_IDProof` rows with `bPatient_Photo = 1` (1,606 patients, almost all ABHA-registered, since Mar 2024; 160×200 JPEG). Stored three ways (bytes, base64 text, data URL), all read; only JPEG/PNG served. Others keep their initials. Own photo only (`/api/v1/me/photo`), never sent to the AI |

## 3. Visits and hospital stays

| | Item | Notes |
| --- | --- | --- |
| ✅ | OP visits and IP admissions | Department, doctor, visit number, dates |
| ✅ | Stay details | Surgery, diet, blood transfusion, insurance/scheme for each stay |
| ✅ | Surgeries and procedures | Date, surgery, surgeon and department, anaesthetist, anaesthesia type, start–end time and time taken, elective or emergency, major / minor / day care; planned surgeries shown as "Planned". Operation notes are not entered in the HIS (empty since 2024) |
| ✅ | Blood transfusions | From blood-bank charges (no blood-bank issue module is in use) |
| ✅ | Diet during stay | 94% of stays are "Normal diet" |

## 4. Reports

| | Item | Notes |
| --- | --- | --- |
| ✅ | Lab tests list | Grouped by order, search and date filters |
| ✅ | Lab result sheet | Values, units, normal ranges, High/Low |
| ✅ | Culture & sensitivity reports | Organism, colony count, antibiotic sensitivity |
| ✅ | Provisional lab reports | Labelled "Provisional report" |
| ✅ | Lab result trends | Chart of past values, e.g. HbA1c, haemoglobin |
| ✅ | Scans (PACS) | Grouped by day; final PDF reports open ("Report ready"); final Word-only reports show "Report viewing unavailable"; not yet reported show "In progress" |
| ✅ | Reports awaiting completion (Home) | Lab tests not yet final and scans in progress from the last 30 days: name, date, status |
| ✅ | Hospital-stay documents | Lab investigation chart, and the discharge summary as final once the patient is discharged (30 Nov 2026) |
| ✅ | Physiotherapy | Sessions, therapist's notes, treatments and conditions explained in plain language |
| ⬜ | Cardiology reports (ECG, Echo, TMT) | |
| ⬜ | Master health checkup results | |
| ⬜ | Doctor's consultation details (vitals, diagnosis, allergies) | |

## 5. Medicines

| | Item | Notes |
| --- | --- | --- |
| ✅ | Prescriptions | Medicine, dose pattern, days, doctor |
| ✅ | Free medicines from the OP pharmacy | With MRP value |

## 6. Bills and payments

| | Item | Notes |
| --- | --- | --- |
| ✅ | OP and IP bills with items | |
| ✅ | How each bill was settled | Paid, from deposit, insurance/scheme |
| ✅ | Payments linked to bills | Each payment shows the bill or stay it was for; deposits show where they were adjusted, balance and refunds |
| ✅ | Pharmacy bills | Paid counter bills and medicines during stays |
| ✅ | Wrong-patient receipts fixed | Payments could show another patient's IP receipts; fixed and covered by a test |
| ✅ | Insurance page | Own menu item (side menu; under More on phones): each insurer/scheme with latest reference no., and every visit and stay it covered with amount billed to the scheme or approved, and whether the scheme has paid the hospital (from its EFT receipt, allowing for 10% TDS). Claim forms, pre-auth and approval letters are not recorded in the HIS |
| ✅ | Scheme payments not shown as the patient's | Bills showed the scheme's EFT payment as "Paid" (e.g. ₹8,800 on a CMCHIS visit the patient paid nothing for) and listed it under Payments; fixed |
| ⬜ | Online payments | Release 2 |

## 7. Links to other hospital services

| | Item | Notes |
| --- | --- | --- |
| ✅ | Appointment booking | Opens https://adhiparasakthihospitals.com/#book-appointment |
| ✅ | Master health checkup | Page in the portal, opens the AI health assessment |
| ✅ | Feedback | Bot, voice and form options |
| ✅ | Hospital footer | On the feedback page: name, Help desk · Email · Directions · Privacy, copyright |
| 🟡 | Privacy page | In the portal (`/privacy`, also under More); states only what the portal does. **Wording needs hospital approval** |
| 🟡 | AI Health Insights (key feature) | See section 7a below |

## 7a. AI Health Insights (key feature)

Analyses the patient's past records with AI, explains them in plain language (English and Tamil) and suggests a Master Health Checkup package. The AI never receives the patient's name, UHID, phone, ABHA or visit numbers. No doctor sign-off (decision: it is only a suggestion).

| | Item | Notes |
| --- | --- | --- |
| ✅ | De-identified health summary (phase 1) | Age, sex, lab results and vitals (last 24 months), home medicines (generic names), departments, stays with surgeries and coded diagnoses, scans, past checkups. Months only, no exact dates |
| ✅ | Privacy check | Nothing is sent if any identifier is found; checked again on the AI's answer |
| ✅ | Checkup suggestion by fixed rules (phase 2) | One of the 6 MHC packages + up to 2 add-ons, each reason pointing at a record. Not suggested within 12 months of a checkup, under 18, while admitted, in pregnancy, or under regular dialysis/cancer care. Tried on 20 real patients |
| ✅ | Urgent notices | Results in the last 30 days beyond the lab's own critical limits |
| ✅ | AI explanation (phase 3) | Summary, things to watch, good news, why the checkup suits them, questions for the doctor. No diagnosis or medicine changes. Provider and model are settings (`AI_PROVIDER`, `AI_MODEL`) |
| ✅ | Answer checks | Every cited record must exist; sentences with numbers not in the records are removed; length limits |
| ✅ | Patient consent | Required before any AI call; withdrawing deletes saved explanations |
| ✅ | Saved explanation | Reused until the records change; 1 fresh analysis per patient per day; latest 3 kept |
| ✅ | Gemini key added and live test done (23 Nov) | 3 real patients (diabetic, single cardiology visit, regular kidney care): values copied correctly, every cited record real, nothing removed by the checks, no identifiers. 15–27 s per analysis, about 3,000–11,000 tokens; repeat request served from the saved copy in under 0.1 s |
| ✅ | Model choice | Default `gemini-3.6-flash` (`gemini-3.8-flash` and `3.7-flash` were overloaded at Google during the test). If the model is busy or does not answer in 60 s, one more try on the backup model `gemini-3.5-flash` (`AI_FALLBACK_MODEL`) |
| ✅ | Units display | "10*3/µl" now reads "×10³/µL" (for patients and the AI) |
| ✅ | Daily limit cannot be reset | Count kept on the consent record, so withdrawing and agreeing again does not allow another analysis the same day |
| ✅ | Tamil explanation | Sarvam key added (23 Nov). Full run with a test patient: explanation in 14 s, every part translated, values and test names unchanged; month and year kept together with the Tamil month name. Needs the Tamil review |
| ⬜ | Cost per analysis | Token use measured; confirm the `gemini-3.6-flash` rate on Google's pricing page |
| ✅ | "AI Health Insights" tab (phase 4) | Side menu and phone bottom bar (Appointments moved under More on phones; Book stays in the top bar), Home card. Page: urgent results with call buttons, consent screen, "Analysing…" wait screen, the explanation with the records each point is based on, "new results" update button, stop-and-delete link, suggested package card (reasons, add-ons, what's included, fasting, booking link), and "What the AI sees". English and Tamil (page text drafted in Tamil, **needs review**). Checked in the browser on desktop and phone, including the full click-through (about 20 s) |
| 🟡 | Privacy page wording | AI Health Insights paragraph added. **Needs hospital approval** with the rest of the page |
| ⬜ | Trial review (phase 5) | With a Tamil reviewer; reviewer not yet named |
| ⬜ | Open question | Should one cardiology visit be enough to suggest the Cardio package? |

## 8. Speed and reliability

| | Item | Notes |
| --- | --- | --- |
| ✅ | Fast lab lists for long histories | Query rewritten after timeouts |
| ✅ | Stay documents prepared at sign-in | Report service is slow (20–30 s) the first time |
| ✅ | Old browser tabs after an update | Portal reloads itself instead of failing |
| ✅ | Full report audit | 106 real patients: all stay documents, scans and lab results opened |
| ✅ | Automated tests | 115 server tests |
| 🟡 | Portal's own copy of HIS records (`docs/data-store-plan.md`) | So records stay viewable if HIS is closed; scans stay live from PACS. **Phase 1 done (26 Nov):** sync worker (`npm run sync`), MongoDB collections `patients` and `visits`, resumable night backfill, change detection (unchanged records not rewritten, records HIS stops returning marked removed). Checked on live HIS: copy matches the live pages exactly for 5 test patients; 1,000 patients copy in about 1.4 s (+0.8 s visits), so a full patients + visits backfill is about 4 hours. **Phase 2 done (26 Nov):** pages read visits and profile through a records layer, switchable per module in `.env` (`live` / `store` / `store+live`); comparison tool `npm run compare`: 300 random patients identical for visits and profile. Dev server runs Visits from the copy (`store+live`); production stays `live` until phase 4 (incremental sync). Next: phase 3 (copy the other HIS modules). Needs approval before copying all patients (plan section 9) **Phase 3 done (26 Nov):** every HIS module copies (lab with results, medicines, pharmacy, bills with lines and receipts, insurance, surgeries, physio, stay details, discharge summaries with cleaned HTML, photos, blood group); census "Zpatients" (type 62, 494k dummy registrations) excluded everywhere incl. sign-in; pages unchanged (965/965 output fingerprints identical); `npm run compare`: all 18 checks MATCH for 300 random and 10 test patients. Full copy about 6 GB, about 6 hours (one night). **Phase 4 done (26 Nov):** sync worker (`npm run sync -- worker`) keeps the copy current: every 10 min it finds new rows in 25 HIS tables by id and re-checks open items (unfinished lab and scans, inpatients, unsigned summaries, physio, planned surgeries), re-copies those patients (sign-in first), and a weekly full refresh runs at night; a cycle is about 30 s of work and changes reach the copy within about 10–12 min. **Phase 5 done (26 Nov):** every page reads through the records layer (`DATA_SOURCE=store+live` on the dev server); sign-in from the copy; "Records updated <time>" note; discharge summary (sandboxed, view-only) and lab chart from the copy, so the report service is not needed; end-to-end 308/308 endpoint responses identical copy vs live for 10 test patients. **Phase 6 (26 Nov):** alerts to an IT webhook when the sync worker stops or falls behind, `/api/health/sync` for an uptime monitor, VPS runbook `docs/vps-runbook.md` with systemd units in `deploy/`; backups planned later. Follow-up: AI Insights' extra HIS queries (vitals, diagnoses, medicine generics, packages, recent lab values) are not in the copy yet. |

## 9. Go-live

| | Item | Notes |
| --- | --- | --- |
| ⬜ | Hosting on a server with domain and HTTPS | |
| ⬜ | Code saved in git | Nothing committed yet |
| ⬜ | Backups, monitoring, rollback plan | |
| ⬜ | Pilot with a small group of patients | |
| ⬜ | Staff admin screens | Support requests, correction requests and data issues |
| ⬜ | Notifications (report ready, follow-up) | The hospital already sends a daily billing WhatsApp to inpatients |

## 10. Sign-offs needed

| | Department | What to approve |
| --- | --- | --- |
| ⬜ | Lab | "Report ready" / "Provisional report" rules, High/Low flags |
| ⬜ | Radiology | Only PDF reports are final (hospital rule, confirmed 23 Nov). About three quarters of final X-ray reports exist only as Word files in PACS and show "Report viewing unavailable" until radiology saves a PDF |
| ⬜ | Physiotherapy | Showing therapists' notes; wording of the plain-language explanations |
| ⬜ | Finance | Running bill and deposit, settlement split, pharmacy concessions, insurance approved amounts, part-paid bills with no reason recorded |
| ⬜ | Hospital policy | Sensitive results (e.g. HIV) are shown like any other test today |
| ⬜ | Product owner | Which records patients see at launch |

## 11. Needed from other teams

| | Item | Owner |
| --- | --- | --- |
| ⬜ | SMS gateway details for OTP | IT |
| ✅ | Sarvam API key (Tamil for AI Health Insights) | IT |
| ⬜ | Tamil reviewer for portal text and AI explanations | Hospital |
| ⬜ | Firewall rules for the report service and PACS | IT / network |
| ⬜ | Build stay PDFs at discharge, not on first request | Report service team |
| ⬜ | Save every final radiology report as PDF in PACS (most X-rays are Word-only today, so patients cannot view them) | Radiology / PACS team |
| ⬜ | Insurance claim status data | Insurance / TPA desk |
| ⬜ | Same-day entry of OP physiotherapy notes | Physiotherapy |
| ⬜ | Covering index for lab task queries | HIS vendor |

## 12. Later releases (from the development plan)

| | Item | Release |
| --- | --- | --- |
| ⬜ | Doctor directory | R2 |
| ⬜ | Book, cancel and reschedule appointments inside the portal | R2 (today: link to the hospital website) |
| ⬜ | Check-in and queue | R2 |
| ⬜ | Online payments | R2 |
| ⬜ | Family access | R3 |
| ⬜ | Upload personal documents | R3 |
| ⬜ | Insurance document submission | R3 |
| ⬜ | Follow-up and medicine reminders | R3 |
