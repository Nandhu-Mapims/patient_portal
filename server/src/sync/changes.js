import { hisQuery } from '../his/client.js';
import { sqlInt, CENSUS_PAT_TYPE } from '../his/sql.js';
import { labTaskSummary } from '../his/queries/lab.js';
import { physioStatus } from '../his/queries/physio.js';
import { STORE_MODELS, SyncState } from '../store/models.js';

// Finding which patients' copies are out of date (docs/data-store-plan.md, section 6). HIS is only read.
//
// 1. New rows (scanNewRows): every table below has an increasing identity key, so the rows added since the
//    last scan are `key > watermark`: an index seek, however large the table. Their patients are queued.
//    The first scan only records the watermarks (start the worker before the backfill, so nothing is missed).
// 2. Open items (scanOpenItems): what is still in progress in the copy - lab tests and scans not yet final,
//    stays not discharged, unsigned discharge summaries, physio sessions not completed, planned surgeries -
//    is looked up in HIS by id. Changed ones queue their patient's module. This catches the updates that add
//    no row (a result approved, a patient discharged, a summary signed), which have no usable index.
// Anything else (an edited bill, a corrected profile) is caught by the weekly full refresh.

const FO = 'KMCH_FrontOffice.dbo';
const BILL = 'KMCH_Billing.dbo';
const PH = 'KMCH_Pharmacy.dbo';
const OT = 'KMCH_OT.dbo';
const PT = 'ASTIL_Physiotherapy.dbo';

// key: { table (with its identity key), patients(range) -> SQL selecting patId for rows in the id range, modules }
// `range` is the SQL condition on the table's key, already filled in.
export const NEW_ROWS = {
  patients: { table: `${FO}.Mast_Patient`, pk: 'iPat_id', patients: (r) => `select t.iPat_id as patId from ${FO}.Mast_Patient t where ${r}`, modules: ['all'] },
  opVisits: { table: `${FO}.Mast_OP_Admission`, pk: 'iOP_id', patients: (r) => `select t.iPat_id as patId from ${FO}.Mast_OP_Admission t where ${r}`, modules: ['all'] },
  ipStays: { table: `${FO}.Mast_IP_Admission`, pk: 'iIP_id', patients: (r) => `select t.iPat_id as patId from ${FO}.Mast_IP_Admission t where ${r}`, modules: ['all'] },
  labOrders: { table: `${FO}.EMR_Orders`, pk: 'iEMR_Order_id', patients: (r) => `select t.iPat_id as patId from ${FO}.EMR_Orders t where ${r}`, modules: ['lab'] },
  // Tests are also added to orders that already exist, so the order lines are watched, not only the orders.
  labLines: {
    table: `${FO}.EMR_Order_Dtl`, pk: 'iEMR_Order_Dtl_id', modules: ['lab'],
    patients: (r) => `select o.iPat_id as patId from ${FO}.EMR_Order_Dtl t join ${FO}.EMR_Orders o on o.iEMR_Order_id = t.iEMR_Order_id where ${r}`,
  },
  labCancels: {
    table: `${FO}.EMR_Order_Cancel_Req_Dtl`, pk: 'iEMR_Order_Cancel_Req_Dtl_id', modules: ['lab'],
    patients: (r) => `select o.iPat_id as patId from ${FO}.EMR_Order_Cancel_Req_Dtl t
      join ${FO}.EMR_Order_Dtl d on d.iEMR_Order_Dtl_id = t.iEMR_Order_Dtl_id join ${FO}.EMR_Orders o on o.iEMR_Order_id = d.iEMR_Order_id where ${r}`,
  },
  scanOrders: { table: `${FO}.EMR_Rad_Orders`, pk: 'iEMR_Rad_Order_id', patients: (r) => `select t.iPat_id as patId from ${FO}.EMR_Rad_Orders t where ${r}`, modules: ['scans'] },
  scanLines: {
    table: `${FO}.EMR_Rad_Order_Dtl`, pk: 'iEMR_Rad_Order_Dtl_id', modules: ['scans'],
    patients: (r) => `select o.iPat_id as patId from ${FO}.EMR_Rad_Order_Dtl t join ${FO}.EMR_Rad_Orders o on o.iEMR_Rad_Order_id = t.iEMR_Rad_Order_id where ${r}`,
  },
  scanCancels: {
    table: `${FO}.EMR_Rad_Order_Cancel_Req_Dtl`, pk: 'iEMR_Rad_Order_Cancel_Req_Dtl_id', modules: ['scans'],
    patients: (r) => `select o.iPat_id as patId from ${FO}.EMR_Rad_Order_Cancel_Req_Dtl t
      join ${FO}.EMR_Rad_Order_Dtl d on d.iEMR_Rad_Order_Dtl_id = t.iEMR_Rad_Order_Dtl_id join ${FO}.EMR_Rad_Orders o on o.iEMR_Rad_Order_id = d.iEMR_Rad_Order_id where ${r}`,
  },
  prescriptions: { table: `${FO}.Emr_Meds`, pk: 'iEMR_Meds_id', patients: (r) => `select t.iPat_id as patId from ${FO}.Emr_Meds t where ${r}`, modules: ['medicines', 'insights'] },
  opBills: { table: `${BILL}.Bill_Header`, pk: 'iBill_Hdr_id', patients: (r) => `select t.iPat_Id as patId from ${BILL}.Bill_Header t where ${r}`, modules: ['bills', 'insurance', 'physio', 'insights'] },
  ipBills: { table: `${BILL}.IP_Bill_Header`, pk: 'iBill_Hdr_id', patients: (r) => `select t.iPat_Id as patId from ${BILL}.IP_Bill_Header t where ${r}`, modules: ['bills', 'insurance', 'stays'] },
  receipts: {
    table: `${BILL}.Bill_Rept`, pk: 'iRept_id', modules: ['bills', 'insurance'],
    patients: (r) => `select h.iPat_Id as patId from ${BILL}.Bill_Rept t join ${BILL}.Bill_Header h on h.iBill_Hdr_id = t.iBill_Hdr_id and t.bBill_Type = 1 where ${r}
      union select h.iPat_Id from ${BILL}.Bill_Rept t join ${BILL}.IP_Bill_Header h on h.iBill_Hdr_id = t.iBill_Hdr_id and t.bBill_Type = 0 where ${r}
      union select a.iPat_Id from ${BILL}.Bill_Rept t join ${BILL}.Advance_Payment a on a.iAdv_Receipt_Id = t.iAdv_Receipt_Id and t.bAdv = 1 where ${r}`,
  },
  deposits: { table: `${BILL}.Advance_Payment`, pk: 'iAdv_Receipt_Id', patients: (r) => `select t.iPat_Id as patId from ${BILL}.Advance_Payment t where ${r}`, modules: ['bills'] },
  refunds: {
    table: `${BILL}.deposit_refund`, pk: 'iDep_Ref_id', modules: ['bills'],
    patients: (r) => `select a.iPat_Id as patId from ${BILL}.deposit_refund t
      join ${BILL}.Deposit_Refund_Dtl d on d.iDep_Ref_id = t.iDep_Ref_id join ${BILL}.Advance_Payment a on a.iAdv_Receipt_Id = d.iAdv_Receipt_id where ${r}`,
  },
  schemes: { table: `${BILL}.Patient_Corporate_Entry`, pk: 'iPat_Corp_id', patients: (r) => `select t.iPat_id as patId from ${BILL}.Patient_Corporate_Entry t where ${r}`, modules: ['insurance', 'bills', 'stays'] },
  pharmacyIssues: { table: `${PH}.PatMeds_Issue`, pk: 'iPatMeds_Issue_id', patients: (r) => `select t.iPat_id as patId from ${PH}.PatMeds_Issue t where ${r}`, modules: ['medicines', 'pharmacyBills'] },
  pharmacyReceipts: {
    table: `${PH}.Bill_Rept`, pk: 'iRept_id', modules: ['bills'],
    patients: (r) => `select i.iPat_id as patId from ${PH}.Bill_Rept t join ${PH}.PatMeds_Issue i on i.iPatMeds_Issue_id = t.iPatMeds_Issue_id where ${r}`,
  },
  pharmacyReturns: {
    table: `${PH}.Sales_Return`, pk: 'iSales_Return_id', modules: ['medicines', 'pharmacyBills'],
    patients: (r) => `select i.iPat_id as patId from ${PH}.Sales_Return t
      join ${PH}.Sales_Return_Dtl rd on rd.iSales_Return_id = t.iSales_Return_id
      join ${PH}.PatMeds_Issue_Dtl pd on pd.iPatMeds_Issue_dtl_id = rd.iPatMeds_Issue_dtl_id
      join ${PH}.PatMeds_Issue i on i.iPatMeds_Issue_id = pd.iPatMeds_Issue_id where ${r}`,
  },
  otBookings: { table: `${OT}.Pat_OT_Booking`, pk: 'iPat_OT_Booking_id', patients: (r) => `select t.iPat_id as patId from ${OT}.Pat_OT_Booking t where ${r}`, modules: ['surgeries'] },
  otJobs: {
    table: `${OT}.Pat_OT_Job`, pk: 'iPat_OT_Job_id', modules: ['surgeries'],
    patients: (r) => `select b.iPat_id as patId from ${OT}.Pat_OT_Job t join ${OT}.Pat_OT_Booking b on b.iPat_OT_Booking_id = t.iPat_OT_Booking_id where ${r}`,
  },
  physio: { table: `${PT}.Physio_Order`, pk: 'iPhysio_Order_id', patients: (r) => `select t.iPat_id as patId from ${PT}.Physio_Order t where ${r}`, modules: ['physio'] },
  physioCancels: {
    table: `${PT}.Physio_Order_Cancel`, pk: 'iPhysio_Order_Cancel_id', modules: ['physio'],
    patients: (r) => `select o.iPat_id as patId from ${PT}.Physio_Order_Cancel t join ${PT}.Physio_Order o on o.iPhysio_Order_id = t.iPhysio_Order_id where ${r}`,
  },
  photos: { table: `${FO}.Mast_Patient_IDProof`, pk: 'iMast_Patient_IDProof_Id', patients: (r) => `select t.ipat_id as patId from ${FO}.Mast_Patient_IDProof t where ${r}`, modules: ['photos'] },
  // AI Health Insights rows.
  vitals: {
    table: `${FO}.Pat_Record_Param_Dtl`, pk: 'iPat_RecParam_Dtl_Id', modules: ['insights'],
    patients: (r) => `select h.iPat_id as patId from ${FO}.Pat_Record_Param_Dtl t join ${FO}.Pat_Record_Param h on h.iPat_RecParam_Id = t.iPat_RecParam_Id where ${r}`,
  },
  stayDiagnoses: {
    table: `${FO}.Primary_ICD_Code`, pk: 'iPrimary_ICD_Code_id', modules: ['insights'],
    patients: (r) => `select i.iPat_id as patId from ${FO}.Primary_ICD_Code t join ${FO}.Mast_IP_Admission i on i.iIP_id = t.iIp_id where ${r}`,
  },
  visitDiagnoses: { table: `${FO}.Primary_ICD_Code_OP`, pk: 'iPrimary_ICD_Code_OP_id', patients: (r) => `select t.iPat_id as patId from ${FO}.Primary_ICD_Code_OP t where ${r}`, modules: ['insights'] },
  billedPackages: {
    table: `${BILL}.Bill_Package_Dtl`, pk: 'iBill_Package_Id', modules: ['insights'],
    patients: (r) => `select h.iPat_Id as patId from ${BILL}.Bill_Package_Dtl t join ${BILL}.Bill_Header h on h.iBill_Hdr_id = t.iBill_Hdr_Id where ${r}`,
  },
  // Every save of a summary adds a log row, so an edit after discharge reaches the copy, whatever its age.
  summaryEdits: {
    table: `${FO}.Mast_Dis_summary_log`, pk: 'iDisSummary_Log_Id', modules: ['discharge'],
    patients: (r) => `select i.iPat_id as patId from ${FO}.Mast_Dis_summary_log t
      join ${FO}.Mast_Dis_Summary s on s.iDisChrg_id = t.iDisChrg_id join ${FO}.Mast_IP_Admission i on i.iIP_id = s.iIP_id where ${r}`,
  },
  summaries: {
    table: `${FO}.Mast_Dis_Summary`, pk: 'iDisChrg_id', modules: ['discharge'],
    patients: (r) => `select i.iPat_id as patId from ${FO}.Mast_Dis_Summary t join ${FO}.Mast_IP_Admission i on i.iIP_id = t.iIP_id where ${r}`,
  },
};

const WATERMARKS = 'changes:watermarks';
const CHUNK = 500;
const chunks = (list, n = CHUNK) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n));

// Pure: merge (patId, modules, reason) hits into queue entries, one per patient ('all' wins).
export function toEntries(hits) {
  const byPat = new Map();
  for (const { patId, modules, reason } of hits) {
    const e = byPat.get(patId) || { patId, modules: new Set(), reasons: new Set() };
    for (const m of modules) e.modules.add(m);
    e.reasons.add(reason);
    byPat.set(patId, e);
  }
  return [...byPat.values()].map((e) => ({
    patId: e.patId,
    modules: e.modules.has('all') ? ['all'] : [...e.modules],
    reason: [...e.reasons].join(','),
  }));
}

// Only real, active patients: drops census entries and deactivated registrations.
export async function realPatients(patIds) {
  const keep = new Set();
  for (const part of chunks([...new Set(patIds)].filter((id) => Number.isSafeInteger(Number(id)) && Number(id) > 0), 1000)) {
    const rows = await hisQuery(
      `select p.iPat_id as patId from ${FO}.Mast_Patient p
       where p.iPat_id in (${part.map(sqlInt).join(', ')}) and p.bActive = 1 and isnull(p.iPat_Type_id, 0) <> ${CENSUS_PAT_TYPE}`,
      { label: 'realPatients' },
    );
    for (const r of rows) keep.add(Number(r.patId));
  }
  return keep;
}

// 1. New rows since the last scan. Returns { hits: [{ patId, modules, reason }], counts, initialised }.
export async function scanNewRows() {
  const state = (await SyncState.findById(WATERMARKS).lean())?.ids || {};
  const next = { ...state };
  const hits = [];
  let initialised = 0;
  for (const [key, def] of Object.entries(NEW_ROWS)) {
    const [{ maxId }] = await hisQuery(`select isnull(max(${def.pk}), 0) as maxId from ${def.table}`, { label: `max ${key}` });
    const last = state[key];
    if (last == null) { next[key] = Number(maxId); initialised++; continue; }
    if (Number(maxId) <= Number(last)) continue;
    const range = `t.${def.pk} > ${sqlInt(last)} and t.${def.pk} <= ${sqlInt(maxId)}`;
    const rows = await hisQuery(def.patients(range), { label: `new ${key}` });
    for (const r of rows) if (r.patId) hits.push({ patId: Number(r.patId), modules: def.modules, reason: key });
    next[key] = Number(maxId);
  }
  const real = await realPatients(hits.map((h) => h.patId));
  await SyncState.updateOne({ _id: WATERMARKS }, { $set: { ids: next, updatedAt: new Date() } }, { upsert: true });
  const kept = hits.filter((h) => real.has(h.patId));
  return { hits: kept, counts: countByReason(kept), initialised };
}

// Pure: new rows per table, after Zpatients and inactive registrations are dropped.
export function countByReason(hits) {
  const counts = {};
  for (const h of hits) counts[h.reason] = (counts[h.reason] || 0) + 1;
  return counts;
}

// --- 2. Open items --------------------------------------------------------------------------------

const daysAgo = (n) => new Date(Date.now() + 5.5 * 3600 * 1000 - n * 86400 * 1000).toISOString().slice(0, 10); // IST date
const OPEN_DAYS = 30;

async function openDocs(collection, filter) {
  return STORE_MODELS[collection].find({ removedAt: null, ...filter }, { patId: 1, data: 1 }).lean();
}

// Pure: which fields differ between the stored object and HIS (both as HIS returns them).
export function differs(stored, fresh, fields) {
  return fields.some((f) => String(stored?.[f] ?? '') !== String(fresh?.[f] ?? ''));
}

const LAB_FIELDS = ['procStatus', 'specimen', 'foApproval', 'cancelReq', 'tasks', 'approved', 'signed', 'provisional', 'approvedDate', 'dispatchDate'];
async function openLab() {
  const docs = await openDocs('labTests', { 'data.final': false, 'data.status': { $ne: 'Cancelled' }, date: { $gte: daysAgo(OPEN_DAYS) } });
  const hits = [];
  for (const part of chunks(docs)) {
    const ids = part.map((d) => sqlInt(d.data.itemId)).join(', ');
    const rows = await hisQuery(
      `select eod.iEMR_Order_Dtl_id as itemId, eod.bProc_Status as procStatus, eod.bSpecimen as specimen,
              eod.bFrontOffice_Approval as foApproval, ec.bApproved as cancelReq
       from ${FO}.EMR_Order_Dtl eod
       outer apply (
         select top 1 c.bApproved from ${FO}.EMR_Order_Cancel_Req_Dtl c
         where c.iEMR_Order_Dtl_id = eod.iEMR_Order_Dtl_id and c.bApproved <> 2
         order by c.bApproved desc
       ) ec
       where eod.iEMR_Order_Dtl_id in (${ids})`,
      { label: 'openLab' },
    );
    const tasks = await labTaskSummary(part.map((d) => d.data.itemId));
    const fresh = new Map(rows.map((r) => [r.itemId, { ...r, ...(tasks.get(r.itemId) || { tasks: 0, approved: 0, signed: 0 }) }]));
    for (const d of part) {
      const f = fresh.get(d.data.itemId);
      if (!f || differs(d.data, f, LAB_FIELDS)) hits.push({ patId: d.patId, modules: ['lab'], reason: 'labStatus' });
    }
  }
  return { checked: docs.length, hits };
}

const SCAN_FIELDS = ['procStatus', 'foApproval', 'scheduledDate', 'cancelReq', 'taskId', 'taskStatus', 'scanDate', 'approvedDate', 'dispatchDate'];
async function openScans() {
  const docs = await openDocs('scanOrders', { 'data.final': false, 'data.status': { $ne: 'Cancelled' }, date: { $gte: daysAgo(OPEN_DAYS) } });
  const hits = [];
  for (const part of chunks(docs)) {
    const rows = await hisQuery(
      `select eod.iEMR_Rad_Order_Dtl_id as itemId, eod.bProc_Status as procStatus, eod.bFrontOffice_Approval as foApproval,
              eod.dSchedule_dt as scheduledDate, erc.bApproved as cancelReq,
              tld.iTask_list_Dtl_id as taskId, tld.bProc_Status as taskStatus, tld.dScan_Taken_dt as scanDate,
              tld.dApprove_time as approvedDate, isnull(tld.dFinal_Despatch_Dt, tld.dReport_Despatch) as dispatchDate
       from ${FO}.EMR_Rad_Order_Dtl eod
       outer apply (
         select top 1 c.bApproved from ${FO}.EMR_Rad_Order_Cancel_Req_Dtl c
         where c.iEMR_Rad_Order_Dtl_id = eod.iEMR_Rad_Order_Dtl_id and c.bApproved <> 2
         order by c.bApproved desc
       ) erc
       outer apply (
         select top 1 t.iTask_list_Dtl_id, t.bProc_Status, t.dScan_Taken_dt, t.dApprove_time, t.dFinal_Despatch_Dt, t.dReport_Despatch
         from KMCH_Radiology.dbo.Task_List_Dtl t
         where t.iEMR_Rad_Order_Dtl_id = eod.iEMR_Rad_Order_Dtl_id
         order by t.iTask_list_Dtl_id desc
       ) tld
       where eod.iEMR_Rad_Order_Dtl_id in (${part.map((d) => sqlInt(d.data.itemId)).join(', ')})`,
      { label: 'openScans' },
    );
    const fresh = new Map(rows.map((r) => [r.itemId, r]));
    for (const d of part) {
      const f = fresh.get(d.data.itemId);
      if (!f || differs(d.data, f, SCAN_FIELDS)) hits.push({ patId: d.patId, modules: ['scans'], reason: 'scanStatus' });
    }
  }
  return { checked: docs.length, hits };
}

// A stay not yet discharged in the copy: discharged (or cancelled) in HIS since. While a patient is in,
// their stay details (diet, transfusions, scheme) change without adding rows the new-row scan watches,
// so they are re-copied on every scan too.
async function openStays() {
  const docs = await openDocs('visits', { 'data.type': 'IP', 'data.dischargeDate': null });
  const hits = docs.map((d) => ({ patId: d.patId, modules: ['stays'], reason: 'inpatient' }));
  for (const part of chunks(docs)) {
    const rows = await hisQuery(
      `select i.iIP_id as id, i.dDisCharge_Dt as dischargeDate, i.bActive as active
       from ${FO}.Mast_IP_Admission i where i.iIP_id in (${part.map((d) => sqlInt(d.data.id)).join(', ')})`,
      { label: 'openStays' },
    );
    const fresh = new Map(rows.map((r) => [r.id, r]));
    for (const d of part) {
      const f = fresh.get(d.data.id);
      if (!f || f.dischargeDate || Number(f.active) !== 1) hits.push({ patId: d.patId, modules: ['all'], reason: 'discharged' });
    }
  }
  // Counted as changed only when discharged; the routine stay-details re-copy is not a change.
  return { checked: docs.length, hits, changed: hits.filter((h) => h.reason === 'discharged') };
}

// Discharge summaries of the last two weeks: withdrawn, or a date corrected in HIS since (the discharge date is
// often fixed after first saving). Edits to the text are caught by the summary log (NEW_ROWS.summaryEdits), and
// the discharge itself by openStays.
async function openSummaries() {
  const docs = await openDocs('dischargeSummaries', { date: { $gte: daysAgo(14) } });
  const hits = [];
  for (const part of chunks(docs)) {
    const rows = await hisQuery(
      `select s.iDisChrg_id as summaryId, s.bSign as signed, s.dSign_Dt as signedOn, s.bActive as active,
              isnull(s.dDisChrg_dt, i.dDisCharge_Dt) as dischargedOn, i.dDisCharge_Dt as stayDischargedOn
       from ${FO}.Mast_Dis_Summary s
       left join ${FO}.Mast_IP_Admission i on i.iIP_id = s.iIP_id
       where s.iDisChrg_id in (${part.map((d) => sqlInt(d.data.summaryId)).join(', ')})`,
      { label: 'openSummaries' },
    );
    const fresh = new Map(rows.map((r) => [r.summaryId, r]));
    for (const d of part) {
      const f = fresh.get(d.data.summaryId);
      if (!f || Number(f.active) !== 1 || differs(d.data, f, ['signed', 'signedOn', 'dischargedOn', 'stayDischargedOn'])) {
        hits.push({ patId: d.patId, modules: ['discharge'], reason: 'summaryChanged' });
      }
    }
  }
  return { checked: docs.length, hits };
}

// Physio sessions in progress in the copy: completed or cancelled in HIS since.
async function openPhysio() {
  const docs = await openDocs('physio', { 'data.status': 'In progress', date: { $gte: daysAgo(90) } });
  const hits = [];
  for (const part of chunks(docs)) {
    const rows = await hisQuery(
      `select po.iPhysio_Order_id as id, po.bStatus as status, c.bApproved as cancelApproved
       from ${PT}.Physio_Order po
       outer apply (select top 1 x.bApproved from ${PT}.Physio_Order_Cancel x
                    where x.iPhysio_Order_id = po.iPhysio_Order_id order by x.iPhysio_Order_Cancel_id desc) c
       where po.iPhysio_Order_id in (${part.map((d) => sqlInt(d.data.id)).join(', ')})`,
      { label: 'openPhysio' },
    );
    const fresh = new Map(rows.map((r) => [r.id, r]));
    for (const d of part) {
      const f = fresh.get(d.data.id);
      if (!f || physioStatus(f).status !== d.data.status) hits.push({ patId: d.patId, modules: ['physio'], reason: 'physioStatus' });
    }
  }
  return { checked: docs.length, hits };
}

// Planned surgeries in the copy: performed, cancelled or past their date in HIS since.
async function openSurgeries() {
  const docs = await openDocs('surgeries', { 'data.status': 'Planned' });
  const hits = [];
  const today = daysAgo(0);
  for (const part of chunks(docs)) {
    const rows = await hisQuery(
      `select b.iPat_OT_Booking_id as id, b.bStatus as status, b.bActive as active, b.dReq_Frm_Dt as date
       from ${OT}.Pat_OT_Booking b where b.iPat_OT_Booking_id in (${part.map((d) => sqlInt(d.data.id)).join(', ')})`,
      { label: 'openSurgeries' },
    );
    const fresh = new Map(rows.map((r) => [r.id, r]));
    for (const d of part) {
      const f = fresh.get(d.data.id);
      const stillPlanned = f && Number(f.status) === -1 && Number(f.active) === 1 && String(f.date).slice(0, 10) >= today
        && String(f.date) === String(d.data.date);
      if (!stillPlanned) hits.push({ patId: d.patId, modules: ['surgeries'], reason: 'surgeryStatus' });
    }
  }
  return { checked: docs.length, hits };
}

export const OPEN_CHECKS = { lab: openLab, scans: openScans, stays: openStays, summaries: openSummaries, physio: openPhysio, surgeries: openSurgeries };

// 2. Every open-item check. Returns { hits, counts: { check: { checked, changed } } }.
export async function scanOpenItems() {
  const hits = [];
  const counts = {};
  for (const [name, check] of Object.entries(OPEN_CHECKS)) {
    const r = await check();
    counts[name] = { checked: r.checked, changed: new Set((r.changed ?? r.hits).map((h) => h.patId)).size };
    hits.push(...r.hits);
  }
  return { hits, counts };
}

// Patients found by one scan are queued once more on the next: parts of a record can arrive after its first
// row (a bill's lines after the bill, a visit's details after the visit), and the second copy picks them up.
const SETTLE = 'changes:settle';
export async function settleHits(currentHits) {
  const prev = (await SyncState.findById(SETTLE).lean())?.hits || [];
  const fresh = currentHits.map(({ patId, modules }) => ({ patId, modules }));
  await SyncState.updateOne({ _id: SETTLE }, { $set: { hits: fresh, updatedAt: new Date() } }, { upsert: true });
  return prev.map((h) => ({ ...h, reason: 'settle' }));
}

// The latest registrations are often corrected in the first hours (address, PIN code, relation). Re-copying
// the profiles of the newest RECENT_PATIENTS ids on every scan is one range query; unchanged ones are skipped.
export const RECENT_PATIENTS = 3000;
export function recentPatientsScope(maxPatId) {
  return { fromPatId: Math.max(1, maxPatId - RECENT_PATIENTS + 1), toPatId: maxPatId };
}
