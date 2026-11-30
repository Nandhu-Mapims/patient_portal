# HIS data mapping (read-only)

How each portal screen reads the MAPIMS HIS (SQL Server).
Every query is a `SELECT` that filters on the signed-in patient's `iPat_id`. Join and status rules copy the
vendor's own procedures where they exist, so the portal shows what hospital staff see.

| Screen | Source tables | Code |
|---|---|---|
| Login | `kmch_frontoffice.Mast_Patient` by `iReg_No` (UHID, indexed, quoted as a string), `bActive = 1`, not a census entry (`iPat_Type_id <> 62`, see below) | `server/src/his/queries/patient.js` |
| Census entries (excluded everywhere) | Dummy patients registered for the bed census ("Zpatient"): `Mast_Patient.iPat_Type_id = 62`. `Mast_Pat_Type` is empty; the type maps to price list 1006 "ZPRICELIST" (`pMast_Pattype_Pricelist` → `KMCH_Billing.Mast_PriceList`, created 28 Feb 2024). 493,903 patients since 6 Mar 2024 (about 73% of recent registrations), with 804k OP visits, 58k stays, 22k discharge summaries and 330k bills. They cannot sign in, and every patient-level query leaves them out through `patScope` (`CENSUS_PAT_TYPE`), so neither the pages nor the portal's copy read them (decision 26 Nov 2026) | `server/src/his/sql.js` |
| Profile | `Mast_Patient` (incl. `cMarital_St` M/S/D, `cNationality`, relation code `cRelation`: Fath, H, Gu, MO, Da, Son, Wife, BO, SI, SOL, BOL, SIL), `Mast_Pat_Addr` (mobile, email, address): registration saves two active rows, `bAddrType` H (home, the address) and E (usually only the mobile, often the newer row), so the active row with an address is read, H first, then the newest, `Mast_Area`, `Mast_City`, state from the address or else `Mast_City` → `Mast_Dist` → `Mast_State` (district not shown: master predates the 2019 splits), `Mast_BldGrp`. A DOB on the registration day and month is an estimate from the age (about a third of recent registrations). Not read, under 1% filled: Aadhaar, occupation, mother's name, alternate phone; `iPat_Type_id` codes do not match `Mast_Pat_Type`. Blood group: `Mast_BldGrp` is filled for almost no one (25 of 293k in a year), so the latest final BLOOD GROUPING lab result is used (`KMCH_Lab.Mast_Proc` 586, `Proc_Result.cResult_Descriptive`, e.g. "O Rh (D) POSITIVE"; approved and signed, not provisional, or dispatched; no approved cancellation), shown in the lab's wording with the test date | `patient.js` |
| Visits | `Mast_OP_Admission` (`bActive = 1`, `iAdmission_Cat <> 1`) plus `Mast_IP_Admission` (`bActive = 1`), with `Mast_Doctor` and `Mast_Dept` | `visits.js` |
| Lab tests | `EMR_Orders` → `EMR_Order_Dtl` (`bFrontOffice_Approval < 2`) → `KMCH_Lab.Mast_Proc` (group ≠ 79), `Proc_Group`, `EMR_Order_Cancel_Req_Dtl`; then a second query summarises `KMCH_Lab.Task_List_Dtl` for those test IDs | `lab.js` |
| Lab results (one test) | `Task_List_Dtl` → `KMCH_Lab.Proc_Result` → `Mast_Proc_Bio_template` (+ `UOM`), as in the vendor ward view `Sp_newwardlabresultview`. Only released components: approved (`bApproved = 1`, `bProc_Status > 2`) and digitally signed, or the test dispatched. Value = `iResult_val` / `cResult_Descriptive` (`iModify_Result_Val` is the value before a correction). Range = result's `iProc_Low_Val`/`iProc_High_Val`, else the template's; `cDisplayRef_Range` when `bDisplayRef_Range = 1`. HTML in descriptive results is converted to plain text | `labResults.js` |
| Culture & sensitivity (microbiology) | Not in `Proc_Result`: `KMCH_Lab.Culture_Isolate` per culture test, outcome from `Mast_Organisms` (e.g. "PATHOGEN ISOLATED", "NO GROWTH"), isolates `Mast_Isolate`, colony counts `A00061_Colony_Count`, remarks `Culture_Isolate_Remarks` → `Mast_Culture_Remarks`, antibiotic panel `Culture_Result_Antibiotic` → `Cul_Master` (S / MS / R per isolate, MIC). Follows the vendor report `CultureIsolateReportNewSE`. (`A00061_Culture_Isolate` is empty for recent tests.) | `labResults.js` (`getCultureResults`) |
| Lab trend (one value over time) | The patient's lab list, then `KMCH_Lab.Task_List_Dtl` by test IDs and the component's `iProc_id` (seeks `IX_OrderDtlIDProcIDReportNo`), then `Proc_Result` + template. Same release rule as the result sheet; numeric values only. The component `iProc_id` is the same on the task and the result template however the test was ordered (e.g. Haemoglobin #302 in a CBC) | `labResults.js` (`getLabTrend`) |
| Scans | `EMR_Rad_Orders` → `EMR_Rad_Order_Dtl` → `KMCH_Radiology.Task_List_Dtl`, `KMCH_Radiology.Mast_Proc` | `radiology.js` |
| Medicines | `Emr_Meds` → `Emr_Meds_Dtl` → `EMR_Pres`, with `KMCH_Pharmacy.Drug_Brand`, `UOM`, `Drug_Freq`, `Drug_Type` (`iEMR_Display = 1`, `iItem_Type = 0`; excludes `iIssue_Flag` 2 and 3, which mean cancelled) | `prescriptions.js` |
| Medicines → Free from pharmacy | `KMCH_Pharmacy.PatMeds_Issue` → `PatMeds_Issue_Dtl` → `Item_Batchwise_Stk` → `Drug_Brand` (+ `UOM`, `Drug_Type`, `Pharma_Store`), doctor from `PatMeds_Issue_Addr` → `Mast_Doctor`, as in the vendor procedure `vPharm_PatientHistory`. OP counter issues are `bIssue_Type = 3` (no OP/IP visit or EMR prescription link); free = `iBilled_Amt = 0` (100% concession, over 99.9% of counter issues). Cancelled issues (`bActive = 0`) excluded; active `Sales_Return_Dtl` quantities subtracted. On free lines `iMRP` is 0, so the "worth" figure uses `iActual_MRP`. Dose and frequency are not recorded at the counter | `pharmacy.js` |
| Reports → Physiotherapy | `ASTIL_Physiotherapy.Physio_Order` by `iPat_id` (one row per session, OP and IP), services `Physio_Order_Dtl` → `KMCH_Billing.Mast_Service`, `Mast_PhysioType`, requesting doctor `iRequest_Doc_id` → `Mast_Doctor`, IP number from `Mast_IP_Admission`. Status as in the vendor report `A00061_physiorequeststatus`: `bStatus` 1 = Completed, 2 with `Physio_Order_Cancel.bApproved = 1` = Cancelled, else In progress. Therapist notes (`cSubjective`/`cObjective`/`cAssessment`/`cPlan` → Complaint/Findings/Assessment/Treatment) shown only once completed; when only `cSubjective` is filled (ward entries) it holds the treatment given. Treatment abbreviations (IFT, US, WAX, TENS, IPT…) spelled out (99.9% of plans). OP completion is often entered days or weeks late. OP physio is billed (avg ≈ ₹61), IP physio goes to the IP bill; both already appear under Bills. No index on `iPat_id`, but the table is small (~41k rows, < 0.15 s) | `physio.js` |
| Visits → Surgeries | `KMCH_OT.Pat_OT_Booking` by `iPat_id` (`bActive = 1`). `bStatus` 1 = performed: `Pat_OT_Job` (start/end), `Pat_OT_Job_Proc` → `Mast_Surgery`, `Pat_OT_Job_Primary_Surgeon` → `Mast_Doctor`. `bStatus` -1 with `dReq_Frm_Dt` ≥ today = planned (`OT_Booking_Proc` / `OT_Booking_Surgeon`, else the booking's own surgery/surgeon). `bStatus` 0 (old bookings never closed) and 3 (cancelled) are not shown. Anaesthesia type mapped by `iAnaes_id` to plain names (the master text has typos). Summary only: operation, anaesthesia and nursing notes are never read . Also shown: elective/emergency `Pat_OT_Booking.iPat_SurgeryType_id` (1/2), major/minor/day care `Pat_OT_Job.iMaj_Min` (1/2/3), the first surgeon's department (`Pat_OT_Job.iDept_id` is never filled), anaesthetists from `Pat_OT_Job_Doc` `bDoc_Type` 3 (planned: `OT_Booking_AneasDoc`) limited to the Anaesthesiology department, time taken from start/end (patient in/out times are the same). Empty in the last 12 months: pre/post-operative, anaesthesia and biopsy notes, blood used, `iAnaesthetist_id`. Not shown: booking diagnosis `cDiagnosis` (68% filled, free-text shorthand), theatre, implant flag (almost always "no") | `surgery.js` |
| Home → Current admission | `kmch_frontoffice.IPPatInfo` (vendor view of patients admitted now: ward, bed, admit date, doctor). Bill figures as in the hospital's daily inpatient SMS `IPCalculationOutstandingForSMS_Perday`: approximate bill = `IP_Service_Log` rows not on a final bill (`iBill_Hdr_id` 0), credit minus debit, split by `Mast_Header.iGroup_Id` (2/6/7 investigations, 9 pharmacy, else other); deposit = sum of `Advance_Payment.iBal_Amt`. Hidden once an active `IP_Bill_Header` exists. (The SMS's package table `WardwiseOS_Package` is stale since 2020, so all patients take the service-log path.) | `stay.js` |
| Visits → Stay details | Diet: `Mast_Pat_Diet_Grp` → `KMCH_Dietary.Mast_Proc` (start = end date in practice, so dates are not shown). Blood transfusion: no blood-bank issue module is in use, so units are the net quantity of blood components charged under `IP_Service_Log` header 3568 (red cells, platelets, FFP, cryo, SDP, whole blood; tests excluded). Insurance: `Patient_Corporate_Entry` → `Mast_Corporate` of type INSURANCE only (CORPORATE is mostly internal price lists), plus `IP_Bill_Header.iCorp_App_Amount` when `iCorp_App_Type = 0`. Claim status (submitted/approved/settled) is not recorded in the HIS: `ASTIL_Insurance` is empty and pre-auth/claim fields are never filled | `stay.js` |
| Bills → Pharmacy | `PatMeds_Issue` (`bActive = 1`): paid OP counter bills (`bIssue_Type = 3`, `iBilled_Amt > 0`) and all issues during a stay (`iIP_id > 0`). Counter line amount = qty × `iMRP` (equals `iBilled_Amt` on 300/300 sampled bills); `iActual_MRP` gives the MRP and concession. Stay line amount = qty × `iActual_MRP`: stay issues often have `iMRP = 0` on some lines, but the stay's final bill charges them at full MRP (IP_Service_Log pharmacy group `iGroup_Id = 9` = Σ qty × `iActual_MRP` on 52/52 finalised stays), so they are never shown as free. Active returns subtracted. Ward requests are `EMR_Pres` rows with `iIP_id` (nurse = `iUser_id`, bed = `iReqfrm_Bed_id`), issued via `PatMeds_Issue.iEMR_Pres_id` | `pharmacy.js` (`listPharmacyBills`) |
| Discharge (list) | `Mast_Dis_Summary` joined through `Mast_IP_Admission.iPat_id`, because `Mast_Dis_Summary.iPat_id` is often empty | `discharge.js` |
| Bills | OP bills: `KMCH_Billing.Bill_Header` / `Bill_Dtl`. IP final bills: `IP_Bill_Header` / `IP_Bill_Dtl`. Line names come from `Mast_Service` and `Mast_Header`. How each bill was settled comes from `Bill_Rept` (see Payments): paid = `iBill_Amt`; on IP bills `iRept_Amt − iBill_Amt` is the deposit adjusted (reconciles with `Advance_Payment`); insurance/scheme = `iCorp_App_Amount` when `iCorp_App_Type = 0`, the whole bill when an OP bill has `bCorp_Patient = 1`, else what the scheme paid. EFT receipts on a scheme's bill (OP: flagged, or an OP authorisation for that visit or day; IP: corporate amount or an insurance authorisation for the stay) are the scheme's payment and are left out of "paid", the deposit sum and the Payments list (`SCHEME_PAYMENT`) | `billing.js` |
| Payments | All receipts are in `Bill_Rept` (`IP_Bill_Rept` is empty). **`bBill_Type` 1 = OP (`Bill_Header`), 0 = IP (`IP_Bill_Header`); the two header tables' ids overlap, so every receipt join must include the type** (an untyped join matched ~67,000 IP receipts to other patients' OP bills; fixed and covered by a test). `bAdv` 0 = bill payment, 2 = online (EFT) bill payment, 1 = deposit receipt. Only money actually received is listed (`iBill_Amt` > 0). Deposits from `Advance_Payment`, linked to their stay and to the stay's final bill, with unused balance (`iBal_Amt`) and refunds (`deposit_refund` / `Deposit_Refund_Dtl`, active, not cancelled). Paid pharmacy counter bills from `KMCH_Pharmacy.Bill_Rept` → `PatMeds_Issue` (`iRept_Amt` > 0). Payment mode from `Bill_Rept_Dtl` (split payments list each mode), else the receipt's own, names from `Mast_PaymentMode` | `billing.js` |
| Insurance | `KMCH_Billing.Patient_Corporate_Entry` → `Mast_Corporate` of type INSURANCE, active and not deleted (54k rows; 15k insurance). Filled: scheme, reference no. `cCorp_Ref_No` (98%; per-visit authorisation number for CMCHIS/MDIndia, member number for ESI), validity `DVALID_FROM`–`dValid_Date` (the OP day or the stay), amount approved `iApp_Amount` (`iApp_Type` 0 = ₹, 1 = %; under ₹1 is a placeholder). Policy, membership, approval and claim numbers are almost never filled; `IP_TPA_*`, `RCM_Insurance_*`, `Insurance_Eligibility_*`, `Mast_Pat_Insurance` are empty. OP rows are one per scheme per day, matched to that day's scheme bills **by date** (older authorisations are often linked to the previous OP registration); stays by `iIP_id`. Billed to scheme: OP bills with `bCorp_Patient = 1` (or unflagged bills the scheme paid), IP `iCorp_App_Amount` (type 0). **The scheme's payment to the hospital is an EFT receipt** on those bills (~2 months later, 90% of the bill + a separate `bAdv = 2` receipt for the 10% TDS with no `Bill_Rept_Dtl` rows, so its mode is on `Bill_Rept.ipay_mode_id`). Status: Paid by scheme (≥85% received), Partly paid, Awaiting scheme payment | `insurance.js` |
| AI Health Insights | Lab values: released numeric results of final tests in the last 24 months (as the trend chart), with the lab's critical limits `Mast_Proc_Bio_template.iCritical_Low_Val`/`iCritical_High_Val` (varchar, 0 = none). Vitals: `Pat_Record_Param` → `Pat_Record_Param_Dtl` (BP, pulse, weight, height, SpO2; `cCBG` never filled; implausible values dropped). Medicines: EMR prescriptions with generics `KMCH_Pharmacy.Drug_Brand_Generic` → `Drug_Generic` (group 1 = drug), only `Drug_Brand.iIsDrug = 1` (ward prescriptions also carry dialysers, gloves, sutures), no IV fluids; OP and discharge prescriptions count as home medicines. Diagnoses: `Primary_ICD_Code` (IP) / `Primary_ICD_Code_OP` → `ICD_10_CM` (coded from 2025, ~1 in 4 stays). Past checkups and antenatal packages: `KMCH_Billing.Bill_Package_Dtl` → `Mast_Package`. Package list and prices: `server/src/insights/mhc-packages.json` from the MHC department (the HIS package master mixes corporate, staff, antenatal and IVF packages). Empty, not used: appointments, review lists, tokens, doctor schedules, vaccinations, health cards | `insights/` |
| Stay documents | Report service (`/api/reports?ipnumber=…`): lab investigation chart and discharge summary PDFs. The admission's owner is checked in `Mast_IP_Admission` first | `server/src/reports/client.js` |

## Status rules

**Lab.** `Task_List_Dtl` has one row per test component (a CBC has about 20 rows), so the portal counts
components per ordered test. `bLabDigitalSign` 1 = final signature, 2 = provisional (the vendor's result view prints
"PROVISIONAL REPORT"); a test whose components are all approved but any is provisionally signed shows
**Provisional report** (viewable, with a note), not "Report ready":
- **Report ready**: `EMR_Order_Dtl.bProc_Status = 4` (dispatched), or every component is approved
  (`bApproved = 1`, `bProc_Status > 2`) and digitally signed (`bLabDigitalSign` 1, 2 or 3).
- **Partly ready**: some components are approved.
- **Awaiting approval**: `bProc_Status ≥ 2`.
- **In process**: specimen collected, or `bProc_Status = 1`.
- **Sample pending**: anything else.
- **Cancelled**: the cancel request was approved.

**Radiology.** Based on `KMCH_Radiology.Task_List_Dtl.bProc_Status`:
- **Report ready**: 4 (dispatched) or 3 (approved).
- **Awaiting approval**: 2 (entered).
- **Pending**: front-office approval is outstanding.
- **In process**: anything else.

These rules come from `KMCH_EMR..EMRDashboardExistingOrderList_bnew_mapps`. The lab and radiology owners should
still confirm them before go-live.

## Findings

- `Doc_Appointment` has 1 row: the HIS does not record appointments. The portal's "Book appointment" links open
  the hospital's booking site instead (`VITE_APPOINTMENT_URL`, see `client/.env.example`).
- About 126 UHIDs are duplicated in `Mast_Patient`. Login refuses an ambiguous UHID rather than guess the patient.
- Some placeholder rows have `iReg_No = '-1'`. They cannot be used to log in (the UHID must be digits only).
- About a third of OP visits store `Mast_OP_Admission.iDept_id = 0` instead of NULL. The portal treats 0 as not
  set and uses the doctor's department (`Mast_Doctor.iDept_id`), as the vendor portal procedure does.
- `Mast_Patient.iAge` is often 0. The portal works out the age from `dDob`.
- HIS timestamps are IST with no timezone. The portal shows them as stored and never converts them.
- In the sample stay checked, the IP bill's payable amount equalled the sum of `Advance_Payment` and
  `IP_Bill_Rept` was empty: IP payments mostly arrive as advances. Finance should confirm this pattern.
- **Lab query performance.** Summarising `Task_List_Dtl` inside the main lab query (`OUTER APPLY`) made SQL
  Server scan the whole table for some patients: over 20 s, so the request timed out. The summary now runs as
  a separate query on a literal list of test IDs, which always uses `IX_iEMR_Order_Dtl_id`. Short histories
  take about 0.1 s. The longest history found (1,354 tests) takes about 5 s, spent on key lookups because that
  index does not include the status columns. A covering index would remove this, but only the vendor can add it:
  `Task_List_Dtl (iEMR_Order_Dtl_id) INCLUDE (bApproved, bProc_Status, bLabDigitalSign, dDigital_Approve_dt,
  dReport_Dispatch_dt)`. The portal keeps each patient's lab list in server memory for 2 minutes, and the home
  page loads lab numbers separately so the rest of the page does not wait.
- An HTTP 500 from the HIS endpoint means a SQL error. The portal reports it as "temporarily unavailable" and never as "no records".
- **Scan reports are not in the HIS database.** `KMCH_Radiology.Proc_Result` is empty and no other radiology
  table holds report text. They come from **PACS Connect** (`docs/PACS_Connect_Reports_API_Documentation.pdf`,
  `server/src/pacs/client.js`): `GET /api/reports?uhid=` lists studies by the session's UHID. Only the PDF is the
  final report (hospital rule, confirmed again 23 Nov 2026): a study with `report.hasFinalPdf = true` is "Report
  ready". A `FINAL` study (`report.isFinal`) with only a Word file (`FINAL_DOC`, old binary `.doc`) is "Report
  viewing unavailable": its file is never opened. In a November 2026 sample this was about three quarters of
  X-ray reports (PACS cannot give them as PDF: `?format=pdf` answers 404), so most X-rays only become viewable
  once radiology saves a PDF. `NEW` and `READ` (draft) studies are "In progress". The HIS never marks radiology
  orders as reported (`Task_List_Dtl.bProc_Status` stays 0). Home's "Reports awaiting
  completion" lists lab tests not yet final (not cancelled) and "In progress" scans from the last 30 days. Study IDs are
  DICOM UIDs or, for about a third of studies, PACS's own plain number. A report is opened with `/file?format=pdf` (inline, never
  `/download`) after the study's UHID is checked against the session.
- **Report service first request.** The report service builds a stay's PDFs on the first request for that stay
  (20-30 s); later requests take under 0.5 s. The portal asks for the patient's recent discharged stays in the
  background at sign-in, keeps answers for 10 minutes, and waits up to 60 s (`REPORTS_TIMEOUT_MS`).
- Not covered yet: pharmacy counter bills (`KMCH_Pharmacy`), and report documents for OP lab tests and radiology.
  The report service currently returns PDFs for IP stays only.

## Patient photo

- Source: `kmch_frontoffice.Mast_Patient_IDProof` (`ipat_id` = `Mast_Patient.iPat_id`), rows with `bPatient_Photo = 1` and `bActive = 1`, latest `dCreate_dt`. Other rows in that table are ID proof scans and are never read.
- About 1,600 patients (Nov 2026), 1,605 of 1,606 with an ABHA ID: the photo comes from the ABHA profile at registration. 160×200 JPEG, about 7 KB.
- `pPatIDImage` holds the picture as image bytes, as base64 text ("/9j/…") or as a data URL; the HIS proxy base64-encodes the column on top. `photoBytes()` unwraps all three and accepts only JPEG/PNG (one stored row is unreadable and shows initials).
- Not used: `Mast_ABHAID.cprofilePhoto` and `Mast_ABDM_RawData.cProfilePhoto` (empty), `Patient_image_capture` (2 rows).
