import { hisQuery } from '../client.js';
import { patScope, byPatient, onePatient } from '../sql.js';

// Medicines prescribed in the EMR, grouped by prescription (EMR_Pres).
// Joins mirror the vendor procedure's "Medicine" section
// (Emr_Meds -> Emr_Meds_Dtl -> Emr_Pres, names from KMCH_Pharmacy.Drug_Brand).
export async function listPrescriptions(patId) {
  const scope = onePatient(patId);
  return (await prescriptionsByPatient(scope)).get(scope.patId) ?? [];
}

// Every patient in the scope (one patient, or an iPat_id range for the sync worker): patId -> prescriptions.
export async function prescriptionsByPatient(scope) {
  const rows = await hisQuery(
    `Use kmch_frontoffice;
     select em.iPat_id as patId, ep.iEMR_Pres_id as presId, ep.iEMR_Pres_no as presNo, ep.dEMR_Pres_dt as date,
            ep.iOP_id as opId, ep.iIP_id as ipId, ep.iIsDischargeMeds as dischargeMeds,
            ep.iReview_Days as reviewDays, ep.dReview_dt as reviewDate,
            d.cDocName as doctor,
            emd.iEMR_Pres_Dtl_id as lineId,
            db.cDrug_Brand as medicine, db.cStrength as strength, um.cUOM as strengthUnit,
            dt.cDrug_Type as form,
            emd.iMnDosage as morning, emd.iAfDosage as afternoon,
            emd.iEvDosage as evening, emd.iNtDosage as night,
            emd.iDosage_Qty as doseQty, du.cUOM as doseUnit,
            df.cDrug_Freq as frequency, emd.iDays_Prescribe as days, emd.iQty as qty,
            em.bPRN as asNeeded, em.cRemarks as instructions
     from Emr_Meds em
     join Emr_Meds_Dtl emd on emd.iEMR_Meds_id = em.iEMR_Meds_id and emd.bActive = 1
     join EMR_Pres ep on ep.iEMR_Pres_id = emd.iEMR_Pres_id
     join KMCH_Pharmacy.dbo.Drug_Brand db on db.iDrug_Brand_id = em.iDrug_Brand_id
     left join KMCH_Pharmacy.dbo.UOM um on um.iUOM = db.iUOM
     left join KMCH_Pharmacy.dbo.UOM du on du.iUOM = emd.iDos_unit_id
     left join KMCH_Pharmacy.dbo.Drug_Freq df on df.iDrug_Freq_id = em.iFreq_id
     left join KMCH_Pharmacy.dbo.Drug_Type dt on dt.iDrug_Type = isnull(em.iDrug_Type_Id, isnull(db.iDrug_Type, 0))
     left join Mast_Doctor d on d.iDoc_id = isnull(ep.iApprove_Doc_id, ep.iDoc_id)
     where ${patScope(scope, 'em.iPat_id')} and em.bActive = 1
       and db.iEMR_Display = 1 and db.iItem_Type = 0
       and ep.iIssue_Flag not in (2, 3)
     order by ep.dEMR_Pres_dt desc, ep.iEMR_Pres_id desc, emd.iEMR_Pres_Dtl_id`,
    { label: 'listPrescriptions' },
  );

  const out = new Map();
  for (const [id, list] of byPatient(rows)) out.set(id, groupPrescriptions(list));
  return out;
}

// Lines -> one entry per prescription, medicines underneath.
function groupPrescriptions(rows) {
  const byPres = new Map();
  for (const r of rows) {
    let pres = byPres.get(r.presId);
    if (!pres) {
      pres = {
        presId: r.presId, presNo: r.presNo, date: r.date, opId: r.opId, ipId: r.ipId,
        dischargeMeds: r.dischargeMeds === 1, reviewDays: r.reviewDays, reviewDate: r.reviewDate,
        doctor: r.doctor, medicines: [],
      };
      byPres.set(r.presId, pres);
    }
    pres.medicines.push({
      lineId: r.lineId, medicine: r.medicine, strength: r.strength, strengthUnit: r.strengthUnit,
      form: r.form, morning: r.morning, afternoon: r.afternoon, evening: r.evening, night: r.night,
      doseQty: r.doseQty, doseUnit: r.doseUnit, frequency: r.frequency, days: r.days, qty: r.qty,
      asNeeded: r.asNeeded === 1, instructions: r.instructions,
    });
  }
  return [...byPres.values()];
}
