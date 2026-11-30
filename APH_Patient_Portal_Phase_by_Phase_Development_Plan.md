# APH Patient Portal — Detailed Phase-by-Phase Development Plan

**Organization:** Adhiparasakthi Hospitals (APH)  
**Application:** Patient-facing portal with staff administration  
**Stack:** React, Node.js, Express, MongoDB; restricted SQL Server integration for AOSTA  
**Version:** 1.0 — 10 November 2026  
**Status:** Proposed implementation baseline; AOSTA schema and interfaces have not yet been reviewed.

## 1. Purpose and project boundaries

Build a mobile-friendly portal through which patients can securely view their hospital records, manage visits, obtain released reports and receipts, and communicate service requests. Connect existing AOSTA HIS information and, when available, doctor-approved records from APH Smart EMR.

The hospital currently has AOSTA database access and schema access. This establishes an opportunity for data mapping, but does not establish which tables are authoritative, which records are released, whether credentials are restricted, or which write interfaces are supported. Every AOSTA table name in implementation must come from the actual schema review. No physical AOSTA table names are assumed in this plan.

### 1.1 Design principles

1. AOSTA remains authoritative for existing HIS registration, encounters and financial transactions.
2. APH Smart EMR remains authoritative for clinical documents created and finalized there.
3. The portal owns accounts, permissions, preferences, requests and its operational workflows.
4. Every request for a patient's data must check the logged-in account's authorization for that patient.
5. Clinical records appear only when the relevant release rules have been established and implemented.
6. Writes into HIS require a reviewed, supported interface and tested business rules.
7. SQL access stays behind the backend. Browsers never receive database credentials or arbitrary query access.
8. Hospital operations take priority. Production workload, connections and failures must be bounded and monitored.
9. Tamil and English, clear navigation, large controls and accessible layouts are baseline requirements.

### 1.2 Explicit exclusions from the first release

- Creating a replacement HIS or rebuilding the doctor EMR within the portal.
- Direct changes to production patient, billing, laboratory or prescription tables.
- Autonomous AI diagnosis, medication changes, or automated clinical decisions.
- Automatic family-record access based only on a shared phone number or surname.
- Live emergency monitoring or guaranteed response to clinical emergencies.
- Teleconsultation, pharmacy delivery and ABDM integration until separately scoped.

## 2. Proposed releases and planning assumptions

The schedule below is a planning estimate, not a delivery commitment. It assumes two full-stack developers, a part-time QA engineer, part-time UI/UX and DevOps support, a hospital product owner, and timely AOSTA, laboratory, radiology, finance and medical-records participation. A single developer or unresolved vendor access can materially extend it.

| Release | Proposed content | Indicative elapsed project window |
| --- | --- | --- |
| R0 — Foundation | Requirements, schema mapping, UX, environments and integration proof | Weeks 1–5 |
| R1 — Records pilot | Secure login/linking, dashboard, profile, visits, released clinical records, reports, receipts, feedback and staff support | Weeks 6–14 |
| R2 — Patient transactions | Appointments, check-in/queue, reminders and supported online payments | Weeks 15–21 |
| R3 — Extended services | Family access, document uploads, insurance support and enhanced follow-up | Weeks 22–26 |
| R4 — Optional enhancements | Additional PACS features, approved AI assistance, analytics and separately approved integrations | After R3; separately estimated |

Parallel implementation is possible after shared foundations are stable. Each release still passes its own verification and pilot gates. If appointment or payment interfaces are unavailable, release the supported read features and keep transaction features disabled.

## 3. Complete module inventory

| Module | Patient capabilities | Source / ownership | Release |
| --- | --- | --- | --- |
| Authentication and account recovery | OTP login, logout, session management, recovery | Portal + OTP provider | R1 |
| Patient identity linking | Link an existing UHID through a verified workflow | AOSTA identity + portal links | R1 |
| Dashboard | Upcoming visits, recent records, tasks and quick actions | Aggregated approved sources | R1 |
| Profile | View demographics; submit correction requests | AOSTA view + portal workflow | R1 |
| Visits and admissions | OP/IP history and encounter details | AOSTA | R1 |
| Prescriptions and summaries | View finalized prescriptions and released summaries | AOSTA and/or APH Smart EMR | R1 when source exists |
| Laboratory reports | Released results, amendments, downloadable reports | AOSTA/LIS/document service | R1 |
| Radiology reports | Released reports and authorized image access | AOSTA/RIS/PACS | R1 reports; viewer conditional |
| Discharge records | Released discharge summaries and instructions | AOSTA/EMR/document service | R1 |
| Bills and receipts | View invoices, payment status and receipts | AOSTA | R1 |
| Feedback and service support | Submit and track requests | Portal or existing APH feedback integration | R1 |
| Doctor directory | Browse doctors, departments and service timings | Approved master data | R2 |
| Appointments | Book, cancel and reschedule | Supported scheduling interface | R2 |
| Check-in and queue | Arrival confirmation and queue progress | HIS/queue integration | R2 conditional |
| Online payments | Pay eligible bills and track reconciliation | Payment provider + HIS interface | R2 conditional |
| Notifications | Report-ready, booking and follow-up messages | Portal + approved providers | R2; basic notices in R1 |
| Family access | Manage authorized dependent/adult access | Portal authorization workflow | R3 |
| Personal documents | Upload and organize outside records | Portal object storage | R3 |
| Insurance support | Submit documents and see verified status | Portal + insurance desk/HIS | R3 |
| Follow-up and medicine reminders | View approved advice and set reminders | Finalized clinical source + portal preferences | R3 |
| Privacy and consent | Manage communications, proxy access and sharing | Portal | R1 baseline; expanded R3 |
| Help and hospital information | Contacts, directions, FAQs and emergency number | Staff-managed content | R1 |

## 4. Architecture and source-of-truth design

### 4.1 Components

| Component | Responsibility |
| --- | --- |
| React patient web app / optional PWA | Responsive patient experience; no offline medical-record caching by default |
| React staff administration | Support, workflow management and operational monitoring |
| Express API | Authentication, authorization, validation and portal business rules |
| AOSTA adapter | Restricted, parameterized queries or vendor API calls; stable internal contracts |
| EMR/LIS/PACS adapters | Normalize approved clinical records and document access |
| MongoDB | Portal accounts, grants, requests, audit references and operational state |
| Private object storage | Patient uploads and permitted generated/downloadable artifacts |
| Background worker and durable queue | Notifications, scans, sync and reconciliation |
| Optional Redis | Rate limits, cache and queue coordination where selected |
| Reverse proxy and observability | HTTPS, routing, request limits, health checks, metrics and logs |

### 4.2 Data flow

1. Patient signs in and obtains an authenticated portal session.
2. Backend resolves active patient links and applicable grants.
3. Patient selects an authorized patient context.
4. Backend checks both patient ownership and resource-specific access.
5. Adapter retrieves only the required fields from the authoritative source or an approved synchronized read model.
6. Backend applies release, amendment and redaction rules.
7. UI shows normalized records with source, relevant dates and freshness indicators.
8. Document downloads repeat authorization and generate an audit event.

### 4.3 Integration deployment decision

Prefer an approved read replica/reporting source when it meets the required freshness and availability. A standby database is usable only during periods in which it actually supports reads; the existing Server 116 project must be assessed before it is selected as a portal dependency.

If direct production reads are necessary, agree on least-privilege views or queries, maximum connections, query timeouts, pagination, caching and operating limits with the HIS/DBA team. Even read-only queries can consume resources or block; do not assume they have zero production impact. Do load testing on a representative nonproduction copy first.

Do not enable CDC, change recovery configuration, add triggers or indexes, or schedule full-table exports on production as an incidental portal implementation task. Propose any required database changes separately with measured impact and recovery steps.

## 5. Phase 0 — Discovery, governance and scope baseline

**Duration:** 1 week. **Owner:** Product owner + technical lead. **Dependency:** None.

### Tasks

- Meet registration, OP, nursing, laboratory, radiology, pharmacy, finance, insurance, MRO, IT and patient-support representatives.
- Document the current patient journey from registration through reports, billing and follow-up.
- Confirm hospital/site scope, pilot departments, languages and expected patient volumes.
- Identify AOSTA databases, access path, environment, account privileges and vendor contacts.
- Inventory existing report files, document servers, PACS viewer, feedback app and communication providers.
- Define who can release each record type and how corrections, amendments and cancellations behave.
- Agree on identity verification, phone changes, shared phones, duplicate UHIDs and support escalation.
- Define expected peak concurrency and source-data freshness by module.
- Assign clinical, financial, operational and technical decision owners.
- Establish a decision register and prioritized backlog with owners and dependencies.

### Deliverables

- Product requirements, scope matrix, workflow inventory and source-system inventory.
- Initial data-flow diagram, risk register, pilot plan and release backlog.
- Decision register for identity, release rules, document availability and vendor interfaces.

### Exit criteria

- R1 scope and exclusions are accepted by the hospital product owner.
- Each required dataset has an identified owner, even where technical mapping is pending.
- Production restrictions and permitted discovery methods are documented.

## 6. Phase 1 — AOSTA schema assessment and integration proof

**Duration:** 1–2 weeks. **Owner:** Integration developer + DBA/HIS owner. **Dependency:** Phase 0 access and boundaries.

### 6.1 Schema discovery

Collect database/schema/table/column metadata, data types, keys, indexes, views and available relationship documentation. Identify relevant stored procedures and interfaces through vendor documentation or owner review. Use a nonproduction schema export where available. No patient data is needed for the initial structural review.

Create a mapping workbook or Markdown mapping with these columns:

| Mapping field | Required detail |
| --- | --- |
| Portal concept | Patient, encounter, order, report, bill or other entity |
| Physical source | Actual database, schema, table/view and field |
| Identifier | Stable source ID and site/hospital scope |
| Relationship | Join key, expected cardinality and validation evidence |
| Meaning | Definition, units, code descriptions and null semantics |
| Visibility | Final/released/amended/cancelled flags and responsible owner |
| Time | Date meaning, source timezone and precision |
| Change behavior | Update marker, deletions, cancellations and corrections |
| Retrieval method | Approved query, view, API or document service |
| Freshness and owner | Target lag, source owner and review status |

### 6.2 Mapping priorities

1. Registration: patient source ID, UHID, display name, date of birth/age representation, registered phone and site.
2. Encounters: OP/IP identifier, patient key, doctor, department, visit date and cancellation state.
3. Lab: order, specimen, test, result components, units, reference ranges, abnormal flags, verification, release and amendment version.
4. Radiology: order, report, finalization state, accession number and study reference where available.
5. Clinical documents: author, encounter, finalization/release state, content and document reference.
6. Financial records: invoice identifiers, line totals, payments, adjustments, refunds and receipt references.
7. Scheduling: doctor/resource calendars, slots, holds, bookings, cancellations and concurrency behavior.

### 6.3 Proof of integration

- Build a small adapter against an approved test source using synthetic or authorized de-identified examples.
- Demonstrate one patient summary, encounter list, released report and invoice/receipt retrieval.
- Validate one-to-many joins to prevent duplicate reports or inflated bill totals.
- Check missing links, merged patients, duplicates, cancelled orders and amended results.
- Confirm document retrieval works independently of report database access.
- Measure query duration and rows read; define limits before production connectivity.
- Record unsupported features and alternatives. Missing digital prescriptions cannot be reconstructed reliably from billing alone.

### Exit criteria

- Required R1 fields, joins and release rules are reviewed by the respective data owners.
- Every uncertain mapping is marked unresolved and excluded from live exposure until validated.
- AOSTA write capabilities are classified as available, pending vendor confirmation or unavailable.
- Integration proof passes against known expected records with a documented discrepancy log.

## 7. Phase 2 — Patient UX, screen design and accessibility

**Duration:** 1–2 weeks; may overlap Phase 1. **Owner:** UX + frontend lead.

### Navigation

Use five main destinations: **Home, Appointments, My Records, Payments, More**. Within My Records use Visits, Prescriptions, Lab, Radiology and Discharge. Keep support, profile, family, documents, privacy and language under More with quick links where useful.

### Screens to design

| Area | Required screens / states |
| --- | --- |
| Entry | Welcome, language, phone entry, OTP verification, expired/incorrect OTP |
| Linking | UHID linking, additional verification, pending review, no match, multiple matches, rejected request |
| Home | Patient selector, upcoming visit, recent documents, source unavailable, no records |
| Records | Timeline/list, date filters, encounter detail, document viewer, amended report, download error |
| Profile | Demographics, edit request, request status, contact-change assistance |
| Payments | Invoice list/detail, receipt, pending payment, failed payment, reconciliation pending |
| Appointments | Doctor search, calendar, available slots, booking confirmation, cancellation and rescheduling |
| Support | FAQ, contact, ticket creation, ticket timeline and feedback |
| Administration | Work queues, request detail, audit view, integration status and configuration |

### UI requirements

- Mobile-first layout, readable text, clear labels and comfortably sized touch controls.
- Tamil/English text maintained as translation resources, including validation and notifications.
- Keyboard access, logical focus order, screen-reader names and accessible contrast.
- Do not rely on color alone for abnormal flags or status.
- Show dates with month names where ambiguity matters and explicitly normalize hospital local time.
- Show pending, unavailable and empty states separately; an unavailable source must not appear as “no records.”
- Avoid displaying clinical content in browser notification previews.
- Test report zoom, PDF download and long Tamil text on common Android devices.
- Disable unavailable modules through configuration; avoid dead buttons.

### Deliverables / exit criteria

Approved screen inventory, reusable component definitions, responsive wireframes and clickable key journeys. Registration/support staff and a small group of representative patients can complete login, find a report and obtain a receipt without developer assistance.

## 8. Phase 3 — Engineering foundation and environments

**Duration:** 1–2 weeks. **Owner:** Technical lead + DevOps. **Dependency:** Initial architecture decisions.

### Tasks

- Create repository structure: patient frontend, staff frontend or protected staff area, API, worker, integration adapters and shared contracts.
- Use TypeScript across frontend and backend if consistent with team capability.
- Establish development, staging and production environments with separate accounts, databases and secrets.
- Select supported dependency versions at implementation time; lock versions and maintain a patch process.
- Add formatting, linting, type checking, API contract checks and CI build workflows.
- Set up MongoDB migrations/index management and reversible application deployments.
- Implement structured request IDs, safe error handling, health/readiness endpoints and log redaction.
- Configure HTTPS, restricted CORS, request size limits, secure headers and secrets injection.
- Establish private object storage, backup schedules and restore procedures.
- Build synthetic fixtures for patients, encounters, released/unreleased/amended reports and billing states.
- Define feature flags by release, module and pilot cohort.

### Exit criteria

CI can build and deploy a tagged release to staging. No production credentials or real medical data appear in source control or fixtures. Health checks, rollback and backup restoration have been demonstrated in a test environment.

## 9. Phase 4 — Authentication, patient linking and authorization

**Duration:** 2 weeks. **Owner:** Backend + frontend + patient registration owner.

### 9.1 Account flow

1. Patient chooses language and enters a mobile number.
2. Backend normalizes the number and sends a limited-life OTP through the configured provider.
3. Successful verification establishes control of that phone number, not automatic ownership of every related medical record.
4. Existing patient submits UHID and completes the hospital-approved identity-linking checks.
5. Ambiguous or mismatched requests enter a staff review workflow.
6. Approved link grants access to a specific patient identity with scope and audit history.
7. Account can later link other patients only through the appropriate authorization workflow.

### 9.2 Implementation tasks

- OTP attempt limits, resend cooldown, request throttling and non-enumerating responses.
- Hashed OTP storage with expiry and consumption tracking; no OTP logging.
- Secure session cookies or an equivalently reviewed session design; CSRF controls where applicable.
- Session expiry, revocation, logout across devices and account suspension.
- Step-up verification for sensitive operations such as access grants and contact changes.
- Staff authentication with stronger controls and scoped permissions.
- Central authorization middleware combining account, patient link, grant scope and resource ownership.
- Audit linking approvals, rejected requests, access changes and staff overrides.
- Handle duplicate UHIDs, merged records, deceased patients, recycled phone numbers and disputed access through defined support procedures.

### Exit criteria

- Account A cannot access Account B's records by changing a patient/document/visit identifier.
- OTP abuse and account enumeration tests pass.
- Shared-phone scenarios do not expose unapproved patient records.
- Revoked or expired grants stop working immediately or within a defined, tested short revocation window.
- Staff linking decisions have evidence references and audit trails.

## 10. Phase 5 — Read integration, synchronization and data quality

**Duration:** 2 weeks; adapter work starts earlier. **Owner:** Integration developer.

### Tasks

- Implement bounded connection pools, parameterized queries, selected fields and pagination.
- Normalize identifiers as strings to preserve leading zeroes; include source and site scope.
- Define stable internal DTOs so the UI is independent of AOSTA physical table names.
- Implement patient-scoped retrieval and authoritative release filtering server-side.
- Introduce cache keys that include patient identity, scope and source version where applicable.
- Keep cache retention limited and invalidate authorization decisions independently of data caches.
- If a synchronized read model is selected, use a validated change marker or approved incremental interface.
- Persist checkpoints only after successful batches; make upserts idempotent.
- Handle deletions, corrections, cancellations and patient merges explicitly; timestamp-only polling is insufficient if these cases are unobservable.
- Run scheduled reconciliation against controlled counts and known records.
- Expose data freshness, failure state and last successful sync to staff monitoring.
- Implement circuit breaking/backoff so source outages do not create a retry storm.

### Candidate freshness targets to agree in Phase 0

| Dataset | Proposed target | Behavior when stale |
| --- | --- | --- |
| Released clinical records | Within 10 minutes where source supports it | Show last updated; do not claim real-time availability |
| Historical demographics/visits | Within 30 minutes | Show freshness and provide correction route |
| Appointment availability | Validate during booking | Do not confirm from cached availability alone |
| Invoice payable balance | Revalidate before checkout and posting | Pause payment if authoritative amount cannot be verified |
| Queue | Defined by queue interface | Show unavailable or stale status explicitly |

These are application targets to validate, not guarantees about AOSTA capabilities.

### Exit criteria

Known test patients reconcile across sources; joins do not duplicate records; source outage and resumption preserve correctness; approved HIS workload limits are met.

## 11. Phase 6 — Dashboard, profile, visits and hospital information

**Duration:** 1–2 weeks. **Owner:** Full-stack developers.

### Tasks and fields

- Dashboard: patient name/UHID, selected profile, upcoming appointment, recent report count, recent prescription, pending invoice summary and help shortcuts.
- Profile: name, source-represented age/DOB, contact, address and emergency contact where available and permitted.
- Correction requests: affected field, current value reference, requested value, reason, supporting evidence if required, status and reviewer.
- Visits: encounter ID, date, OP/IP type, department, doctor, site and available document categories.
- Admissions: admission ID, admission/discharge dates, department and released discharge document.
- Hospital information: approved contacts, directions, services, FAQs and emergency number.
- Avoid treating estimated ages or incomplete dates as exact DOBs.
- Use encounter detail pages to group relevant reports and documents.

### Exit criteria

Patients can navigate their own history, switch only among authorized profiles, submit correction requests and distinguish absent data from integration errors. Corrections do not silently overwrite HIS demographics.

## 12. Phase 7 — Clinical records, prescriptions and report delivery

**Duration:** 2–3 weeks. **Owner:** Full-stack + laboratory/radiology/MRO/EMR owners.

### 12.1 Laboratory module

- Display order date, sample date when available, test names, release date and report status.
- Display structured results only after clinical owners validate value, unit, reference range and flag mapping.
- Support textual, numeric, qualitative, microbiology and multi-component results without flattening away meaning.
- Preserve source report content and formatting for the authoritative downloadable document.
- Distinguish pending, cancelled, released, corrected and withdrawn states.
- Display amendment version/date; prevent stale links from continuing to serve a withdrawn version.
- Graph only comparable results with validated test identity and units; defer cross-unit normalization until explicitly validated.

### 12.2 Radiology module

- Show modality, study date, report date, reporting clinician where permitted and finalized report.
- Treat PACS image access as a separate integration with its own authentication and study authorization.
- Never expose static public PACS links or assume a database study ID grants viewer access.
- Initially release report viewing if secure image access is unavailable.

### 12.3 Prescriptions and consultation summaries

- Show only finalized/released documents from the source designated for that encounter.
- Preserve medicine, strength, dosage, route, frequency, duration and instructions as documented.
- Display author, encounter date, finalization date and version when available.
- Do not generate prescriptions from pharmacy sale records or AI interpretation.
- Deduplicate documents when AOSTA stores a copy of an APH Smart EMR document; retain provenance.

### 12.4 Document security and delivery

- Resolve documents by opaque portal references, not user-supplied filesystem paths.
- Recheck account-to-patient and patient-to-document association on every fetch.
- Stream through an authorized endpoint or issue narrowly scoped short-lived URLs.
- Apply private/no-store caching policies where appropriate; exclude medical responses from service-worker caches.
- Validate content type and filenames; audit views/downloads without logging document content.
- Define behavior for download interruption, expired links and source-file absence.

### Exit criteria

Clinical owners compare displayed records against source documents and approve representative cases. Unreleased, cancelled, wrong-patient and withdrawn documents remain inaccessible. Corrected reports show the current permitted version.

## 13. Phase 8 — Bills, receipts, feedback and staff operations

**Duration:** 1–2 weeks. **Owner:** Full-stack + finance + support owners.

### Billing read module

- Show invoice number/date, encounter reference, charges, discounts/taxes where relevant, total, payments, adjustments, refunds and outstanding balance using validated source definitions.
- Preserve INR amounts with decimal-safe handling; do not use binary floating-point arithmetic for money calculations.
- Keep bills and receipts distinct. A payment-provider success page alone does not create an HIS receipt.
- Validate financial joins and totals against finance-reviewed examples including partial payments and cancellations.

### Feedback and service support

- Categories, subject, description, patient/encounter context, attachments where permitted and communication preference.
- Ticket states: OPEN → ASSIGNED → IN_PROGRESS → WAITING_FOR_PATIENT / RESOLVED → CLOSED; define reopening rules.
- Route clinical questions to an approved clinical service if one exists; clearly identify the support module's service scope and response hours.
- Integrate the existing patient feedback system only through a reviewed interface; avoid duplicate ticket ownership.

### Staff administration

- Queues for identity linking, profile corrections, support tickets and data discrepancies.
- Integration status, stale data, failed jobs and reconciliation exceptions.
- Search by authorized identifiers with minimum necessary patient detail.
- Maintain hospital content, template versions and feature flags with audit history.
- Separate support actions from clinical release and finance approval permissions.

### Exit criteria

Finance approves read-only totals/receipts, support can complete request workflows, and all staff actions are permission-scoped and audited.

## 14. Phase 9 — R1 verification, pilot and records launch

**Duration:** 2 weeks including pilot observation. **Owner:** QA + product owner + IT.

### Verification

- End-to-end journeys: login, linking, visits, released reports, prescriptions, receipts, correction request and feedback.
- Authorization tests across accounts, patients, proxy grants, encounters and documents.
- Source outage, stale cache, expired session, amended report and download failure scenarios.
- Representative performance tests against staging; separately observe narrowly approved production reads.
- Android/mobile browser coverage, slow network behavior and Tamil UI review.
- Dependency/security scanning and focused review of identity, file delivery and staff access.
- Restore backups, exercise rollback, and rehearse support escalation.

### Pilot sequence

1. Staff use synthetic or authorized test accounts in staging.
2. Small approved OP cohort uses production pilot features.
3. Laboratory/radiology/finance teams verify a sample of displayed records daily.
4. Capture failed tasks, linking issues, incorrect data and support burden.
5. Resolve critical defects and repeat affected checks before expansion.

### Launch gate

- Zero unresolved wrong-patient exposure or unreleased-report defects.
- No unresolved launch-blocking clinical or financial mapping errors.
- Agreed performance/source workload thresholds met.
- Named support owner, rollback operator and data incident escalation path.
- Hospital product owner and relevant clinical/finance owners accept the release.

## 15. Phase 10 — Doctor directory, appointments and queue

**Duration:** 2–3 weeks. **Owner:** Full-stack + scheduling/HIS owner. **Dependency:** Supported booking interface.

### Tasks

- Doctor profile: name, specialty, department, site, available service timings and approved profile details.
- Search/filter by department, doctor, site and date.
- Fetch bookable slots from an authoritative scheduling service.
- Model REQUESTED, CONFIRMED, CANCELLED, COMPLETED and NO_SHOW; add HELD/EXPIRED only if supported.
- Use a unique idempotency key per booking attempt.
- Revalidate availability at commit; enforce concurrency at the authoritative scheduling system.
- For uncertain timeouts, query booking status before retrying a creation request.
- Reschedule through supported atomic behavior or a defined compensate/recover workflow; avoid losing the original booking silently.
- Display cancellation cutoff and payment/refund consequences from configured hospital policy.
- Add reminders only after confirmed booking status.
- Implement check-in/QR with minimal information; QR possession alone must not grant medical-record access.
- Show queue position/time estimates only if source semantics and refresh behavior are validated.

### Fallback

If HIS booking writes are unavailable, implement **appointment requests** routed to staff. Clearly label them pending until staff confirms an HIS booking. Do not present a portal-only request as a confirmed hospital slot.

### Exit criteria

Concurrency, duplicate submission, cancellation, rescheduling and uncertain timeout tests pass. Portal confirmations reconcile with authoritative bookings.

## 16. Phase 11 — Online payments and reconciliation

**Duration:** 2–3 weeks. **Owner:** Backend + finance + provider/HIS contacts.

### Payment workflow

1. Revalidate eligible payable invoice and current balance server-side.
2. Create a portal payment intent with immutable amount/currency/source references.
3. Create provider order with idempotency protection.
4. Patient completes hosted provider checkout.
5. Backend verifies signed provider callback/webhook and confirms status server-to-server.
6. Record payment success independently from HIS posting status.
7. Post through approved HIS interface and reconcile the resulting receipt.
8. Display paid/receipt only according to the verified state; distinguish “payment received, hospital posting pending.”

### States and recovery

Use separate payment states (CREATED, PENDING, SUCCEEDED, FAILED, EXPIRED) and posting states (NOT_STARTED, PENDING, POSTED, EXCEPTION). Track refunds separately as REQUESTED, PROCESSING, SUCCEEDED or FAILED; support partial refunds where required.

- Store provider order/payment/event IDs with unique constraints.
- Handle duplicate and out-of-order webhooks idempotently.
- Reconcile missing callbacks by provider status checks and scheduled finance reports.
- Prevent two simultaneous payments from silently overpaying an invoice; define reservation or exception handling with finance and HIS owners.
- If HIS posting is uncertain, check by transaction reference before retrying.
- Queue reconciliation failures with an assigned owner and age-based escalation.
- Never store card details in the portal.

### Exit criteria

Finance verifies success, failure, timeout, duplicate webhook, partial payment, changed bill, posting failure and refund cases. No payment can create duplicate HIS receipts through retries.

## 17. Phase 12 — Family access, uploads, insurance and follow-up

**Duration:** 3–4 weeks. **Owner:** Full-stack + registration/MRO/insurance owners.

### Family access

- Adult patient grants named proxy access through an independently verified workflow.
- Minor/guardian access follows the hospital's approved evidence and lifecycle policy.
- Define record scopes, validity, revocation and review dates.
- On a child reaching the policy-defined transition age, review/expire guardian access rather than carrying it forward indefinitely.
- Show the active patient prominently on every screen and before sensitive actions.
- Do not infer authority from a shared mobile number or relationship label alone.

### Personal documents

- Fields: patient, category, document date, title, uploader, upload time, scan status and storage reference.
- Enforce file size/type limits, content inspection, malware scanning and private storage.
- Keep uploads quarantined until cleared; reject dangerous active content.
- Mark uploaded records as patient-provided and separate from hospital-verified documents.
- Define deletion, retention, recovery and clinical-use rules with MRO; uploading does not automatically add a document to the HIS chart.

### Insurance support

- Capture insurer/TPA, policy reference with masking, admission reference and requested documents.
- Show submitted, under review, more information required and completed statuses.
- Distinguish staff-entered status from source-integrated status with update time and owner.
- Do not imply claim approval unless confirmed by the responsible system/team.

### Follow-up

- Display approved follow-up date, department/doctor, instructions and source encounter.
- Allow patient reminder preferences without changing the prescribed treatment plan.
- Medication reminders reproduce documented instructions; changes to clinical dosage require the treating workflow.

### Exit criteria

Proxy revocation/expiry, wrong-profile prevention, unsafe file handling and insurance status ownership are verified. Staff can operate each new queue without developer intervention.

## 18. Phase 13 — Notifications and communication controls

**Duration:** 1–2 weeks; foundations can start in R1. **Owner:** Backend + communications owner.

- Events: report released, appointment confirmed/cancelled, follow-up due, receipt ready and support update.
- Channels: in-app, SMS and optionally approved WhatsApp/email integrations.
- Store purpose-specific preferences and template/language versions.
- Use neutral text such as “A new report is available. Sign in to view it.” Avoid medical details in message previews.
- Link to the authenticated portal; a notification URL must not act as an unrestricted medical-record access token.
- Build durable queues, deduplication keys, bounded retries, delivery tracking and dead-letter review.
- Honor communication preferences and provider delivery rules; essential service notices need a defined hospital policy.
- Recheck authorization and event validity before sending delayed notifications after record withdrawal or grant revocation.

**Exit criteria:** Duplicate events do not create duplicate notices; opted-out channels are respected; failed delivery is visible; message contents and translations are approved.

## 19. Phase 14 — Optional AI and advanced integrations

Start only after core data correctness, identity and release workflows are stable.

### Potential features

- Navigation assistant explaining where to find appointments, reports and receipts.
- Tamil/English voice navigation using an evaluated speech service.
- Plain-language summaries of released documents, with source links and explicit generated-content labeling.
- Search across the patient's authorized released records.
- Additional ABDM/ABHA functionality as a separately designed, verified integration.

### Required development work

- Define an intended use and prohibited outputs for each feature.
- Check authorization before retrieval and again before returning linked documents.
- Minimize data sent to providers and establish approved processing/retention arrangements.
- Treat uploaded documents and retrieved content as untrusted inputs.
- Evaluate clinical factuality, Tamil translation quality, invented content, incorrect units, prompt injection and cross-patient leakage.
- For report explanations, establish clinical review criteria and clearly route medical interpretation questions to clinicians.
- Never automatically change medication, interpret an emergency safely from chat alone, or expose unreleased content.
- Provide feature-level disable controls and monitor errors without logging unnecessary medical content.

**Exit criteria:** Each AI use case passes its own approved evaluation and governance gate; otherwise it stays disabled. Core portal use must not depend on AI availability.

## 20. Portal database collection blueprint

These are proposed MongoDB collections, not AOSTA tables. Full schemas should be finalized after Phase 1 mapping.

| Collection | Essential fields | Important constraints / notes |
| --- | --- | --- |
| `accounts` | normalizedPhone, status, preferredLanguage, createdAt, lastLoginAt | Unique normalized account phone according to agreed account model; phone change history |
| `otpChallenges` | destinationHash/reference, otpHash, expiresAt, attempts, consumedAt | TTL for cleanup plus explicit expiry checks; never plaintext OTP |
| `sessions` | accountId, tokenHash, expiresAt, revokedAt, deviceSummary | Indexed account/expiry; revocation enforced |
| `patientLinks` | accountId, sourceSystem, siteId, sourcePatientId, UHID, status, verificationMethod, approvedBy | Unique account + source + site + patient association |
| `linkRequests` | accountId, claimedUHID, status, evidenceReferences, reviewer, decisionReason | Restricted evidence access and retention |
| `accessGrants` | patientLink/reference, grantor, granteeAccountId, scopes, validFrom, expiresAt, revokedAt | Explicit scope and lifecycle checks |
| `consentEvents` | accountId, patientRef, purpose, textVersion, action, timestamp | Append-only history; not a single overwriteable boolean |
| `profileChangeRequests` | patientRef, proposedChanges, reason, status, reviewer, resolution | No direct implicit HIS updates |
| `sourcePatientIndex` | source, site, sourcePatientId, UHID, mergeStatus, successorRef | Minimum required identity metadata; restricted access |
| `recordMetadata` | patientRef, encounterRef, sourceRecordId, type, releaseStatus, sourceVersion, sourceUpdatedAt | Optional read model; unique scoped source key; avoid unnecessary copies |
| `documentReferences` | patientRef, recordRef, sourceLocator, contentType, version, status | Locator never exposed directly to browser |
| `appointmentRequests` | patientRef, doctorRef, slotRef, sourceBookingId, state, idempotencyKey | Unique idempotency key; source decides confirmation |
| `paymentIntents` | patientRef, invoiceRef, amount, currency, providerOrderId, paymentState, postingState | Decimal-safe amounts; immutable intent terms |
| `paymentEvents` | providerEventId, paymentIntentId, eventType, verifiedAt, processingState | Unique provider event ID; minimize provider payload |
| `reconciliationCases` | type, sourceRefs, expectedState, actualState, owner, status, nextRetryAt | Track age, attempts and resolution |
| `supportTickets` | patientRef, category, description, status, assignee, messageRefs | Patient/staff visibility rules |
| `uploadedDocuments` | patientRef, storageKey, mime, size, checksum, scanStatus, provenance | Private/quarantined until safe |
| `insuranceRequests` | patientRef, encounterRef, insurer, maskedPolicyRef, status, owner | Restricted financial/personal information |
| `notificationPreferences` | accountId, patientRef, purposes, channels, language | Scope preferences explicitly |
| `notificationJobs` | eventKey, recipientRef, templateVersion, state, attempts, nextAttemptAt | Unique deduplication key and bounded retries |
| `staffUsers` / `roleAssignments` | identityProviderRef, roles, siteScopes, status | Separate staff identity and patient identity permissions |
| `auditEvents` | actorRef, action, patientRef, resourceRef, outcome, requestId, timestamp | Append-only, restricted; no full records/tokens |
| `integrationCheckpoints` | source, entityType, watermark, lastSuccessAt, state | Advance only on completed work |
| `integrationFailures` | source, jobRef, errorCode, firstSeen, attempts, status | Redact credentials and medical payloads |
| `contentPages` / `templateVersions` | key, locale, version, approval, effectiveAt | Reviewed publish lifecycle |

Index high-volume lists by patient and date, ticket queues by status/assignee, and jobs by status/nextAttemptAt. Verify indexes against real query patterns. Use retention policies agreed with hospital owners; do not assign arbitrary medical-record deletion periods.

## 21. API implementation blueprint

Prefix application APIs with `/api/v1`. These routes are proposed internal contracts, not vendor endpoints.

| Area | Representative routes | Mandatory behavior |
| --- | --- | --- |
| Authentication | `POST /auth/otp/request`, `POST /auth/otp/verify`, `POST /auth/logout`, `GET /auth/sessions` | Abuse controls, safe responses, session protection |
| Linking | `GET /me/patients`, `POST /me/link-requests`, `GET /me/link-requests` | Verified workflow; no public patient search |
| Profile | `GET /patients/:patientRef/profile`, `POST /patients/:patientRef/correction-requests` | Active patient authorization |
| Visits | `GET /patients/:patientRef/visits`, `GET /patients/:patientRef/visits/:visitRef` | Visit belongs to authorized patient |
| Reports | `GET /patients/:patientRef/reports`, `GET /patients/:patientRef/reports/:reportRef` | Release and version checks |
| Documents | `GET /patients/:patientRef/documents/:documentRef/download` | Document association, private delivery, audit |
| Prescriptions | `GET /patients/:patientRef/prescriptions` | Finalized source records only |
| Finance | `GET /patients/:patientRef/invoices`, `GET /patients/:patientRef/receipts` | Validated amounts and financial authorization |
| Scheduling | `GET /doctors`, `GET /doctors/:doctorRef/slots`, `POST /patients/:patientRef/appointments` | Authoritative availability and idempotency |
| Appointment actions | `POST /patients/:patientRef/appointments/:appointmentRef/cancel`, `POST .../reschedule` | State validation and source reconciliation |
| Checkout | `POST /patients/:patientRef/payment-intents`, `GET /patients/:patientRef/payment-intents/:intentRef` | Server-set amount and independent payment/posting states |
| Provider webhook | `POST /webhooks/payments/:provider` | Signature verification, event deduplication; no patient-session dependency |
| Support | `POST /patients/:patientRef/tickets`, `GET /patients/:patientRef/tickets` | Scope attachments and messages |
| Uploads | `POST /patients/:patientRef/uploads`, `GET /patients/:patientRef/uploads` | Quarantine, size/type validation and authorization |
| Preferences | `GET /me/preferences`, `PATCH /me/preferences` | Validated purpose/channel settings |
| Staff | `/admin/link-requests`, `/admin/tickets`, `/admin/integrations`, `/admin/audit` | Role/site scope and audit |

### Cross-cutting API requirements

- Validate input with a shared schema; cap date ranges and page sizes.
- Use cursor pagination for large timelines and stable ordering for equal timestamps.
- Return structured error code, safe message and request ID; never database errors or stack traces.
- Use UTC internally with documented source-time conversion; display Asia/Kolkata for hospital times.
- Include source/freshness metadata where data may lag.
- Use idempotency keys for operations with external side effects.
- For resources outside the caller's scope, avoid responses that reveal another patient's existence.
- Publish OpenAPI contracts and representative synthetic examples.
- Expose no generic SQL endpoint, raw source locator or arbitrary file path parameter.

## 22. Roles and permissions

| Role | Allowed responsibilities | Boundaries |
| --- | --- | --- |
| Patient | Own linked records, requests and preferences | No other patient's records without active grant |
| Authorized proxy | Explicitly granted patient scopes | Expiry/revocation enforced; no automatic onward sharing |
| Registration support | Identity-link and demographic correction workflow | Minimum necessary identity view; clinical browsing not default |
| Patient support | Assigned service tickets | Limited context needed for resolution |
| Laboratory/radiology owner | Validate integration/release behavior; source corrections through department workflow | Portal support cannot independently release results |
| Finance | Payment/reconciliation exceptions and approved financial workflows | No unrestricted clinical access |
| Content administrator | Hospital content and approved templates | No routine medical-record access |
| IT administrator | Service configuration and operational health | Technical role does not automatically grant all patient content |
| Auditor | Scoped read-only audit evidence | Access logged; no mutation permissions |

Where exceptional access is necessary, define purpose, approval, limited duration and audit review. Avoid a routine all-powerful staff account.

## 23. Verification matrix and proposed operational targets

### High-value test scenarios

| Scenario | Expected result |
| --- | --- |
| Change patientRef/documentRef to another patient's ID | Access denied without data leakage |
| Same phone appears on multiple registrations | Only explicitly verified links become visible |
| Patient record merged in HIS | Approved successor mapping applied without accidental cross-link |
| Report is verified but not released | Hidden according to validated release policy |
| Released report is amended/withdrawn | Current permitted state shown; old access invalidated |
| Source SQL/PACS unavailable | Clear unavailable state; bounded retries; no false empty record list |
| Two patients request last appointment slot | At most one authoritative confirmation |
| Booking times out after HIS accepted it | Status reconciliation prevents duplicate booking |
| Payment succeeds but HIS posting fails | Funds recorded, pending posting visible, assigned exception |
| Duplicate payment webhook | No duplicate posting or receipt |
| Proxy grant revoked during session | Further access is rejected within agreed revocation behavior |
| Uploaded file is malicious/disguised | Quarantined/rejected and never served as an approved document |
| Patient signs out on shared phone | Session invalidated; sensitive responses not available through application offline caches |
| Notification retry after report withdrawal | Notification suppressed or safely updated |

### Proposed service targets to baseline during discovery

- Portal availability: initially target 99.5% per month, with dependency outages reported separately and end-user impact still measured.
- Common cached API reads: target p95 below 2 seconds at the agreed peak load; source-dependent calls need separately measured budgets.
- Source pool size and query timeout: explicitly agreed with DBA; no guessed production limits.
- Backup recovery point and restoration time: agree based on payment/request criticality; demonstrate actual recovery in staging.
- Zero accepted cross-patient exposures or unreleased-report exposures at release.
- All payment exceptions have an owner and defined review/escalation interval.

Targets are design inputs until tested; do not advertise them as achieved service levels.

## 24. Deployment, rollback and operational handover

### Deployment procedure

1. Freeze approved release scope and record source/configuration versions.
2. Complete release-specific tests and backup checks.
3. Deploy backward-compatible migrations and application version to staging.
4. Verify production secrets/network routes through restricted checks.
5. Deploy with patient cohort/module flags disabled initially.
6. Run controlled smoke checks, then enable pilot cohort.
7. Observe error rate, latency, source connections, job backlog, data freshness and support tickets.
8. Expand access only after pilot acceptance.

### Rollback principles

- Disable a failing module or cohort first when this safely contains impact.
- Roll back application binaries to the last compatible version.
- Prefer forward-compatible schema changes; do not rely on destructive down-migrations.
- Preserve payment, appointment and audit events during rollback; reconcile external side effects rather than deleting evidence.
- For suspected wrong-patient exposure, suspend affected access, preserve logs and follow the hospital's incident process.

### Runbooks required before launch

- OTP provider failure and phone-change requests.
- Incorrect UHID link, duplicate registration and patient merge.
- Missing/incorrect report, withdrawal and amended-document handling.
- SQL/LIS/PACS outage and stale synchronization.
- Payment accepted but receipt missing; duplicate/refund exception.
- Appointment source timeout and confirmation mismatch.
- Worker backlog, failed scans and failed notifications.
- Account compromise, staff access review and grant revocation.
- Backup restoration and application rollback.

### Handover package

Architecture, API contracts, source mapping, environment configuration reference without secrets, deployment guide, support SOPs, training materials, release notes, known limitations, monitoring dashboards, backup evidence and named owners.

## 25. Delivery ownership and reporting

| Responsibility | Accountable / leading owner |
| --- | --- |
| Scope, priorities and acceptance | Hospital product owner |
| HIS schema meaning and interfaces | AOSTA/HIS owner + hospital DBA |
| Clinical release and document correctness | Relevant clinical/lab/radiology/MRO owner |
| Identity and demographic workflow | Registration/MRO owner |
| Billing/payment reconciliation | Finance owner |
| Architecture and code quality | Technical lead |
| Environments, monitoring and recovery | IT/DevOps owner |
| Verification and defect evidence | QA owner |
| Patient support and training | Patient services owner |

Track weekly: completed phase deliverables, unresolved source mappings, blocked interfaces, failed acceptance cases, source performance, pilot task success, linking issues, support volume and upcoming decisions. Do not treat screen completion alone as module completion.

## 26. Risk register and implementation responses

| Risk | Effect | Planned response |
| --- | --- | --- |
| Schema available but field meaning unclear | Incorrect records or financial totals | Data-owner validation and source comparison before exposure |
| Production reads consume HIS resources | Hospital workflow slowdown | Test copy first, query limits, monitoring and approved read source |
| Report file access unavailable | Report list works but downloads fail | Prove end-to-end document delivery in Phase 1 |
| Digital prescription source absent | Empty or misleading prescription module | Disable until finalized EMR source exists; do not infer from sales |
| Shared/recycled phone or incorrect UHID | Unauthorized disclosure | Explicit patient linking, review and revocation workflow |
| Booking write interface absent | Unreliable booking confirmations | Staff-managed request workflow with clear pending status |
| Payment and HIS state diverge | Missing receipts or duplicate posting | Independent states, idempotency and finance reconciliation |
| Sync misses deletion/amendment | Outdated records remain visible | Validated change capture and periodic reconciliation |
| PACS link publicly accessible | Scan disclosure | Secure authenticated study access or omit viewer |
| Vendor schema changes | Silent adapter failure | Contract checks, versioned mapping and alerts |
| UI becomes crowded | Patients cannot find key tasks | Five main menus, usability testing and progressive disclosure |
| Scope expands into EMR/HIS replacement | Delay and incomplete delivery | Separate program ownership and release boundaries |

## 27. First two weeks — actionable starting backlog

| Order | Task | Output |
| --- | --- | --- |
| 1 | Confirm access target and privileges | Environment/access record; no credentials in deliverables |
| 2 | Obtain schema-only export and relationship documentation | Schema inventory |
| 3 | Identify registration, encounter, lab, radiology and invoice sources | Initial mapping with unresolved items |
| 4 | Identify report storage and retrieval path | End-to-end download feasibility |
| 5 | Review identity, release and amendment workflows with owners | Approved rules or decision requests |
| 6 | Request appointment/payment interface documentation | Interface capability matrix |
| 7 | Decide integration topology and production workload limits | Architecture decision record |
| 8 | Draft mobile login, dashboard, records and receipt screens | Reviewable UX baseline |
| 9 | Set up repository, staging and synthetic fixtures | Buildable foundation |
| 10 | Demonstrate one authorized patient-to-report journey in test | Integration proof and discrepancy log |

## 28. Definition of done for every module

- [ ] Fields and source meaning are documented and reviewed.
- [ ] Patient/staff permissions are enforced server-side.
- [ ] Happy path, empty state, unavailable state and recovery behavior work.
- [ ] Tamil/English strings and mobile layouts are reviewed.
- [ ] Relevant authorization, integration and business-failure tests pass.
- [ ] Audit events and operational monitoring exist without unnecessary sensitive logs.
- [ ] Source workload and data freshness are understood.
- [ ] Support ownership and runbook are assigned.
- [ ] Feature can be disabled safely.
- [ ] Clinical/finance acceptance is recorded where applicable.

## 29. Inputs needed to turn this plan into exact development tickets

1. Actual AOSTA schema export, including databases, columns, keys and available views.
2. Confirmation of the approved read source and access privileges.
3. Reviewed field definitions and report release/amendment rules.
4. Document/PDF storage and retrieval details.
5. Appointment, payment-posting, LIS/PACS and EMR interface documentation where available.
6. Pilot sites/departments, expected concurrency and desired release date.
7. Named owners for registration, clinical records, finance and patient support.

Until those inputs are reviewed, this document is a detailed development roadmap with conditional integrations. It is not a claim that all listed features are already supported by the AOSTA database.
