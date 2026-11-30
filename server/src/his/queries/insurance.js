import { hisQuery } from '../client.js';
import { patScope, byPatient, onePatient } from '../sql.js';
import { EFT_ONLY } from './billing.js';

// Insurance and government schemes (CMCHIS, ESI, private insurers and TPAs) the patient used at
// the hospital, from KMCH_Billing.Patient_Corporate_Entry (one row per authorisation; corporate type
// INSURANCE only - the CORPORATE type is mostly internal price lists).
//
// What the HIS records reliably: the scheme, the card/reference number (cCorp_Ref_No, 98% filled),
// the validity (DVALID_FROM to dValid_Date: the day of an OP visit, the length of a stay), the amount
// approved (iApp_Amount; iApp_Type 0 = rupees, 1 = percent) and the visit or stay it is for.
// Policy, membership, pre-auth, approval and claim numbers are almost never filled, and the pre-auth,
// approval and eligibility tables (IP_TPA_*, RCM_*, Insurance_Eligibility_*) are empty.
//
// Money: the part billed to the scheme is, on an OP visit, the scheme bills of that day
// (Bill_Header.bCorp_Patient = 1, or a bill the scheme paid by EFT although not flagged; not cancelled)
// and, on a stay, the final bill's iCorp_App_Amount when it is a plain amount (iCorp_App_Type 0).
// The scheme's own payment to the hospital is an EFT receipt on those bills (about two months after
// the bill, usually for the amount approved less TDS) - see EFT_ONLY and SCHEME_PAYMENT in billing.js.
//
// OP authorisations are matched to bills by date, not by OP id: until late 2025 the desk often linked
// the authorisation to the patient's previous OP registration and billed on the new one a minute
// later. So an OP row is "the scheme used on this day" (re-entries the same day are one row, the
// latest); a stay is one row per stay. The OP visit details come from the day's scheme bill.
export async function listInsurance(patId) {
  const scope = onePatient(patId);
  return (await insuranceByPatient(scope)).get(scope.patId) ?? insuranceView([]);
}

// Every patient in the scope: patId -> { schemes, cover }. Patients with no insurance are not in the map.
// The visit, bill and receipt lookups follow each authorisation's own patient (c.patId).
export async function insuranceByPatient(scope) {
  const rows = await hisQuery(
    `Use KMCH_Billing;
     with cover as (
       select e.iPat_id as patId, e.iCorp_id as corpId, mc.cCorp_Name as scheme,
              case when e.iIP_id > 0 then 'IP' else 'OP' end as type,
              case when e.iIP_id > 0 then e.iIP_id else e.iOP_id end as visitId,
              e.cCorp_Ref_No as refNo, e.DVALID_FROM as validFrom, e.dValid_Date as validTo,
              e.iApp_Type as appType, e.iApp_Amount as appAmount,
              row_number() over (
                partition by e.iPat_id, e.iCorp_id, case when e.iIP_id > 0 then 'IP' else 'OP' end,
                             case when e.iIP_id > 0 then e.iIP_id else datediff(day, 0, e.DVALID_FROM) end
                order by e.dCreate_dt desc, e.iPat_Corp_id desc) as rn
       from Patient_Corporate_Entry e
       join KMCH_FrontOffice.dbo.Mast_Corporate mc on mc.iCorp_id = e.iCorp_id
       join KMCH_FrontOffice.dbo.Mast_Corp_Type ct on ct.iCorp_Type_id = mc.iCorp_Type_id and ct.cCorp_Type = 'INSURANCE'
       where ${patScope(scope, 'e.iPat_id')} and e.bActive = 1 and isnull(e.bDelete, 0) = 0
     )
     select c.patId, c.corpId, c.scheme, c.type, c.visitId, c.refNo, c.validFrom, c.validTo, c.appType, c.appAmount,
            coalesce(o.visitNo, i.visitNo) as visitNo, coalesce(o.visitDate, i.visitDate) as visitDate,
            i.dischargeDate, coalesce(o.department, i.department) as department,
            coalesce(o.doctor, i.doctor) as doctor,
            case when c.type = 'IP' then mi.billed else mo.billed end as billed,
            case when c.type = 'IP' then mi.bills else mo.bills end as bills,
            case when c.type = 'IP' then mi.received else mo.received end as received,
            case when c.type = 'IP' then mi.receivedOn else mo.receivedOn end as receivedOn
     from cover c
     outer apply (
       select sum(h.iBill_RoundedAmt) as billed, count(*) as bills, sum(s.amount) as received,
              max(s.lastOn) as receivedOn, max(h.iOP_Id) as opId
       from Bill_Header h
       outer apply (
         select sum(r.iRept_Amt) as amount, max(r.dRept_dt) as lastOn
         from Bill_Rept r
         where r.iBill_Hdr_id = h.iBill_Hdr_id and r.bBill_Type = 1 and r.bAdv in (0, 2) and ${EFT_ONLY}
       ) s
       where c.type = 'OP' and h.iPat_Id = c.patId and h.bActive = 1 and isnull(h.bBill_Cancel, 0) = 0
         and h.dBill_dt >= dateadd(day, datediff(day, 0, c.validFrom), 0) and h.dBill_dt <= c.validTo
         and (h.bCorp_Patient = 1 or exists (
           select 1 from Bill_Rept r
           where r.iBill_Hdr_id = h.iBill_Hdr_id and r.bBill_Type = 1 and r.bAdv in (0, 2) and ${EFT_ONLY}))
     ) mo
     outer apply (
       select v.iOP_Reg_No as visitNo, v.dOP_dt as visitDate, dp.cDept_Name as department, d.cDocName as doctor
       from KMCH_FrontOffice.dbo.Mast_OP_Admission v
       left join KMCH_FrontOffice.dbo.Mast_Doctor d on d.iDoc_id = v.iDoc_id
       left join KMCH_FrontOffice.dbo.Mast_Dept dp on dp.iDept_id = coalesce(nullif(v.iDept_id, 0), d.iDept_id)
       where c.type = 'OP' and v.iOP_id = coalesce(mo.opId, c.visitId) and v.iPat_id = c.patId
     ) o
     outer apply (
       select v.iIP_Reg_No as visitNo, v.dIP_dt as visitDate, v.dDisCharge_Dt as dischargeDate,
              dp.cDept_Name as department, d.cDocName as doctor
       from KMCH_FrontOffice.dbo.Mast_IP_Admission v
       left join KMCH_FrontOffice.dbo.Mast_Doctor d on d.iDoc_id = v.iAdmit_Doc_id
       left join KMCH_FrontOffice.dbo.Mast_Dept dp on dp.iDept_id = coalesce(nullif(v.iDept_id, 0), d.iDept_id)
       where c.type = 'IP' and v.iIP_id = c.visitId and v.iPat_id = c.patId
     ) i
     outer apply (
       select sum(case when h.iCorp_App_Type = 0 and h.iCorp_App_Amount > 1 then h.iCorp_App_Amount end) as billed,
              count(*) as bills, sum(s.amount) as received, max(s.lastOn) as receivedOn
       from IP_Bill_Header h
       outer apply (
         select sum(r.iRept_Amt) as amount, max(r.dRept_dt) as lastOn
         from Bill_Rept r
         where r.iBill_Hdr_id = h.iBill_Hdr_id and r.bBill_Type = 0 and r.bAdv in (0, 2) and ${EFT_ONLY}
       ) s
       where c.type = 'IP' and h.iIP_Id = c.visitId and h.iPat_Id = c.patId and h.bActive = 1
     ) mi
     where c.rn = 1`,
    { label: 'listInsurance' },
  );
  const out = new Map();
  for (const [id, list] of byPatient(rows)) out.set(id, insuranceView(list));
  return out;
}

const money = (v) => (v == null || !(Number(v) > 0) ? null : Math.round(Number(v) * 100) / 100);

// "CMCHIS  CM Scheme" -> "CMCHIS CM Scheme"; plain spacing fix, names are kept as the hospital wrote them.
export function schemeName(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

// A reference number as entered at the desk. Blanks and placeholders typed to get past the field
// mean none was entered: "0", "1234" (on 5,488 patients), "123456" (326), "12345", "0000"...
// Exported for tests.
export function refNumber(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^(\d)\1*$/.test(s)) return null; // 0, 1111, 00000
  if (s.length <= 10 && '1234567890'.startsWith(s)) return null; // 1, 12, 123, ... 1234567890
  return s;
}

// Where the scheme's part of the bill stands, from what the hospital has recorded. Exported for tests.
//  - money received from the scheme by EFT: paid. Insurers and schemes deduct 10% income tax (TDS)
//    when they pay a hospital, so a payment of 90% of the bill is the whole bill settled; only less
//    than 85% (e.g. one of two scheme bills on a visit paid) is "partly paid". The patient never owes
//    the TDS, so the received amount itself is not shown;
//  - billed to the scheme but nothing received yet: awaiting the scheme's payment;
//  - nothing billed yet (a stay not yet discharged, or a visit not yet billed): no status.
export function coverStatus({ billed, received }) {
  // Amounts under ₹1 are placeholders typed while an approval is pending, not money.
  const b = Number(billed) >= 1 ? money(billed) : null;
  const r = Number(received) >= 1 ? money(received) : null;
  if (r) return b && r < b * 0.85 ? 'Partly paid by scheme' : 'Paid by scheme';
  if (b) return 'Awaiting scheme payment';
  return null;
}

// Rows of listInsurance -> { schemes, cover }. Exported for tests.
export function insuranceView(rows) {
  const cover = rows
    .map((r) => {
      const approvedAmount = Number(r.appType) === 0 ? money(r.appAmount >= 1 ? r.appAmount : null) : null;
      const approvedPercent = Number(r.appType) === 1 && Number(r.appAmount) > 0 ? Math.min(100, Number(r.appAmount)) : null;
      const row = {
        key: `${r.type}-${r.visitId}-${r.corpId}`,
        type: r.type,
        scheme: schemeName(r.scheme),
        refNo: refNumber(r.refNo),
        visitNo: r.visitNo || null,
        // An OP registration is reused for review visits, so an OP row is dated by the authorisation
        // (the day the scheme was used); a stay by its admission.
        date: (r.type === 'OP' ? r.validFrom || r.visitDate : r.visitDate || r.validFrom) || null,
        dischargeDate: r.dischargeDate || null,
        department: r.department || null,
        doctor: r.doctor || null,
        validFrom: r.validFrom || null,
        validTo: r.validTo || null,
        approvedAmount,
        approvedPercent,
        billed: money(r.billed),
        bills: Number(r.bills) || 0,
        receivedOn: money(r.received) ? r.receivedOn : null,
      };
      return { ...row, status: coverStatus({ billed: r.billed, received: r.received }) };
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));

  // One card per scheme: the latest card/reference number, how often it was used and when.
  const byScheme = new Map();
  for (const c of cover) {
    const s = byScheme.get(c.scheme) || { name: c.scheme, refNo: null, visits: 0, stays: 0, firstUsed: c.date, lastUsed: c.date };
    if (!s.refNo && c.refNo) s.refNo = c.refNo; // cover is newest first
    if (c.type === 'IP') s.stays += 1; else s.visits += 1;
    if (String(c.date) < String(s.firstUsed)) s.firstUsed = c.date;
    if (String(c.date) > String(s.lastUsed)) s.lastUsed = c.date;
    byScheme.set(c.scheme, s);
  }
  const schemes = [...byScheme.values()].sort((a, b) => String(b.lastUsed).localeCompare(String(a.lastUsed)));
  return { schemes, cover };
}
