import { hisQuery } from '../client.js';
import { patScope, byPatient, onePatient } from '../sql.js';

// Radiology studies for one patient (all history). Mirrors the vendor
// procedure's radiology "Orders" section (EMR_Rad_Orders -> KMCH_Radiology.Task_List_Dtl).
export async function listRadiology(patId) {
  const scope = onePatient(patId);
  return (await radiologyByPatient(scope)).get(scope.patId) ?? [];
}

// Every patient in the scope: patId -> scan orders.
export async function radiologyByPatient(scope) {
  const rows = await hisQuery(
    `Use kmch_frontoffice;
     select eo.iPat_id as patId, eo.iEMR_Rad_Order_id as orderId, eo.dEMR_Rad_Order_Dt as orderDate, eo.cEMR_RadNo as radNo,
            eo.iOP_id as opId, eo.iIP_id as ipId,
            isnull(d.cDocName, eo.cDoc_Name) as doctor,
            eod.iEMR_Rad_Order_Dtl_id as itemId, mp.cProc_Name as studyName,
            eod.bProc_Status as procStatus, eod.bFrontOffice_Approval as foApproval,
            eod.dSchedule_dt as scheduledDate,
            erc.bApproved as cancelReq,
            tld.iTask_list_Dtl_id as taskId, tld.bProc_Status as taskStatus,
            tld.dScan_Taken_dt as scanDate, tld.dApprove_time as approvedDate,
            isnull(tld.dFinal_Despatch_Dt, tld.dReport_Despatch) as dispatchDate
     from EMR_Rad_Orders eo
     join EMR_Rad_Order_Dtl eod on eod.iEMR_Rad_Order_id = eo.iEMR_Rad_Order_id
     join KMCH_Radiology.dbo.Mast_Proc mp on mp.iProc_id = eod.iProc_id
     left join Mast_Doctor d on d.iDoc_id = eo.iDoc_id
     outer apply (
       select top 1 c.bApproved from EMR_Rad_Order_Cancel_Req_Dtl c
       where c.iEMR_Rad_Order_Dtl_id = eod.iEMR_Rad_Order_Dtl_id and c.bApproved <> 2
       order by c.bApproved desc
     ) erc
     outer apply (
       select top 1 t.iTask_list_Dtl_id, t.bProc_Status, t.dScan_Taken_dt, t.dApprove_time,
              t.dFinal_Despatch_Dt, t.dReport_Despatch
       from KMCH_Radiology.dbo.Task_List_Dtl t
       where t.iEMR_Rad_Order_Dtl_id = eod.iEMR_Rad_Order_Dtl_id
       order by t.iTask_list_Dtl_id desc
     ) tld
     where ${patScope(scope, 'eo.iPat_id')} and eod.bFrontOffice_Approval < 2
     order by eo.dEMR_Rad_Order_Dt desc, eod.iEMR_Rad_Order_Dtl_id`,
    { label: 'listRadiology' },
  );
  const out = new Map();
  for (const [id, list] of byPatient(rows)) out.set(id, list.map((r) => ({ ...r, ...radStatus(r) })));
  return out;
}

export function radStatus(r) {
  if (r.cancelReq === 1) return { status: 'Cancelled', final: false };
  if (r.foApproval === 0 && r.procStatus === 0) return { status: 'Pending', final: false };
  switch (r.taskStatus) {
    case 4: return { status: 'Report ready', final: true };
    case 3: return { status: 'Report ready', final: true };
    case 2: return { status: 'Awaiting approval', final: false };
    default: return { status: r.scheduledDate && r.procStatus === 0 ? 'Scheduled' : 'In process', final: false };
  }
}
