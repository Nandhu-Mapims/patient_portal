import { hisQuery } from '../client.js';
import { patScope, byPatient, onePatient } from '../sql.js';

// Medicines given free of cost at the OP pharmacy counters (MAPIMS OP Pharmacy, Prime Clinic,
// Uthiramerur and the IP pharmacy's OP counter).
//
// Source: KMCH_Pharmacy.PatMeds_Issue. Counter (OP) issues have bIssue_Type = 3 and no OP/IP visit
// link; a free issue is billed at zero (the counter applies a 100% concession). Joins mirror the
// vendor procedure vPharm_PatientHistory: issue -> lines -> batch stock -> Drug_Brand, doctor from
// PatMeds_Issue_Addr. Cancelled issues (bActive = 0) are left out, and quantities returned to the
// pharmacy (Sales_Return, active only) are subtracted; a fully returned line is dropped.
// The counter does not record dose or frequency: those are on the doctor's prescription.
// On a free line iMRP is 0; iActual_MRP keeps the printed MRP, used for the "worth" figure.
export async function listFreeMedicines(patId) {
  const scope = onePatient(patId);
  return (await freeMedicinesByPatient(scope)).get(scope.patId) ?? [];
}

// Every patient in the scope: patId -> free counter issues.
export async function freeMedicinesByPatient(scope) {
  const rows = await hisQuery(
    `Use KMCH_Pharmacy;
     select i.iPat_id as patId, i.iPatMeds_Issue_id as issueId, i.iIssue_no as issueNo, i.dPatMeds_Issue_dt as date,
            s.cPharma_Str_Name as store, d.cDocName as doctor,
            pd.iPatMeds_Issue_dtl_id as lineId,
            db.cDrug_Brand as medicine, db.cStrength as strength, um.cUOM as strengthUnit,
            dt.cDrug_Type as form, pd.iTransfer_Qty as qty, pd.iActual_MRP as mrp,
            isnull(ret.qty, 0) as returnedQty
     from dbo.PatMeds_Issue i
     join dbo.PatMeds_Issue_Dtl pd on pd.iPatMeds_Issue_id = i.iPatMeds_Issue_id
     join dbo.Item_Batchwise_Stk b on b.iBatch_Stk_Dtl_id = pd.iBatch_Stk_Dtl_id
     join dbo.Drug_Brand db on db.iDrug_Brand_id = b.iDrug_Brand_id
     left join dbo.UOM um on um.iUOM = db.iUOM
     left join dbo.Drug_Type dt on dt.iDrug_Type = db.iDrug_Type
     left join dbo.Pharma_Store s on s.iPharma_Str_id = i.iPharma_Str_id
     outer apply (
       select top 1 a.iDoc_id from dbo.PatMeds_Issue_Addr a
       where a.iPatMeds_Issue_id = i.iPatMeds_Issue_id order by a.iPatMeds_Issue_Addr_id desc
     ) ad
     left join KMCH_FrontOffice.dbo.Mast_Doctor d on d.iDoc_id = ad.iDoc_id
     outer apply (
       select sum(rd.iReturn_Qty) as qty
       from dbo.Sales_Return_Dtl rd
       join dbo.Sales_Return r on r.iSales_Return_id = rd.iSales_Return_id and r.bActive = 1
       where rd.iPatMeds_Issue_dtl_id = pd.iPatMeds_Issue_dtl_id
     ) ret
     where ${patScope(scope, 'i.iPat_id')} and i.bActive = 1 and i.bIssue_Type = 3 and i.iBilled_Amt = 0
     order by i.dPatMeds_Issue_dt desc, i.iPatMeds_Issue_id desc, pd.iPatMeds_Issue_dtl_id`,
    { label: 'listFreeMedicines' },
  );
  const out = new Map();
  for (const [id, list] of byPatient(rows)) out.set(id, groupIssues(list));
  return out;
}

// One entry per pharmacy issue, lines underneath. Exported for tests.
export function groupIssues(rows) {
  const byIssue = new Map();
  for (const r of rows) {
    const qty = round(Number(r.qty || 0) - Number(r.returnedQty || 0));
    if (qty <= 0) continue;
    let issue = byIssue.get(r.issueId);
    if (!issue) {
      issue = {
        issueId: r.issueId, issueNo: r.issueNo, date: r.date,
        store: titleCase(r.store), doctor: r.doctor || null, value: 0, medicines: [],
      };
      byIssue.set(r.issueId, issue);
    }
    issue.value = round(issue.value + qty * Number(r.mrp || 0));
    issue.medicines.push({
      lineId: r.lineId, medicine: r.medicine, strength: r.strength, strengthUnit: r.strengthUnit,
      form: r.form, qty,
    });
  }
  return [...byIssue.values()];
}

const round = (n) => Math.round(n * 100) / 100;

// "MAPIMS OP PHARMACY" -> "MAPIMS OP Pharmacy"; short all-caps words (acronyms) stay as they are.
function titleCase(s) {
  if (!s) return null;
  return String(s).trim().split(/\s+/)
    .map((w) => (w.length <= 3 || w === 'MAPIMS' ? w : w[0] + w.slice(1).toLowerCase()))
    .join(' ');
}

// Pharmacy bills: paid OP counter bills (bIssue_Type = 3, iBilled_Amt > 0) and every medicine issue
// during a hospital stay (iIP_id > 0, charged to the stay's IP bill; zero when the stay is free).
// Free OP counter issues are listed separately (listFreeMedicines, Medicines page).
// Line amount = quantity x iMRP (the price charged, after any concession); iActual_MRP is the printed
// MRP, so the difference is the concession. The header iBilled_Amt equals the sum of the lines; the
// lines are used so that returned quantities (active Sales_Return) come off the total.
export async function listPharmacyBills(patId) {
  const scope = onePatient(patId);
  return (await pharmacyBillsByPatient(scope)).get(scope.patId) ?? [];
}

// Every patient in the scope: patId -> pharmacy bills.
export async function pharmacyBillsByPatient(scope) {
  const rows = await hisQuery(
    `Use KMCH_Pharmacy;
     select i.iPat_id as patId, i.iPatMeds_Issue_id as issueId, i.iIssue_no as issueNo, i.dPatMeds_Issue_dt as date,
            i.iIP_id as ipId, ia.iIP_Reg_No as ipNo, i.bIssue_Type as issueType,
            s.cPharma_Str_Name as store,
            pd.iPatMeds_Issue_dtl_id as lineId,
            db.cDrug_Brand as medicine, db.cStrength as strength, um.cUOM as strengthUnit,
            dt.cDrug_Type as form, pd.iTransfer_Qty as qty, pd.iMRP as price, pd.iActual_MRP as mrp,
            isnull(ret.qty, 0) as returnedQty
     from dbo.PatMeds_Issue i
     join dbo.PatMeds_Issue_Dtl pd on pd.iPatMeds_Issue_id = i.iPatMeds_Issue_id
     join dbo.Item_Batchwise_Stk b on b.iBatch_Stk_Dtl_id = pd.iBatch_Stk_Dtl_id
     join dbo.Drug_Brand db on db.iDrug_Brand_id = b.iDrug_Brand_id
     left join dbo.UOM um on um.iUOM = db.iUOM
     left join dbo.Drug_Type dt on dt.iDrug_Type = db.iDrug_Type
     left join dbo.Pharma_Store s on s.iPharma_Str_id = i.iPharma_Str_id
     left join KMCH_FrontOffice.dbo.Mast_IP_Admission ia on ia.iIP_id = i.iIP_id and i.iIP_id > 0
     outer apply (
       select sum(rd.iReturn_Qty) as qty
       from dbo.Sales_Return_Dtl rd
       join dbo.Sales_Return r on r.iSales_Return_id = rd.iSales_Return_id and r.bActive = 1
       where rd.iPatMeds_Issue_dtl_id = pd.iPatMeds_Issue_dtl_id
     ) ret
     where ${patScope(scope, 'i.iPat_id')} and i.bActive = 1
       and ((i.bIssue_Type = 3 and i.iBilled_Amt > 0) or i.iIP_id > 0)
     order by i.dPatMeds_Issue_dt desc, i.iPatMeds_Issue_id desc, pd.iPatMeds_Issue_dtl_id`,
    { label: 'listPharmacyBills' },
  );
  const out = new Map();
  for (const [id, list] of byPatient(rows)) out.set(id, groupBills(list));
  return out;
}

// Exported for tests.
export function groupBills(rows) {
  const byIssue = new Map();
  for (const r of rows) {
    const qty = round(Number(r.qty || 0) - Number(r.returnedQty || 0));
    if (qty <= 0) continue;
    let bill = byIssue.get(r.issueId);
    if (!bill) {
      bill = {
        issueId: r.issueId, issueNo: r.issueNo, date: r.date, store: titleCase(r.store),
        kind: r.ipId > 0 ? 'stay' : 'counter', ipId: r.ipId > 0 ? r.ipId : null, ipNo: r.ipNo || null,
        amount: 0, mrpValue: 0, medicines: [],
      };
      byIssue.set(r.issueId, bill);
    }
    // Stay issues often carry iMRP = 0 on some lines, but those are NOT free: the stay's final bill
    // charges every line at iActual_MRP (IP_Service_Log pharmacy group = sum of qty x iActual_MRP,
    // checked on 52/52 finalised stays). Only counter sales are priced at iMRP.
    const mrpValue = round(qty * Number(r.mrp || r.price || 0));
    const amount = bill.kind === 'stay' ? mrpValue : round(qty * Number(r.price || 0));
    bill.amount = round(bill.amount + amount);
    bill.mrpValue = round(bill.mrpValue + mrpValue);
    bill.medicines.push({
      lineId: r.lineId, medicine: r.medicine, strength: r.strength, strengthUnit: r.strengthUnit,
      form: r.form, qty, amount,
    });
  }
  return [...byIssue.values()].map((b) => ({ ...b, concession: round(Math.max(0, b.mrpValue - b.amount)) }));
}
