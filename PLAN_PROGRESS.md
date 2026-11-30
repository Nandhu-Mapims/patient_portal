# APH Patient Portal — Progress Against the Development Plan

Tracks [APH_Patient_Portal_Phase_by_Phase_Development_Plan.md](APH_Patient_Portal_Phase_by_Phase_Development_Plan.md),
module by module and phase by phase. Last updated: 13 Nov 2026.

✅ Done  🟡 Partly done, or built but waiting for sign-off  ⬜ Not started

## At a glance

| Release (plan section 2) | Status |
| --- | --- |
| R0 — Foundation (requirements, schema mapping, UX, environments, integration proof) | 🟡 Schema mapping and integration proof done; environments, CI and governance not done |
| R1 — Records pilot (login, records, reports, receipts, feedback, staff support) | 🟡 Patient record screens done; OTP login, staff support and pilot not done |
| R2 — Patient transactions (appointments, queue, reminders, payments) | ⬜ Only a link to the hospital's booking page |
| R3 — Extended services (family access, uploads, insurance, follow-up) | ⬜ Small parts only (insurance scheme shown, review date shown) |
| R4 — Optional enhancements | ⬜ |

---

## 1. Modules (plan section 3)

| Status | Module | Release | What is built | What is pending |
| --- | --- | --- | --- | --- |
| 🟡 | Authentication and account recovery | R1 | Sign-in with UHID (development only), secure session cookie, sign-out, login rate limit | **SMS OTP login**, account recovery, session list / sign out of all devices |
| ⬜ | Patient identity linking | R1 | — | Verified UHID linking, staff review of mismatches |
| 🟡 | Dashboard | R1 | Recent reports, lab and scan counts, last visit, latest bill, "New since last visit", current admission card, quick actions | Upcoming appointments (no booking data), patient selector (no family access) |
| 🟡 | Profile | R1 | View demographics and contact details; note asking the patient to contact the registration desk for corrections | Correction requests (built, then removed on request) |
| ✅ | Visits and admissions | R1 | OP/IP history; each stay shows surgery, diet, blood transfusion, insurance | — |
| ✅ | Prescriptions and summaries | R1 | EMR prescriptions with dose pattern, days, doctor, review date | Clinical sign-off |
| 🟡 | Laboratory reports | R1 | Released results, culture & sensitivity, provisional status, High/Low flags, result trends | **Downloads intentionally disabled** (hospital decision: view only); amended-report version display; lab sign-off |
| 🟡 | Radiology reports | R1 | Final PDF reports from PACS, grouped by day | Image viewer (plan allows reports first); about 85% of final scans are Word-only and show "Report viewing unavailable"; radiology sign-off |
| ✅ | Discharge records | R1 | Discharge summary and lab investigation chart for each stay | Sign-off |
| ✅ | Bills and receipts | R1 | OP/IP bills with items, how each bill was settled (paid / deposit / insurance), payments linked to bills, deposits with balance and refunds, pharmacy bills | **Finance sign-off** |
| 🟡 | Feedback and service support | R1 | Feedback page opening the hospital's feedback app (bot, voice, form) | Support tickets and tracking inside the portal |
| ⬜ | Doctor directory | R2 | — | Everything |
| 🟡 | Appointments | R2 | "Book appointment" opens https://adhiparasakthihospitals.com/#book-appointment | Booking, cancel and reschedule inside the portal |
| ⬜ | Check-in and queue | R2 | — | Everything |
| ⬜ | Online payments | R2 | — | Everything |
| ⬜ | Notifications | R2 (basic in R1) | — | Report-ready and follow-up messages (the hospital already sends a daily billing WhatsApp to inpatients) |
| ⬜ | Family access | R3 | — | Everything |
| ⬜ | Personal documents (uploads) | R3 | — | Everything |
| 🟡 | Insurance support | R3 | Insurer/scheme and approved amount shown on each stay and bill | Document submission and claim status (**claim status is not recorded in the HIS**) |
| 🟡 | Follow-up and medicine reminders | R3 | Review date shown on prescriptions | Follow-up on Home, reminders |
| 🟡 | Privacy and consent | R1 baseline | View-only reports, watermark, page hidden on screenshot key and when the window loses focus, print blocked, audit log of views | Consent and communication preferences |
| 🟡 | Help and hospital information | R1 | Contacts, emergency number, email, directions (Google Maps), social links, footer on the feedback page | FAQs (only on the health checkup page), staff-managed content |

---

## 2. Phases

### Phase 0 — Discovery, governance and scope ⬜

| Status | Item |
| --- | --- |
| ⬜ | Meetings with departments, patient journey, decision register, named owners (not tracked in this project) |
| 🟡 | Scope decisions taken during development: read-only HIS, view-only reports, no downloads or sharing, PDF-only scans are final |

### Phase 1 — Schema assessment and integration proof ✅ (sign-off pending)

| Status | Item |
| --- | --- |
| ✅ | Schema discovery (`his schema/` folder) |
| ✅ | Field mapping for patient, visits, lab, radiology, prescriptions, bills, pharmacy, OT, physiotherapy, diet, insurance ([docs/data-mapping.md](docs/data-mapping.md)) |
| ✅ | Integration proof on real patients; a full audit of 106 patients opened every report |
| ✅ | Join checks for duplicates and wrong patients (one wrong-patient receipt join found and fixed) |
| ✅ | Query timings measured; slow queries rewritten |
| ⬜ | Field meanings reviewed by data owners |

### Phase 2 — Patient UX and accessibility 🟡

| Status | Item |
| --- | --- |
| ✅ | Mobile-first, light theme in hospital colours, large touch targets |
| ✅ | Separate empty, loading and "temporarily unavailable" states |
| ✅ | Status shown with text, not colour alone; dates with month names |
| ✅ | Navigation as in the plan: Home, Appointments, My Records (Visits, Reports, Medicines), Payments, More. Appointments shows booking (website / phone) and past consultations |
| 🟡 | Tamil headings (menu, page titles, tabs, card headings); content stays English by decision |
| ⬜ | Usability testing with staff and patients |
| ⬜ | Staff administration screens |

### Phase 3 — Engineering foundation and environments 🟡

| Status | Item |
| --- | --- |
| ✅ | Client (React/Vite) and server (Express) structure, MongoDB for the audit log |
| ✅ | Request IDs, safe error messages, health check (`/api/health`), security headers (Helmet), no-store caching for patient data |
| ✅ | 48 automated server tests |
| ⬜ | Code committed to git |
| ⬜ | Staging and production environments, CI pipeline, feature flags |
| ⬜ | HTTPS, backups and restore test |
| ⬜ | TypeScript (plan suggestion) |

### Phase 4 — Authentication, linking and authorization 🟡

| Status | Item |
| --- | --- |
| ✅ | Every record request is limited to the signed-in patient; ownership checked for stays, bills, lab results and scans |
| ✅ | Changing an ID in the URL does not reveal another patient's data (tested) |
| ✅ | Login rate limit |
| ⬜ | SMS OTP with attempt limits and hashed storage |
| ⬜ | UHID linking workflow and staff review |
| ⬜ | Session revocation, sign out of all devices |
| ⬜ | Staff accounts and roles |

### Phase 5 — Read integration and data quality ✅ (monitoring pending)

| Status | Item |
| --- | --- |
| ✅ | Read-only guard on every HIS query, bounded concurrency, query timeouts, slow-query logging |
| ✅ | Short per-patient caching (1–10 minutes) |
| ✅ | Release rules applied on the server (lab release, PDF-only scans, completed physio notes) |
| ⬜ | Data freshness shown to patients; monitoring dashboard for staff |

### Phase 6 — Dashboard, profile, visits, hospital information 🟡

| Status | Item |
| --- | --- |
| ✅ | Dashboard, visits, admissions, current admission, hospital contacts |
| ⬜ | Profile correction requests (built, then removed on request; patients contact the registration desk) |

### Phase 7 — Clinical records and report delivery 🟡

| Status | Item |
| --- | --- |
| ✅ | Lab: numeric, text and microbiology results; trends only for the same test component |
| ✅ | Radiology: final reports only; no public PACS links |
| ✅ | Prescriptions from the EMR, not inferred from pharmacy sales |
| ✅ | Reports streamed through the portal after an ownership check, opened only in the portal viewer, every view audited |
| 🟡 | Amended lab results: the current value is shown; version history is not |
| ⬜ | Clinical owners compare records and sign off |

### Phase 8 — Bills, receipts, feedback and staff operations 🟡

| Status | Item |
| --- | --- |
| ✅ | Bills, items, payments, deposits, refunds, outstanding amounts, pharmacy bills |
| ⬜ | Finance review of totals and receipts |
| ⬜ | Support tickets |
| ⬜ | Staff administration: correction queue, integration status, content |

### Phase 9 — Verification, pilot and launch ⬜

| Status | Item |
| --- | --- |
| ✅ | Report audit on 106 real patients; desktop and mobile checks of every screen |
| ⬜ | Security review, Tamil review, performance test at peak load |
| ⬜ | Pilot with staff, then a small group of OP patients |
| ⬜ | Launch gate: sign-offs, named support owner, rollback plan |

### Phases 10–13 (R2/R3) ⬜

| Status | Phase |
| --- | --- |
| ⬜ | Phase 10 — Doctor directory, appointments, queue (only the booking link exists) |
| ⬜ | Phase 11 — Online payments |
| ⬜ | Phase 12 — Family access, uploads, insurance, follow-up (only insurance scheme and review date shown) |
| ⬜ | Phase 13 — Notifications |

### Phase 14 — Optional AI and advanced integrations ⬜

| Status | Item |
| --- | --- |
| 🟡 | Plain-language explanations of physiotherapy terms (fixed word list, not AI; needs physiotherapy sign-off) |
| ✅ | Link to the hospital's AI health assessment (external, run by the hospital) |
| ⬜ | Everything else |

---

## 3. Added beyond the plan

These were requested during development and are not in the plan's module list.

| Status | Item |
| --- | --- |
| ✅ | Free medicines from the OP pharmacy |
| ✅ | Physiotherapy sessions and therapist's notes |
| ✅ | Surgeries and procedures |
| ✅ | Current admission card with approximate bill against deposit |
| ✅ | Diet and blood transfusions for each stay |
| ✅ | Pharmacy bills |
| ✅ | Lab result trends and "New since last visit" markers |
| ✅ | Master health checkup page |

## 4. Where the build differs from the plan

| Plan says | Built | Why |
| --- | --- | --- |
| Downloadable lab reports | View only, no download, print or share | Hospital decision |
| Appointments menu with upcoming bookings | Appointments menu with booking links and past consultations only | The HIS does not store bookings |
| Tamil and English | Tamil headings, English content | Decided: only headings in Tamil |
| Appointment booking in the portal | Link to the hospital website's booking section | No booking interface yet |
| Insurance status tracking | Scheme name and approved amount only | Claim status is not in the HIS |

## 5. Definition of done (plan section 28)

| Status | Check |
| --- | --- |
| ✅ | Fields and source meaning documented ([docs/data-mapping.md](docs/data-mapping.md)) |
| ✅ | Patient permissions enforced on the server |
| ✅ | Empty, loading and unavailable states work |
| 🟡 | Mobile layouts reviewed; Tamil headings done, Tamil review pending |
| ✅ | Authorization and business-rule tests pass |
| 🟡 | Audit events stored; operational monitoring not set up |
| ✅ | HIS workload measured and limited |
| ⬜ | Support owner and runbooks assigned |
| ⬜ | Each feature can be switched off by configuration |
| ⬜ | Clinical and finance acceptance recorded |
