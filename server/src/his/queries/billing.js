import { hisQuery } from '../client.js';
import { sqlInt, patScope, byPatient, onePatient } from '../sql.js';

// Hospital bills (OP: KMCH_Billing.Bill_Header, IP final bills: IP_Bill_Header), with how each was settled.
//
// Receipts are all in Bill_Rept (IP_Bill_Rept is empty in this HIS). bBill_Type says which header table
// iBill_Hdr_id points to: 1 = Bill_Header (OP), 0 = IP_Bill_Header. The two tables' ids overlap, so the
// type must always be part of the join, or one patient's IP receipt matches another patient's OP bill.
// bAdv: 0 = bill payment, 2 = online (EFT) bill payment, 1 = deposit receipt (listed from Advance_Payment).
// On an IP receipt iRept_Amt is the whole amount settled and iBill_Amt the money paid at discharge;
// the difference is the deposit adjusted (checked against Advance_Payment). On OP receipts they are equal.
// Insurance/scheme amount: on an IP bill iCorp_App_Amount when iCorp_App_Type = 0 (a plain amount);
// an OP bill with bCorp_Patient = 1 is billed to the scheme as a whole. Otherwise, what the scheme
// paid on the bill (fromScheme), if anything.
//
// Insurers and government schemes pay the hospital by EFT, about two months after the bill and usually
// for the amount billed to them less 10% income tax (TDS). Such a receipt on a scheme's bill is the
// scheme's payment, not the patient's, so it is left out of "paid", of the deposit sum and of the
// patient's payment list (SCHEME_PAYMENT). A receipt counts only when every payment mode on it is EFT.
// The TDS part is booked at the same moment as its own receipt (bAdv 2) with no Bill_Rept_Dtl rows,
// so a receipt without detail rows goes by the mode on the receipt itself (ipay_mode_id).
// Uses the receipt alias r.
export const EFT_ONLY = `((exists (select 1 from Bill_Rept_Dtl x where x.iRept_id = r.iRept_id)
        and not exists (select 1 from Bill_Rept_Dtl x join Mast_PaymentMode xm on xm.iPay_Mode_Id = x.iPay_Mode_id
          where x.iRept_id = r.iRept_id and xm.cPay_Mode <> 'EFT'))
      or (not exists (select 1 from Bill_Rept_Dtl x where x.iRept_id = r.iRept_id)
        and exists (select 1 from Mast_PaymentMode xm where xm.iPay_Mode_Id = r.ipay_mode_id and xm.cPay_Mode = 'EFT')))`;
// A bill of a visit or stay covered by insurance or a scheme (an active INSURANCE authorisation in
// Patient_Corporate_Entry; see insurance.js). On OP the scheme's bill is usually flagged
// bCorp_Patient = 1, but some are not, so an OP authorisation for the bill's visit or covering the
// bill's date counts too (older authorisations are often linked to the previous OP registration).
const INSURANCE_ENTRY = (on) => `exists (
        select 1 from Patient_Corporate_Entry e
        join KMCH_FrontOffice.dbo.Mast_Corporate mc on mc.iCorp_id = e.iCorp_id
        join KMCH_FrontOffice.dbo.Mast_Corp_Type ct on ct.iCorp_Type_id = mc.iCorp_Type_id and ct.cCorp_Type = 'INSURANCE'
        where ${on} and e.iPat_id = h.iPat_Id and e.bActive = 1 and isnull(e.bDelete, 0) = 0)`;
const OP_ENTRY_ON = `(e.iOP_id = h.iOP_Id or (isnull(e.iIP_id, 0) = 0
          and h.dBill_dt >= dateadd(day, datediff(day, 0, e.DVALID_FROM), 0) and h.dBill_dt <= e.dValid_Date))`;
export const OP_SCHEME = `(h.bCorp_Patient = 1 or ${INSURANCE_ENTRY(OP_ENTRY_ON)})`;
export const IP_SCHEME = `((h.iCorp_App_Type = 0 and h.iCorp_App_Amount > 1) or ${INSURANCE_ENTRY('e.iIP_id = h.iIP_Id')})`;
export const SCHEME_PAYMENT = (billIsScheme) => `(${billIsScheme} and ${EFT_ONLY})`;

// Sums of a bill's receipts by the patient (paid, settled incl. deposit) and by the scheme.
const receiptSums = (billType, billIsScheme) => `outer apply (
       select sum(case when s.scheme = 1 then 0 else isnull(r.iBill_Amt, r.iRept_Amt) end) as paid,
              sum(case when s.scheme = 1 then 0 else r.iRept_Amt end) as settled,
              sum(case when s.scheme = 1 then 0 else 1 end) as receipts,
              sum(case when s.scheme = 1 then r.iRept_Amt end) as fromScheme
       from Bill_Rept r
       cross apply (select case when ${SCHEME_PAYMENT(billIsScheme)} then 1 else 0 end as scheme) s
       where r.iBill_Hdr_id = h.iBill_Hdr_id and r.bBill_Type = ${billType} and r.bAdv in (0, 2)
     ) rc`;

export async function listBills(patId) {
  const scope = onePatient(patId);
  return (await billsByPatient(scope)).get(scope.patId) ?? [];
}

// Every patient in the scope: patId -> bills.
export async function billsByPatient(scope) {
  const rows = await hisQuery(
    `Use KMCH_Billing;
     select h.iPat_Id as patId, 'OP' as type, h.iBill_Hdr_id as billId, h.iBill_No as billNo, h.dBill_dt as date,
            h.iOP_Id as opId, h.iIP_Id as ipId, null as ipNo,
            h.iBill_Tot_Amt as total, h.iBill_RoundedAmt as netAmount,
            h.iOutStanding_Amt as outstanding,
            cast(isnull(h.bBill_Cancel, 0) as int) as cancelled,
            rc.paid, rc.settled, rc.receipts,
            case when h.bCorp_Patient = 1 then h.iBill_RoundedAmt else rc.fromScheme end as insurance
     from Bill_Header h
     ${receiptSums(1, OP_SCHEME)}
     where ${patScope(scope, 'h.iPat_Id')} and h.bActive = 1
     union all
     select h.iPat_Id, 'IP', h.iBill_Hdr_id, h.iBill_No, h.dBill_dt,
            null, h.iIP_Id, ia.iIP_Reg_No,
            h.iBill_Tot_Amt, h.iPayable_Amt,
            null, 0,
            rc.paid, rc.settled, rc.receipts,
            coalesce(case when h.iCorp_App_Type = 0 and h.iCorp_App_Amount > 1 then h.iCorp_App_Amount end, rc.fromScheme)
     from IP_Bill_Header h
     left join KMCH_FrontOffice.dbo.Mast_IP_Admission ia on ia.iIP_id = h.iIP_Id
     ${receiptSums(0, IP_SCHEME)}
     where ${patScope(scope, 'h.iPat_Id')} and h.bActive = 1
     order by date desc`,
    { label: 'listBills' },
  );
  const out = new Map();
  for (const [id, list] of byPatient(rows)) out.set(id, list.map(settlement));
  return out;
}

const money = (v) => (v == null ? null : Math.round(Number(v) * 100) / 100);

// Paid / from deposit / covered by insurance, for the bill card. Exported for tests.
export function settlement(b) {
  const { settled, receipts, fromScheme, ...rest } = b;
  const paid = money(b.paid) || 0;
  const fromDeposit = b.type === 'IP' ? Math.max(0, money(Number(settled || 0) - Number(b.paid || 0))) : 0;
  return { ...rest, paid, fromDeposit, insurance: money(b.insurance), receiptCount: receipts || 0 };
}

// Line items of one bill. patId is part of the WHERE clause so a patient
// can never read another patient's bill by changing the id.
export async function getBillLines(patId, type, billId) {
  if (type !== 'OP' && type !== 'IP') throw new TypeError('Unknown bill type');
  const where = `h.iBill_Hdr_id = ${sqlInt(billId)} and h.iPat_Id = ${sqlInt(patId)}`;
  const rows = await hisQuery(billLinesSql(type, where), { label: `getBillLines ${type}` });
  return rows.map(({ patId: _p, billId: _b, ...line }) => line);
}

// Line items of every bill of the patients in the scope (sync worker): patId -> Map of 'OP:123' -> lines.
export async function billLinesByPatient(scope) {
  const out = new Map();
  for (const type of ['OP', 'IP']) {
    const rows = await hisQuery(billLinesSql(type, patScope(scope, 'h.iPat_Id'), { byBill: true }), { label: `billLines ${type}` });
    for (const { patId, billId, ...line } of rows) {
      const id = Number(patId);
      if (!out.has(id)) out.set(id, new Map());
      const bills = out.get(id);
      const key = `${type}:${billId}`;
      if (!bills.has(key)) bills.set(key, []);
      bills.get(key).push(line);
    }
  }
  return out;
}

// One SQL for both: lines are ordered within each bill the same way (byBill puts the bill first).
function billLinesSql(type, where, { byBill = false } = {}) {
  const first = byBill ? 'h.iBill_Hdr_id, ' : '';
  if (type === 'OP') {
    return `Use KMCH_Billing;
       select h.iPat_Id as patId, h.iBill_Hdr_id as billId,
              d.iBill_Dtl_id as lineId, isnull(s.cService_Name, '') as service,
              hd.cHeader_Name as category, d.iQty as qty, d.iRate as rate,
              d.iTax_Amt as tax, d.iVoucher_Amt as amount
       from Bill_Header h
       join Bill_Dtl d on d.iBill_Hdr_id = h.iBill_Hdr_id
       left join Mast_Service s on s.iService_id = d.iService_id
       left join Mast_Header hd on hd.iHeader_id = s.iHeader_id
       where ${where} and h.bActive = 1
       order by ${first}d.iBill_Dtl_id`;
  }
  return `Use KMCH_Billing;
       select h.iPat_Id as patId, h.iBill_Hdr_id as billId,
              d.iBill_Dtl_id as lineId, isnull(s.cService_Name, '') as service,
              hd.cHeader_Name as category, d.dVoucher_dt as date, d.iQty as qty,
              d.iSelling_Price as rate, d.iTax_Value as tax, d.iConc_Amt as concession,
              d.iBIlled_Amt as amount
       from IP_Bill_Header h
       join IP_Bill_Dtl d on d.iBill_Hdr_id = h.iBill_Hdr_id
       left join Mast_Service s on s.iService_id = d.iService_id
       left join Mast_Header hd on hd.iHeader_id = s.iHeader_id
       where ${where} and h.bActive = 1
       order by ${first}hd.cHeader_Name, d.dVoucher_dt, d.iBill_Dtl_id`;
}

// Payment modes of one Bill_Rept row: Bill_Rept_Dtl has one row per mode, so a split payment shows both.
const modesOf = (rept) => `stuff((select distinct ', ' + pm.cPay_Mode from Bill_Rept_Dtl d
                 join Mast_PaymentMode pm on pm.iPay_Mode_Id = d.iPay_Mode_id
                 where d.iRept_id = ${rept} for xml path('')), 1, 2, '')`;

// Money received, each linked to what it paid for:
//  - OP bill and IP final-bill payments (Bill_Rept, bAdv 0/2, joined by bBill_Type - see listBills),
//    except an insurer's or scheme's own payment (SCHEME_PAYMENT; shown on the Insurance page);
//    only money actually paid is listed (an IP bill settled wholly from the deposit has no payment);
//  - deposits (Advance_Payment): the stay they were for, the final bill they were adjusted in, the
//    unused balance and any refund (deposit_refund / Deposit_Refund_Dtl, active and not cancelled);
//  - paid pharmacy counter bills (KMCH_Pharmacy.Bill_Rept -> PatMeds_Issue; free issues have a zero
//    receipt and are left out).
export async function listReceipts(patId) {
  const scope = onePatient(patId);
  return (await receiptsByPatient(scope)).get(scope.patId) ?? [];
}

// Every patient in the scope: patId -> receipts.
export async function receiptsByPatient(scope) {
  const rows = await hisQuery(
    `Use KMCH_Billing;
     select h.iPat_Id as patId, 'op' as kind, r.iRept_id as id, r.iBill_Rept_No as receiptNo, r.dRept_dt as date,
            isnull(r.iBill_Amt, r.iRept_Amt) as amount,
            h.iBill_Hdr_id as billId, h.iBill_No as billNo, null as ipNo,
            isnull(${modesOf('r.iRept_id')}, hm.cPay_Mode) as payMode,
            null as depositBalance, null as refunded
     from Bill_Rept r
     join Bill_Header h on h.iBill_Hdr_id = r.iBill_Hdr_id and ${patScope(scope, 'h.iPat_Id')} and h.bActive = 1
     left join Mast_PaymentMode hm on hm.iPay_Mode_Id = r.ipay_mode_id
     where r.bBill_Type = 1 and r.bAdv in (0, 2) and isnull(r.iBill_Amt, r.iRept_Amt) > 0
       and not ${SCHEME_PAYMENT(OP_SCHEME)}
     union all
     select h.iPat_Id, 'ip', r.iRept_id, r.iBill_Rept_No, r.dRept_dt,
            isnull(r.iBill_Amt, r.iRept_Amt),
            h.iBill_Hdr_id, h.iBill_No, ia.iIP_Reg_No,
            isnull(${modesOf('r.iRept_id')}, hm.cPay_Mode),
            null, null
     from Bill_Rept r
     join IP_Bill_Header h on h.iBill_Hdr_id = r.iBill_Hdr_id and ${patScope(scope, 'h.iPat_Id')} and h.bActive = 1
     left join KMCH_FrontOffice.dbo.Mast_IP_Admission ia on ia.iIP_id = h.iIP_Id
     left join Mast_PaymentMode hm on hm.iPay_Mode_Id = r.ipay_mode_id
     where r.bBill_Type = 0 and r.bAdv in (0, 2) and isnull(r.iBill_Amt, r.iRept_Amt) > 0
       and not ${SCHEME_PAYMENT(IP_SCHEME)}
     union all
     select a.iPat_Id, case when a.bPharmacy = 1 then 'pharmacyDeposit' else 'deposit' end,
            a.iAdv_Receipt_Id, a.iBill_No, a.dAdv_Rec_Date,
            a.iAdv_Amt,
            fb.iBill_Hdr_id, fb.iBill_No, ia.iIP_Reg_No,
            isnull(${modesOf('br.iRept_id')}, bm.cPay_Mode),
            a.iBal_Amt, rf.refunded
     from Advance_Payment a
     left join KMCH_FrontOffice.dbo.Mast_IP_Admission ia on ia.iIP_id = a.iIP_Id and a.iIP_Id > 0
     outer apply (
       select top 1 h.iBill_Hdr_id, h.iBill_No from IP_Bill_Header h
       where a.iIP_Id > 0 and h.iIP_Id = a.iIP_Id and h.bActive = 1 order by h.dBill_dt desc
     ) fb
     outer apply (
       select top 1 x.iRept_id, x.ipay_mode_id from Bill_Rept x where x.bAdv = 1 and x.iAdv_Receipt_Id = a.iAdv_Receipt_Id
     ) br
     left join Mast_PaymentMode bm on bm.iPay_Mode_Id = br.ipay_mode_id
     outer apply (
       select sum(d.iRefund_amt) as refunded from Deposit_Refund_Dtl d
       join deposit_refund f on f.iDep_Ref_id = d.iDep_Ref_id and f.bactive = 1 and isnull(f.bCancel, 0) = 0
       where d.iAdv_Receipt_id = a.iAdv_Receipt_Id
     ) rf
     where ${patScope(scope, 'a.iPat_Id')} and a.bActive = 1
     union all
     select i.iPat_id, 'pharmacy', r.iRept_id, r.iBill_Rept_No, r.dRept_dt,
            r.iRept_Amt,
            i.iPatMeds_Issue_id, i.iIssue_no, null,
            pm.cPay_Mode,
            null, null
     from KMCH_Pharmacy.dbo.Bill_Rept r
     join KMCH_Pharmacy.dbo.PatMeds_Issue i on i.iPatMeds_Issue_id = r.iPatMeds_Issue_id and ${patScope(scope, 'i.iPat_id')} and i.bActive = 1
     left join Mast_PaymentMode pm on pm.iPay_Mode_Id = r.ipay_mode_id
     where r.iRept_Amt > 0
     order by date desc`,
    { label: 'listReceipts' },
  );
  const out = new Map();
  for (const [id, list] of byPatient(rows)) out.set(id, list.map(receiptRow));
  return out;
}

const KIND_LABEL = {
  op: 'OP bill payment',
  ip: 'Final bill payment',
  deposit: 'Deposit',
  pharmacyDeposit: 'Pharmacy deposit',
  pharmacy: 'Pharmacy bill payment',
};

const rupees = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// One receipt for the Payments list, with what it was for. Exported for tests.
export function receiptRow(r) {
  const isDeposit = r.kind === 'deposit' || r.kind === 'pharmacyDeposit';
  let forText;
  if (r.kind === 'op') forText = `OP bill ${r.billNo}`;
  else if (r.kind === 'ip') forText = [`Final bill ${r.billNo}`, r.ipNo].filter(Boolean).join(' · ');
  else if (r.kind === 'pharmacy') forText = `Pharmacy bill ${r.billNo}`;
  else forText = r.ipNo ? `Hospital stay ${r.ipNo}` : 'Hospital deposit';
  let status = null;
  if (isDeposit) {
    const balance = money(r.depositBalance) || 0;
    const refunded = money(r.refunded) || 0;
    const parts = [];
    if (r.billNo) parts.push(`Adjusted in final bill ${r.billNo}`);
    else if (balance > 0) parts.push(`Stay not billed yet · ${rupees(balance)} available`);
    if (refunded > 0) parts.push(`${rupees(refunded)} refunded`);
    status = parts.join(' · ') || null;
  }
  return {
    key: `${r.kind}-${r.id}`, kind: r.kind, type: KIND_LABEL[r.kind] || 'Payment',
    receiptNo: r.receiptNo, date: r.date, amount: money(r.amount), payMode: r.payMode || null,
    forText, billId: r.billId || null, billNo: r.billNo || null, ipNo: r.ipNo || null, status,
  };
}
