import { hisQuery } from '../his/client.js';
import { CENSUS_PAT_TYPE } from '../his/sql.js';
import { STORE_MODELS } from '../store/models.js';

// Hospital activity counts for the admin page, from two places that follow the same rules:
//   store  the portal's copy of HIS (MongoDB)
//   his    HIS itself, live (small count queries, one at a time; read-only like every HIS query)
// The Overview counts from HIS while it is connected and falls back to the copy; `check-numbers` compares the two.
//
// What each count means (checked against HIS on 9 Dec 2026):
//   OP visits      active OP visits (as the patient's Visits page lists them), new and review
//   emergency      OP visits in the Emergency department. HIS never sets its emergency flags
//                  (iIsER_Patient, bER_Patient are 0 on every visit), so the department is what tells.
//   admissions     active IP admissions by admission time; discharges by discharge time
//   lab tests      lab test items by order time, without cancelled ones; scans the same
//   registrations  new patients by registration time
// Census "Zpatients" (dummy patients for the bed census) are never counted.
//
// Times are HIS local time (India) written 'YYYY-MM-DDTHH:MM:SS'; `by` buckets them per day ('2026-12-09') or
// per hour ('00'..'23'). Every count function returns { key: Map(bucket -> n) } for ACTIVITY_KEYS.

export const ACTIVITY_KEYS = ['opVisits', 'opNew', 'emergency', 'admissions', 'discharges', 'registrations', 'labTests', 'scans'];
export const EMERGENCY_DEPT = 'EMERGENCY|CASUALTY';
export const IN_HOSPITAL_DAYS = 60;

const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
function checkStamp(s) {
  if (!STAMP.test(s)) throw new TypeError(`Not a local date-time: ${s}`);
  return s;
}
const checkBy = (by) => {
  if (by !== 'day' && by !== 'hour') throw new TypeError(`Unknown bucket: ${by}`);
  return by;
};
const asMap = (rows, field = 'n') => new Map(rows.map((r) => [String(r._id), Number(r[field])]));

// ---- the copy ----
const isEmergency = { $regexMatch: { input: { $ifNull: ['$data.department', ''] }, regex: EMERGENCY_DEPT, options: 'i' } };
const notCancelled = { 'data.status': { $ne: 'Cancelled' } };
const bucketOf = (field, by) => (by === 'day' ? { $substrBytes: [`$${field}`, 0, 10] } : { $substrBytes: [`$${field}`, 11, 2] });

function storeByBucket(model, field, from, to, by, extra = {}) {
  return model.aggregate([
    { $match: { ...extra, [field]: { $gte: from, $lt: to }, removedAt: null } },
    { $group: { _id: bucketOf(field, by), n: { $sum: 1 } } },
  ]);
}

export const storeSource = {
  name: 'copy',

  async counts(from, to, by) {
    checkStamp(from); checkStamp(to); checkBy(by);
    const V = STORE_MODELS.visits;
    const [visits, discharges, registrations, lab, scans] = await Promise.all([
      V.aggregate([
        { $match: { date: { $gte: from, $lt: to }, removedAt: null } },
        { $group: {
          _id: { b: bucketOf('date', by), type: '$data.type', isNew: { $eq: ['$data.visitKind', 'New'] }, er: isEmergency },
          n: { $sum: 1 },
        } },
      ]),
      storeByBucket(V, 'data.dischargeDate', from, to, by, { 'data.type': 'IP' }),
      storeByBucket(STORE_MODELS.patients, 'date', from, to, by),
      storeByBucket(STORE_MODELS.labTests, 'date', from, to, by, notCancelled),
      storeByBucket(STORE_MODELS.scanOrders, 'date', from, to, by, notCancelled),
    ]);
    const pick = (fn) => visits.filter((r) => fn(r._id)).reduce((m, r) => m.set(r._id.b, (m.get(r._id.b) ?? 0) + r.n), new Map());
    return {
      opVisits: pick((k) => k.type === 'OP'),
      opNew: pick((k) => k.type === 'OP' && k.isNew),
      emergency: pick((k) => k.type === 'OP' && k.er),
      admissions: pick((k) => k.type === 'IP'),
      discharges: asMap(discharges),
      registrations: asMap(registrations),
      labTests: asMap(lab),
      scans: asMap(scans),
    };
  },

  async departments(type, from, to, limit) {
    checkStamp(from); checkStamp(to);
    const rows = await STORE_MODELS.visits.aggregate([
      { $match: { date: { $gte: from, $lt: to }, removedAt: null, 'data.type': type } },
      { $group: { _id: '$data.department', n: { $sum: 1 } } },
      { $sort: { n: -1 } },
      { $limit: limit },
    ]);
    return rows.map((r) => ({ department: r._id || 'Not recorded', n: r.n }));
  },

  // Stays not yet discharged: admitted since `since` (in hospital) and before it (never closed in HIS).
  async openStays(since) {
    checkStamp(since);
    const open = { 'data.type': 'IP', 'data.dischargeDate': null, removedAt: null };
    const [inHospital, oldOpenStays] = await Promise.all([
      STORE_MODELS.visits.countDocuments({ ...open, date: { $gte: since } }),
      STORE_MODELS.visits.countDocuments({ ...open, date: { $lt: since } }),
    ]);
    return { inHospital, oldOpenStays };
  },
};

// ---- HIS ----
// Every value placed in this SQL is one of the checked stamps above or a constant.
// Every table is read with (nolock): these are counts for a dashboard, so they never wait for HIS's own writes and
// never hold them up (at worst a row HIS is saving at that very moment is counted a moment early or late). The
// hint is per query; the isolation level of HIS's pooled connections is never changed.
const notCensus = (column) => `not exists (select 1 from KMCH_FrontOffice.dbo.Mast_Patient zp with (nolock) where zp.iPat_id = ${column} and zp.iPat_Type_id = ${CENSUS_PAT_TYPE})`;
const hisBucket = (column, by) => (by === 'day' ? `convert(char(10), ${column}, 120)` : `right('0' + cast(datepart(hour, ${column}) as varchar(2)), 2)`);
const within = (column, from, to) => `${column} >= '${checkStamp(from)}' and ${column} < '${checkStamp(to)}'`;
const opDept = `left join Mast_Doctor d with (nolock) on d.iDoc_id = o.iDoc_id
     left join Mast_Dept dp with (nolock) on dp.iDept_id = coalesce(nullif(o.iDept_id, 0), d.iDept_id)`;
const ipDept = `left join Mast_Doctor d with (nolock) on d.iDoc_id = i.iAdmit_Doc_id
     left join Mast_Dept dp with (nolock) on dp.iDept_id = coalesce(nullif(i.iDept_id, 0), d.iDept_id)`;
const emergencyDeptSql = `(dp.cDept_Name like '%EMERGENCY%' or dp.cDept_Name like '%CASUALTY%')`;

function hisCountSql(from, to, by) {
  const b = (c) => hisBucket(c, by);
  return [
    `select ${b('o.dOP_dt')} as b, count(*) as opVisits,
       sum(case when o.bNew = 1 then 1 else 0 end) as opNew,
       sum(case when ${emergencyDeptSql} then 1 else 0 end) as emergency
     from Mast_OP_Admission o with (nolock) ${opDept}
     where ${within('o.dOP_dt', from, to)} and o.bActive = 1 and o.iAdmission_Cat <> 1 and ${notCensus('o.iPat_id')}
     group by ${b('o.dOP_dt')}`,
    `select ${b('i.dIP_dt')} as b, count(*) as admissions from Mast_IP_Admission i with (nolock)
     where ${within('i.dIP_dt', from, to)} and i.bActive = 1 and ${notCensus('i.iPat_id')} group by ${b('i.dIP_dt')}`,
    `select ${b('i.dDisCharge_Dt')} as b, count(*) as discharges from Mast_IP_Admission i with (nolock)
     where ${within('i.dDisCharge_Dt', from, to)} and i.bActive = 1 and ${notCensus('i.iPat_id')} group by ${b('i.dDisCharge_Dt')}`,
    `select ${b('p.dReg_dt')} as b, count(*) as registrations from Mast_Patient p with (nolock)
     where ${within('p.dReg_dt', from, to)} and isnull(p.iPat_Type_id, 0) <> ${CENSUS_PAT_TYPE} group by ${b('p.dReg_dt')}`,
    `select ${b('eo.dEMR_Order_Dt')} as b, count(*) as labTests
     from EMR_Orders eo with (nolock)
     join EMR_Order_Dtl eod with (nolock) on eod.iEMR_Order_id = eo.iEMR_Order_id
     join KMCH_Lab.dbo.Mast_Proc mp with (nolock) on mp.iProc_id = eod.iProc_id and mp.iProc_Group_id <> 79
     where ${within('eo.dEMR_Order_Dt', from, to)} and eod.bFrontOffice_Approval < 2 and ${notCensus('eo.iPat_id')}
       and not exists (select 1 from EMR_Order_Cancel_Req_Dtl c with (nolock) where c.iEMR_Order_Dtl_id = eod.iEMR_Order_Dtl_id and c.bApproved = 1)
     group by ${b('eo.dEMR_Order_Dt')}`,
    `select ${b('eo.dEMR_Rad_Order_Dt')} as b, count(*) as scans
     from EMR_Rad_Orders eo with (nolock)
     join EMR_Rad_Order_Dtl eod with (nolock) on eod.iEMR_Rad_Order_id = eo.iEMR_Rad_Order_id
     join KMCH_Radiology.dbo.Mast_Proc mp with (nolock) on mp.iProc_id = eod.iProc_id
     where ${within('eo.dEMR_Rad_Order_Dt', from, to)} and eod.bFrontOffice_Approval < 2 and ${notCensus('eo.iPat_id')}
       and not exists (select 1 from EMR_Rad_Order_Cancel_Req_Dtl c with (nolock) where c.iEMR_Rad_Order_Dtl_id = eod.iEMR_Rad_Order_Dtl_id and c.bApproved = 1)
     group by ${b('eo.dEMR_Rad_Order_Dt')}`,
  ];
}

const his = (sql, label) => hisQuery(`Use kmch_frontoffice; ${sql}`, { label });

export const hisSource = {
  name: 'his',

  async counts(from, to, by) {
    checkBy(by);
    const out = Object.fromEntries(ACTIVITY_KEYS.map((k) => [k, new Map()]));
    // One at a time: the admin page never takes more than one of the HIS connections.
    for (const sql of hisCountSql(from, to, by)) {
      for (const r of await his(sql, 'adminCounts')) {
        for (const k of ACTIVITY_KEYS) if (r[k] != null) out[k].set(String(r.b), Number(r[k]));
      }
    }
    return out;
  },

  async departments(type, from, to, limit) {
    const [alias, table, column, extra, join] = type === 'OP'
      ? ['o', 'Mast_OP_Admission', 'dOP_dt', ' and o.iAdmission_Cat <> 1', opDept]
      : ['i', 'Mast_IP_Admission', 'dIP_dt', '', ipDept];
    const rows = await his(`select top ${Number(limit) | 0} dp.cDept_Name as department, count(*) as n
     from ${table} ${alias} with (nolock) ${join}
     where ${within(`${alias}.${column}`, from, to)} and ${alias}.bActive = 1${extra} and ${notCensus(`${alias}.iPat_id`)}
     group by dp.cDept_Name order by count(*) desc`, 'adminDepartments');
    return rows.map((r) => ({ department: r.department || 'Not recorded', n: Number(r.n) }));
  },

  async openStays(since) {
    const s = checkStamp(since);
    const [r] = await his(`select sum(case when i.dIP_dt >= '${s}' then 1 else 0 end) as inHospital,
       sum(case when i.dIP_dt < '${s}' then 1 else 0 end) as oldOpenStays
     from Mast_IP_Admission i with (nolock) where i.bActive = 1 and i.dDisCharge_Dt is null and ${notCensus('i.iPat_id')}`, 'adminOpenStays');
    return { inHospital: Number(r?.inHospital ?? 0), oldOpenStays: Number(r?.oldOpenStays ?? 0) };
  },
};
