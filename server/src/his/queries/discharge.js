import { hisQuery } from '../client.js';
import { patScope, byPatient, onePatient } from '../sql.js';

// Hospital rule (30 Nov 2026): once the patient is discharged (Mast_IP_Admission.dDisCharge_Dt) the discharge
// summary is final and is shown; before that it is a draft and is not. HIS almost never sets its signed flag
// (bSign), so signing is not part of the rule. Applies to the report service PDF and to the copy alike.
// Pure: is the summary of this stay ({ dischargedOn }, see getOwnedStay) final?
export function summaryIsFinal(stay) {
  return Boolean(stay && String(stay.dischargedOn ?? '').trim());
}

// Discharge summaries for one patient. Mast_Dis_Summary.iPat_id is not
// reliably filled, so ownership is resolved through Mast_IP_Admission.iPat_id.
// Only the existence/sign state is listed here; the document itself comes
// from the finalized-report application.
export async function listDischargeSummaries(patId) {
  const scope = onePatient(patId);
  return (await dischargeSummariesByPatient(scope)).get(scope.patId) ?? [];
}

// Every patient in the scope: patId -> discharge summaries (existence and sign state).
export async function dischargeSummariesByPatient(scope) {
  const rows = await hisQuery(
    `Use kmch_frontoffice;
     select i.iPat_id as patId, ds.iDisChrg_id as summaryId, ds.iIP_id as ipId, i.iIP_Reg_No as ipNo,
            i.dIP_dt as admittedOn, isnull(ds.dDisChrg_dt, i.dDisCharge_Dt) as dischargedOn,
            ds.bSign as signed, ds.dSign_Dt as signedOn, i.dDisCharge_Dt as stayDischargedOn,
            d.cDocName as doctor, dp.cDept_Name as department
     from Mast_IP_Admission i
     join Mast_Dis_Summary ds on ds.iIP_id = i.iIP_id and ds.bActive = 1
     left join Mast_Doctor d on d.iDoc_id = isnull(ds.iDis_Doc_id, i.iAdmit_Doc_id)
     left join Mast_Dept dp on dp.iDept_id = isnull(i.iDept_id, d.iDept_id)
     where ${patScope(scope, 'i.iPat_id')} and i.bActive = 1
     order by i.dIP_dt desc`,
    { label: 'listDischargeSummaries' },
  );
  return byPatient(rows);
}
