import { hisQuery } from '../client.js';
import { sqlInt, patScope } from '../sql.js';

// --- Current admission --------------------------------------------------------------------------
// kmch_frontoffice.IPPatInfo is the vendor's view of patients admitted right now (ward, bed, admitting
// doctor). The bill figures follow the hospital's own daily WhatsApp/SMS to inpatients
// (KMCH_Billing.IPCalculationOutstandingForSMS_Perday, "Total deposit Rs.X. Approximate Bill Rs.Y"):
//   approximate bill = IP_Service_Log charges not yet on a final bill (credits minus debits),
//                      split by Mast_Header.iGroup_Id: 2/6/7 investigations, 9 pharmacy, else other;
//   deposit          = sum of Advance_Payment.iBal_Amt for the admission.
// (The procedure's package branch uses WardwiseOS_Package, which has not been refreshed since 2020,
// so in practice every patient takes the service-log path, as here.)
// Once a final IP bill exists the running figures are not shown: the bill is on the Bills page.
export async function getCurrentAdmission(patId) {
  const p = sqlInt(patId);
  const rows = await hisQuery(
    `Use KMCH_Billing;
     select top 1 i.IPID as ipId, i.IPNo as ipNo, i.AdmitDate as admittedOn,
            i.CurrWard as ward, i.CurrBedNo as bed, i.CurrBedType as bedType,
            d.cDocName as doctor, dp.cDept_Name as department,
            (select count(*) from IP_Bill_Header bh where bh.iIP_id = i.IPID and bh.bActive = 1) as finalBills,
            (select isnull(sum(a.iBal_Amt), 0) from Advance_Payment a where a.iIP_id = i.IPID) as deposit,
            sl.investigations, sl.pharmacy, sl.other
     from KMCH_FrontOffice.dbo.IPPatInfo i
     left join KMCH_FrontOffice.dbo.Mast_Doctor d on d.iDoc_id = i.docid
     left join KMCH_FrontOffice.dbo.Mast_Dept dp on dp.iDept_id = d.iDept_id
     outer apply (
       select sum(case when g.grp = 1 then g.amt else 0 end) as investigations,
              sum(case when g.grp = 2 then g.amt else 0 end) as pharmacy,
              sum(case when g.grp = 4 then g.amt else 0 end) as other
       from (
         select case when mh.iGroup_Id in (2, 6, 7) then 1 when mh.iGroup_Id = 9 then 2 else 4 end as grp,
                case when s.bAccHead = 'C' then isnull(s.iTot_Service_Rate, 0) else -isnull(s.iTot_Service_Rate, 0) end as amt
         from IP_Service_Log s
         left join Mast_Header mh on mh.iHeader_Id = s.iHeader_Id
         where s.iIP_id = i.IPID and isnull(s.iBill_Hdr_id, 0) = 0
       ) g
     ) sl
     where i.PatID = ${p}
     order by i.AdmitDate desc`,
    { label: 'getCurrentAdmission' },
  );
  const r = rows[0];
  if (!r) return null;
  const [details] = await Promise.all([stayExtras(p, r.ipId)]);
  const money = (v) => Math.round(Number(v || 0) * 100) / 100;
  const finalBill = r.finalBills > 0;
  const bill = {
    investigations: money(r.investigations), pharmacy: money(r.pharmacy), other: money(r.other),
  };
  bill.total = money(bill.investigations + bill.pharmacy + bill.other);
  return {
    ipId: r.ipId, ipNo: r.ipNo, admittedOn: r.admittedOn,
    ward: tidy(r.ward), bed: String(r.bed || '').trim() || null, bedType: tidy(r.bedType),
    doctor: r.doctor || null, department: tidy(r.department),
    finalBill,
    // Hidden once the final bill is prepared; shown only when there is something to show.
    running: !finalBill && (bill.total !== 0 || Number(r.deposit) > 0)
      ? { ...bill, deposit: money(r.deposit), balance: money(bill.total - Number(r.deposit || 0)) }
      : null,
    ...details,
  };
}

// --- Details of one stay (current or past) -----------------------------------------------------
// Diet plan, blood transfusions and insurance/scheme cover. Surgeries come from surgery.js.
export async function getStayDetails(patId, ipId) {
  return stayExtras(sqlInt(patId), sqlInt(ipId));
}

async function stayExtras(p, ip) {
  const [diet, blood, cover] = await Promise.all([
    // Diet prescribed for the stay (kmch_frontoffice.Mast_Pat_Diet_Grp; diet names from KMCH_Dietary).
    hisQuery(
      `Use kmch_frontoffice;
       select g.iPat_Diet_Grp_id as id, mp.cProc_Name as diet, g.dStart_dt as fromDate, g.dEnd_dt as toDate,
              g.cComments as comments, d.cDocName as doctor
       from Mast_Pat_Diet_Grp g
       left join KMCH_Dietary.dbo.Mast_Proc mp on mp.iProc_id = g.iProc_id
       left join Mast_Doctor d on d.iDoc_id = g.iDoc_id
       where g.iIP_id = ${ip} and g.iPat_id = ${p}
       order by g.dStart_dt, g.iPat_Diet_Grp_id`,
      { label: 'stayDiet' },
    ),
    // Blood components charged to the stay under the BLOOD BANK header (3568). This HIS has no
    // blood-bank issue module in use, so the charges are the record of what was transfused.
    // Net of reversals (debit entries); tests such as cross matching and grouping are excluded.
    hisQuery(
      `Use KMCH_Billing;
       select s.cService_Name as component, min(s.dService_dt) as firstDate, max(s.dService_dt) as lastDate,
              sum(case when s.bAccHead = 'C' then s.iQty else -s.iQty end) as units
       from IP_Service_Log s
       join KMCH_FrontOffice.dbo.Mast_IP_Admission a on a.iIP_id = s.iIP_id and a.iPat_id = ${p}
       where s.iIP_id = ${ip} and s.iHeader_id = 3568
         and (s.cService_Name like '%RED BLOOD CELL%' or s.cService_Name like '%PLATELET CONCENTRATE%'
              or s.cService_Name like '%SINGLE DONOR PLATELET%' or s.cService_Name like '%FRESH FROZEN PLASMA%'
              or s.cService_Name like '%CRYOPRECIPITATE%' or s.cService_Name like '%WHOLE HUMAN BLOOD%')
       group by s.cService_Name
       order by s.cService_Name`,
      { label: 'stayBlood' },
    ),
    // Insurance / government scheme on the stay (Patient_Corporate_Entry; corporate type INSURANCE
    // only - the CORPORATE type is mostly internal price lists such as "ICU Ward Patient"), and the
    // amount approved by the scheme on the final IP bill when it is a plain amount (iCorp_App_Type 0).
    hisQuery(
      `Use KMCH_Billing;
       select distinct mc.cCorp_Name as scheme,
              (select top 1 h.iCorp_App_Amount from IP_Bill_Header h
               where h.iIP_id = e.iIP_id and h.bActive = 1 and h.iCorp_App_Type = 0 and h.iCorp_App_Amount > 0
               order by h.dBill_dt desc) as approvedOnBill
       from Patient_Corporate_Entry e
       join KMCH_FrontOffice.dbo.Mast_Corporate mc on mc.iCorp_id = e.iCorp_id
       join KMCH_FrontOffice.dbo.Mast_Corp_Type ct on ct.iCorp_Type_id = mc.iCorp_Type_id and ct.cCorp_Type = 'INSURANCE'
       where e.iIP_id = ${ip} and e.iPat_id = ${p} and e.bActive = 1 and isnull(e.bDelete, 0) = 0
       order by scheme`,
      { label: 'stayCover' },
    ),
  ]);
  return stayDetailsView(diet, blood, cover);
}

// Rows of the three stay queries -> what the page shows. Shared by the page and the sync worker.
function stayDetailsView(diet, blood, cover) {
  return {
    diet: diet.map((d) => ({
      id: d.id, diet: tidy(d.diet), fromDate: d.fromDate, toDate: d.toDate,
      comments: tidy(d.comments), doctor: d.doctor || null,
    })).filter((d) => d.diet),
    transfusions: blood
      .map((b) => ({ component: componentName(b.component), units: Number(b.units) || 0, firstDate: b.firstDate, lastDate: b.lastDate }))
      .filter((b) => b.units > 0),
    insurance: cover.map((c) => ({
      scheme: schemeName(c.scheme),
      approvedOnBill: c.approvedOnBill ? Math.round(Number(c.approvedOnBill) * 100) / 100 : null,
    })),
  };
}

export const EMPTY_STAY_DETAILS = Object.freeze({ diet: [], transfusions: [], insurance: [] });

// Stay details of every stay of the patients in the scope (sync worker): patId -> Map of ipId -> details.
// Same tables, filters and order as stayExtras, selected by patient instead of by stay. Stays with no
// diet, transfusion or scheme are left out (the page shows EMPTY_STAY_DETAILS for them).
export async function stayDetailsByPatient(scope) {
  const [diet, blood, cover] = await Promise.all([
    hisQuery(
      `Use kmch_frontoffice;
       select g.iPat_id as patId, g.iIP_id as ipId,
              g.iPat_Diet_Grp_id as id, mp.cProc_Name as diet, g.dStart_dt as fromDate, g.dEnd_dt as toDate,
              g.cComments as comments, d.cDocName as doctor
       from Mast_Pat_Diet_Grp g
       left join KMCH_Dietary.dbo.Mast_Proc mp on mp.iProc_id = g.iProc_id
       left join Mast_Doctor d on d.iDoc_id = g.iDoc_id
       where ${patScope(scope, 'g.iPat_id')} and g.iIP_id > 0
       order by g.iIP_id, g.dStart_dt, g.iPat_Diet_Grp_id`,
      { label: 'stayDietRange' },
    ),
    hisQuery(
      `Use KMCH_Billing;
       select a.iPat_id as patId, s.iIP_id as ipId,
              s.cService_Name as component, min(s.dService_dt) as firstDate, max(s.dService_dt) as lastDate,
              sum(case when s.bAccHead = 'C' then s.iQty else -s.iQty end) as units
       from KMCH_FrontOffice.dbo.Mast_IP_Admission a
       join IP_Service_Log s on s.iIP_id = a.iIP_id
       where ${patScope(scope, 'a.iPat_id')} and s.iHeader_id = 3568
         and (s.cService_Name like '%RED BLOOD CELL%' or s.cService_Name like '%PLATELET CONCENTRATE%'
              or s.cService_Name like '%SINGLE DONOR PLATELET%' or s.cService_Name like '%FRESH FROZEN PLASMA%'
              or s.cService_Name like '%CRYOPRECIPITATE%' or s.cService_Name like '%WHOLE HUMAN BLOOD%')
       group by a.iPat_id, s.iIP_id, s.cService_Name
       order by s.iIP_id, s.cService_Name`,
      { label: 'stayBloodRange' },
    ),
    hisQuery(
      `Use KMCH_Billing;
       select distinct e.iPat_id as patId, e.iIP_id as ipId, mc.cCorp_Name as scheme,
              (select top 1 h.iCorp_App_Amount from IP_Bill_Header h
               where h.iIP_id = e.iIP_id and h.bActive = 1 and h.iCorp_App_Type = 0 and h.iCorp_App_Amount > 0
               order by h.dBill_dt desc) as approvedOnBill
       from Patient_Corporate_Entry e
       join KMCH_FrontOffice.dbo.Mast_Corporate mc on mc.iCorp_id = e.iCorp_id
       join KMCH_FrontOffice.dbo.Mast_Corp_Type ct on ct.iCorp_Type_id = mc.iCorp_Type_id and ct.cCorp_Type = 'INSURANCE'
       where ${patScope(scope, 'e.iPat_id')} and e.iIP_id > 0 and e.bActive = 1 and isnull(e.bDelete, 0) = 0
       order by ipId, scheme`,
      { label: 'stayCoverRange' },
    ),
  ]);
  const out = new Map();
  const slot = (patId, ipId) => {
    const p = Number(patId);
    if (!out.has(p)) out.set(p, new Map());
    const stays = out.get(p);
    if (!stays.has(ipId)) stays.set(ipId, { diet: [], blood: [], cover: [] });
    return stays.get(ipId);
  };
  for (const { patId, ipId, ...r } of diet) slot(patId, ipId).diet.push(r);
  for (const { patId, ipId, ...r } of blood) slot(patId, ipId).blood.push(r);
  for (const { patId, ipId, ...r } of cover) slot(patId, ipId).cover.push(r);
  for (const stays of out.values()) {
    for (const [ipId, raw] of stays) {
      const view = stayDetailsView(raw.diet, raw.blood, raw.cover);
      if (view.diet.length || view.transfusions.length || view.insurance.length) stays.set(ipId, view);
      else stays.delete(ipId);
    }
  }
  return out;
}

// "NORMAL DIET" -> "Normal diet"; "MALE SURGICAL WARD" -> "Male surgical ward".
function tidy(v) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s !== s.toUpperCase()) return s;
  const low = s.toLowerCase();
  return low[0].toUpperCase() + low.slice(1);
}

// "LEUCODEPLETED RED BLOOD CELLS (WOD)" -> "Leucodepleted red blood cells". WD/WOD (with or without
// a replacement donor) is a blood-bank billing detail, not something the patient needs.
export function componentName(v) {
  const s = String(v ?? '').replace(/\((WD|WOD)\)/gi, '').replace(/\s+/g, ' ').trim();
  if (/single donor platelet/i.test(s)) return 'Single donor platelets (SDP)';
  return tidy(s) || 'Blood component';
}

// "CMCHIS  CM Scheme" -> "CMCHIS CM Scheme"; plain spacing fix, names are kept as the hospital wrote them.
function schemeName(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}
