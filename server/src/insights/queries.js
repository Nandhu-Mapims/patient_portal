import { hisQuery } from '../his/client.js';
import { sqlInt, patScope, byPatient, onePatient } from '../his/sql.js';
import { toResultRow, criticalLimit } from '../his/queries/labResults.js';

// HIS reads for AI Health Insights. All read-only and always for the signed-in patient. Only the facts
// the analysis needs are selected: no doctor names, lab numbers, bill numbers or free-text notes.

const CHUNK = 400;
const chunks = (ids) => {
  const out = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(ids.slice(i, i + CHUNK));
  return out;
};

// Released numeric lab values of the patient's final tests since a date, with the lab's own
// critical limits (Mast_Proc_Bio_template.iCritical_Low_Val / iCritical_High_Val, varchar; 0 = none).
// `tests` is the patient's cached lab list (listLabTests): the patient filter was applied there.
// Same release rule as the result sheet and the trend chart (labResults.js).
export async function recentLabValues(tests, sinceDay, maxTests = 400) {
  const inWindow = testsInWindow(tests, sinceDay, maxTests);
  if (!inWindow.length) return [];
  const byItem = new Map(inWindow.map((t) => [t.itemId, t]));

  const tasks = [];
  for (const part of chunks([...byItem.keys()].map(sqlInt))) {
    tasks.push(...await hisQuery(
      `Use KMCH_Lab;
       select t.iTask_list_Dtl_id as taskId, t.iEMR_Order_Dtl_id as itemId, t.bApproved as approved,
              t.bProc_Status as taskStatus, t.bLabDigitalSign as signed, t.dDigital_Approve_dt as approvedOn
       from dbo.Task_List_Dtl t
       where t.iEMR_Order_Dtl_id in (${part.join(', ')})`,
      { label: 'insightLabTasks' },
    ));
  }
  const released = tasks.filter((t) => t.approved === 1 && t.taskStatus > 2
    && ([1, 2, 3].includes(t.signed) || byItem.get(t.itemId)?.procStatus === 4));
  if (!released.length) return [];
  const taskById = new Map(released.map((t) => [t.taskId, t]));

  const rows = [];
  for (const part of chunks(released.map((t) => sqlInt(t.taskId)))) {
    rows.push(...await hisQuery(
      `Use KMCH_Lab;
       select r.iTask_List_Dtl_id as taskId, r.iProc_Result_id as resultId, bt.iProc_id as paramId,
              bt.cProc_Descriptive as label, cmp.cProc_Name as componentName, bt.bDescriptive as descriptive,
              r.iResult_val as value, r.cResult_Descriptive as text, r.cNumericResult_Prefix as prefix,
              r.iProc_Low_Val as low, r.iProc_High_Val as high, bt.iLow_Val as tmplLow, bt.iHigh_Val as tmplHigh,
              isnull(nullif(ltrim(rtrim(r.cUOM)), ''), u.cUOM) as unit,
              bt.bDisplayRef_Range as showRangeText, bt.cDisplayRef_Range as rangeText,
              bt.iCritical_Low_Val as critLow, bt.iCritical_High_Val as critHigh
       from dbo.Proc_Result r
       join dbo.Mast_Proc_Bio_template bt on bt.iProc_Template_id = r.iProc_Template_id and bt.bActive = 1
       left join dbo.Mast_Proc cmp on cmp.iProc_id = bt.iProc_id
       left join dbo.UOM u on u.iUom_id = bt.iVal_UOM_id and u.bActive = 1
       where r.iTask_List_Dtl_id in (${part.join(', ')}) and r.bActive = 1`,
      { label: 'insightLabValues' },
    ));
  }

  const out = [];
  for (const raw of rows) {
    const row = toResultRow(raw);
    if (row.paramId == null) continue; // descriptive or not a number
    const task = taskById.get(raw.taskId);
    const test = byItem.get(task?.itemId);
    out.push({
      resultId: raw.resultId,
      paramId: row.paramId,
      name: row.name,
      testName: test?.testName || null,
      date: task?.approvedOn || test?.orderDate || null,
      value: Number(String(raw.value).trim()),
      display: row.value,
      unit: row.unit,
      range: row.range,
      flag: row.flag,
      critLow: criticalLimit(raw.critLow),
      critHigh: criticalLimit(raw.critHigh),
    });
  }
  return out.sort(newestResultFirst).map(({ resultId, ...v }) => v);
}

// A fixed order for lab values, the same from HIS and from the copy: the latest result row first.
export const newestResultFirst = (a, b) => Number(b.resultId) - Number(a.resultId);

// Which tests the analysis looks at: final ones in the window, newest first, at most maxTests. Pure.
export function testsInWindow(tests, sinceDay, maxTests = 400) {
  return tests.filter((t) => t.final && String(t.orderDate || '').slice(0, 10) >= sinceDay).slice(0, maxTests);
}

// Each query below runs for one patient (the page) or a range of patients (the sync worker, which keeps the rows
// in the portal's copy): patId -> rows, in a fixed order.

// Nursing vitals (OP triage and ward): BP, pulse, weight, height, SpO2. Blood sugar (cCBG) is never filled.
export async function listVitals(patId, sinceDay) {
  const scope = onePatient(patId);
  return (await vitalsByPatient(scope, sinceDay)).get(scope.patId) ?? [];
}
export async function vitalsByPatient(scope, sinceDay) {
  return byPatient(await hisQuery(
    `Use KMCH_FrontOffice;
     select h.iPat_id as patId, d.dRecParam_Dt as date, d.iBPS as systolic, d.iBPD as diastolic, d.cPR as pulse,
            d.cWeight as weight, d.cHeight as height, d.cSPO as spo2, h.iIP_Id as ipId
     from Pat_Record_Param h
     join Pat_Record_Param_Dtl d on d.iPat_RecParam_Id = h.iPat_RecParam_Id and d.bActive = 1
     where ${patScope(scope, 'h.iPat_id')} and d.dRecParam_Dt >= '${day(sinceDay)}'
     order by d.dRecParam_Dt desc, d.iPat_RecParam_Dtl_Id desc`,
    { label: 'insightVitals' },
  ));
}

// Prescribed medicines with their generic names (KMCH_Pharmacy Drug_Brand_Generic -> Drug_Generic; a
// combination brand has several). Same filters as the Medicines page (prescriptions.js), and medicines
// only: ward prescriptions also carry consumables (dialysers, gloves, sutures, cannulas), which the
// pharmacy master marks iIsDrug = 0; IV fluids (Drug_Type 15, 59) are left out too.
// ipId / dischargeMeds tell medicines given during a stay from those taken at home.
export async function listMedicineGenerics(patId, sinceDay) {
  const scope = onePatient(patId);
  return (await medicineGenericsByPatient(scope, sinceDay)).get(scope.patId) ?? [];
}
export async function medicineGenericsByPatient(scope, sinceDay) {
  return byPatient(await hisQuery(
    `Use kmch_frontoffice;
     select em.iPat_id as patId, ep.iEMR_Pres_id as presId, ep.dEMR_Pres_dt as date, ep.iIP_id as ipId, ep.iIsDischargeMeds as dischargeMeds,
            db.iDrug_Brand_id as brandId, db.cDrug_Brand as brand, emd.iDays_Prescribe as days,
            case when g.iDrug_Grp_id = 1 then g.cDrug_Generic end as generic
     from Emr_Meds em
     join Emr_Meds_Dtl emd on emd.iEMR_Meds_id = em.iEMR_Meds_id and emd.bActive = 1
     join EMR_Pres ep on ep.iEMR_Pres_id = emd.iEMR_Pres_id
     join KMCH_Pharmacy.dbo.Drug_Brand db on db.iDrug_Brand_id = em.iDrug_Brand_id
     left join KMCH_Pharmacy.dbo.Drug_Brand_Generic bg on bg.iDrug_Brand_id = db.iDrug_Brand_id and bg.bActive = 1
     left join KMCH_Pharmacy.dbo.Drug_Generic g on g.iDrug_Generic_id = bg.iDrug_Generic_id
     where ${patScope(scope, 'em.iPat_id')} and em.bActive = 1
       and db.iEMR_Display = 1 and db.iItem_Type = 0 and db.iIsDrug = 1 and isnull(db.iDrug_Type, 0) not in (15, 59)
       and ep.iIssue_Flag not in (2, 3) and ep.dEMR_Pres_dt >= '${day(sinceDay)}'
     order by ep.dEMR_Pres_dt desc, ep.iEMR_Pres_id desc, emd.iEMR_Pres_Dtl_id, g.iDrug_Generic_id`,
    { label: 'insightMedicines' },
  ));
}

// Diagnosis codes (ICD-10) recorded by medical records for the patient's stays and OP visits.
// Coded from 2025: about 1 in 4 stays, very few OP visits. `ipIds` are the stays to include.
export async function listDiagnosisCodes(patId, ipIds) {
  const scope = onePatient(patId);
  const all = (await diagnosisCodesByPatient(scope)).get(scope.patId);
  return diagnosesForStays(all, ipIds);
}
export async function diagnosisCodesByPatient(scope) {
  const [ip, op] = await Promise.all([
    hisQuery(
      `Use KMCH_FrontOffice;
       select a.iPat_id as patId, p.iIp_id as ipId, c.cICD_10_CM_Code as code, c.cICD_10_CM_Name as name, p.dCreate_Dt as date
       from Mast_IP_Admission a
       join Primary_ICD_Code p on p.iIp_id = a.iIP_id
       join ICD_10_CM c on c.iICD_10_CM_id = p.iICD_10_CM_id
       where ${patScope(scope, 'a.iPat_id')} and p.bActive = 1
       order by p.iPrimary_ICD_Code_id`,
      { label: 'insightIcdIp' },
    ),
    hisQuery(
      `Use KMCH_FrontOffice;
       select p.iPat_id as patId, p.iOP_id as opId, c.cICD_10_CM_Code as code, c.cICD_10_CM_Name as name, p.dCreate_Dt as date
       from Primary_ICD_Code_OP p
       join ICD_10_CM c on c.iICD_10_CM_id = p.iICD_10_CM_id
       where ${patScope(scope, 'p.iPat_id')} and p.bActive = 1
       order by p.iPrimary_ICD_Code_OP_id`,
      { label: 'insightIcdOp' },
    ),
  ]);
  const out = new Map();
  const ipBy = byPatient(ip);
  const opBy = byPatient(op);
  for (const id of new Set([...ipBy.keys(), ...opBy.keys()])) out.set(id, { ip: ipBy.get(id) ?? [], op: opBy.get(id) ?? [] });
  return out;
}
// Pure: the codes of these stays, and every OP code.
export function diagnosesForStays(all, ipIds) {
  const wanted = new Set(ipIds.map(Number));
  return { ip: (all?.ip ?? []).filter((c) => wanted.has(Number(c.ipId))), op: all?.op ?? [] };
}

// Packages the patient was billed for (health checkups, antenatal packages ...), one row per bill.
export async function listBilledPackages(patId) {
  const scope = onePatient(patId);
  return (await billedPackagesByPatient(scope)).get(scope.patId) ?? [];
}
export async function billedPackagesByPatient(scope) {
  return byPatient(await hisQuery(
    `Use KMCH_Billing;
     select distinct h.iPat_Id as patId, h.iBill_Hdr_id as billId, h.dBill_dt as date, mp.cPackage_Name as name
     from Bill_Header h
     join Bill_Package_Dtl d on d.iBill_Hdr_Id = h.iBill_Hdr_id
     join Mast_Package mp on mp.iPackage_id = d.iPackage_Id
     where ${patScope(scope, 'h.iPat_Id')} and h.bActive = 1 and isnull(h.bBill_Cancel, 0) = 0
     order by billId, name`,
    { label: 'insightPackages' },
  ));
}

// Rows with a date on or after a day (the copy may hold a slightly longer window than today's). Pure.
export const sinceDayOnly = (rows, sinceDay) => (rows ?? []).filter((r) => String(r.date ?? '').slice(0, 10) >= sinceDay);

// 'YYYY-MM-DD' only (the value is built by our own code, but checked before it goes into SQL).
function day(v) {
  const s = String(v ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new TypeError('Invalid date for SQL');
  return s;
}
