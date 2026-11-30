import { hisQuery } from '../client.js';
import { sqlInt, patScope, byPatient, onePatient } from '../sql.js';
import { memo } from '../cache.js';

// Long histories take a few seconds (see labTaskSummary), and Home and Reports both need this
// list, so keep it briefly per patient.
const LAB_CACHE_MS = 2 * 60 * 1000;

// Lab tests for one patient (all history), one row per ordered test.
// Join and status rules mirror the vendor procedure
// KMCH_EMR..EMRDashboardExistingOrderList_bnew_mapps (lab "Orders" section).
export function listLabTests(patId) {
  const scope = onePatient(patId);
  return memo(`lab:${scope.patId}`, LAB_CACHE_MS, async () => (await labTestsByPatient(scope)).get(scope.patId) ?? []);
}

// Every patient in the scope: patId -> lab tests with their status.
export async function labTestsByPatient(scope) {
  const rows = await hisQuery(
    `Use kmch_frontoffice;
     select eo.iPat_id as patId, eo.iEMR_Order_id as orderId, eo.dEMR_Order_Dt as orderDate, eo.cEMR_LabNo as labNo,
            eo.iOP_id as opId, eo.iIP_id as ipId,
            isnull(d.cDocName, eo.cDoc_Name) as doctor,
            eod.iEMR_Order_Dtl_id as itemId, mp.cProc_Name as testName,
            pg.cGroup_Name as testGroup,
            eod.bProc_Status as procStatus, eod.bFrontOffice_Approval as foApproval,
            eod.bSpecimen as specimen, eod.dSpecimen_dt as specimenDate,
            ec.bApproved as cancelReq
     from EMR_Orders eo
     join EMR_Order_Dtl eod on eod.iEMR_Order_id = eo.iEMR_Order_id
     join KMCH_Lab.dbo.Mast_Proc mp on mp.iProc_id = eod.iProc_id and mp.iProc_Group_id <> 79
     left join KMCH_Lab.dbo.Proc_Group pg on pg.iProc_Group_id = mp.iProc_Group_id
     left join Mast_Doctor d on d.iDoc_id = eo.iDoc_id
     outer apply (
       select top 1 c.bApproved from EMR_Order_Cancel_Req_Dtl c
       where c.iEMR_Order_Dtl_id = eod.iEMR_Order_Dtl_id and c.bApproved <> 2
       order by c.bApproved desc
     ) ec
     where ${patScope(scope, 'eo.iPat_id')} and eod.bFrontOffice_Approval < 2
     order by eo.dEMR_Order_Dt desc, eod.iEMR_Order_Dtl_id`,
    { label: 'listLabTests' },
  );
  const tasks = await labTaskSummary(rows.map((r) => r.itemId));
  const out = new Map();
  for (const [id, list] of byPatient(rows)) {
    out.set(id, list.map((r) => {
      const merged = { ...r, ...(tasks.get(r.itemId) || { tasks: 0, approved: 0, signed: 0 }) };
      return { ...merged, ...labStatus(merged) };
    }));
  }
  return out;
}

const TASK_CHUNK = 250;
const TASK_PARALLEL = 2; // chunks in flight per request; leaves HIS slots for other patients

// Task_List_Dtl has one row per test component (a CBC has ~20), so it is summarised per ordered test.
// This runs as its own query on a literal list of IDs: when it was an OUTER APPLY inside the main
// query, SQL Server chose a full scan of Task_List_Dtl for some patients (over 20 s, timed out).
// The IN list always seeks IX_iEMR_Order_Dtl_id: ~0.1 s for a short history, ~1.5 s per 250 tests
// (key lookups for the status columns, which the index does not cover).
export async function labTaskSummary(itemIds) {
  const ids = [...new Set(itemIds)].map(sqlInt);
  const chunks = [];
  for (let i = 0; i < ids.length; i += TASK_CHUNK) chunks.push(ids.slice(i, i + TASK_CHUNK).join(', '));
  const byItem = new Map();
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const chunk = chunks[next++];
      const rows = await queryTaskChunk(chunk);
      for (const { itemId, ...summary } of rows) byItem.set(itemId, summary);
    }
  };
  await Promise.all(Array.from({ length: Math.min(TASK_PARALLEL, chunks.length) }, worker));
  return byItem;
}

function queryTaskChunk(chunk) {
  return hisQuery(
      `Use KMCH_Lab;
       select t.iEMR_Order_Dtl_id as itemId, count(*) as tasks,
              sum(case when t.bApproved = 1 and t.bProc_Status > 2 then 1 else 0 end) as approved,
              sum(case when t.bLabDigitalSign in (1, 2, 3) then 1 else 0 end) as signed,
              sum(case when t.bLabDigitalSign = 2 then 1 else 0 end) as provisional,
              max(t.dDigital_Approve_dt) as approvedDate,
              max(t.dReport_Dispatch_dt) as dispatchDate
       from dbo.Task_List_Dtl t
       where t.iEMR_Order_Dtl_id in (${chunk})
       group by t.iEMR_Order_Dtl_id`,
      { label: 'labTaskSummary' },
  );
}

// Patient-facing status. "final" = a finalized report should exist.
export function labStatus(r) {
  const s = r.procStatus;
  const tasks = r.tasks || 0;
  if (r.cancelReq === 1) return { status: 'Cancelled', final: false };
  if (s === 4) return { status: 'Report ready', final: true };
  if (tasks > 0 && r.approved === tasks && r.signed === tasks) {
    // bLabDigitalSign 2 = provisional signature: the vendor's result view labels it "PROVISIONAL REPORT".
    // Viewable, but not called final (it can still change, e.g. a culture awaiting its final read).
    if (r.provisional > 0) return { status: 'Provisional report', final: false };
    return { status: 'Report ready', final: true };
  }
  if (r.approved > 0) return { status: 'Partly ready', final: false };
  if (s >= 2) return { status: 'Awaiting approval', final: false };
  if (s === 1 || r.specimen === 1) return { status: 'In process', final: false };
  return { status: 'Sample pending', final: false };
}
