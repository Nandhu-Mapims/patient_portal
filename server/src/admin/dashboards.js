import { AuditEvent } from '../audit.js';
import { LastSeen } from '../lastSeen.js';
import { STORE_MODELS } from '../store/models.js';

// Dashboards for the admin page: counts per day, never patient details.
//   usage     portal use, from the audit log and the last-sign-in records
//   activity  hospital activity, from the portal's copy of HIS (at most ~10 minutes behind; HIS is not asked)
// Answers are kept for a few minutes: the counts run over millions of records.

export const DAY_CHOICES = [7, 14, 30, 90];
const TZ = 'Asia/Kolkata';
const IST_MS = 330 * 60 * 1000;
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map();

async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}
export const clearDashboardCache = () => cache.clear();

// 'YYYY-MM-DD' in India for a time.
export const istDay = (t) => new Date(new Date(t).getTime() + IST_MS).toISOString().slice(0, 10);

// The last `days` days in India, oldest first, and the UTC instant the first one starts.
export function dayRange(days, now = Date.now()) {
  const list = [];
  for (let i = days - 1; i >= 0; i--) list.push(istDay(now - i * 86400000));
  return { list, first: list[0], start: new Date(Date.parse(`${list[0]}T00:00:00Z`) - IST_MS), end: istDay(now + 86400000) };
}

export function checkDays(value) {
  const n = Number(value ?? 14);
  return DAY_CHOICES.includes(n) ? n : 14;
}

// [{ _id: day, n }] -> one number per day of the range (0 for days without any).
const perDay = (list, rows, field = 'n') => {
  const m = new Map(rows.map((r) => [r._id, r[field]]));
  return list.map((d) => m.get(d) ?? 0);
};

const dayOfAt = { $dateToString: { format: '%Y-%m-%d', date: '$at', timezone: TZ } };

export function portalUsage(days) {
  return cached(`usage:${days}`, async () => {
    const { list, start } = dayRange(days);
    const since = { $gte: start };
    const [signIns, views, topPages, staff, ai, total, active7, active30] = await Promise.all([
      AuditEvent.aggregate([
        { $match: { action: 'login', at: since } },
        { $group: { _id: { day: dayOfAt, ok: { $eq: ['$status', 200] } }, n: { $sum: 1 }, pats: { $addToSet: '$patId' } } },
      ]),
      AuditEvent.aggregate([
        { $match: { action: /^view\./, at: since, staff: null } },
        { $group: { _id: dayOfAt, n: { $sum: 1 } } },
      ]),
      AuditEvent.aggregate([
        { $match: { action: /^view\./, at: since, staff: null } },
        { $group: { _id: '$action', n: { $sum: 1 } } },
        { $sort: { n: -1 } },
        { $limit: 10 },
      ]),
      AuditEvent.aggregate([
        { $match: { action: /^admin\./, at: since } },
        { $group: { _id: '$action', n: { $sum: 1 } } },
      ]),
      AuditEvent.countDocuments({ action: 'insights.analysis', at: since, status: 200 }),
      LastSeen.estimatedDocumentCount(),
      LastSeen.countDocuments({ lastSignInAt: { $gte: new Date(Date.now() - 7 * 86400000) } }),
      LastSeen.countDocuments({ lastSignInAt: { $gte: new Date(Date.now() - 30 * 86400000) } }),
    ]);
    const ok = signIns.filter((r) => r._id.ok).map((r) => ({ _id: r._id.day, n: r.n, p: r.pats.filter((x) => x != null).length }));
    const failed = signIns.filter((r) => !r._id.ok).map((r) => ({ _id: r._id.day, n: r.n }));
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    const series = { signIns: perDay(list, ok), patients: perDay(list, ok, 'p'), failed: perDay(list, failed), pageViews: perDay(list, views) };
    return {
      days: list,
      series,
      totals: {
        signIns: sum(series.signIns), failed: sum(series.failed), pageViews: sum(series.pageViews), aiAnalyses: ai,
        everSignedIn: total, active7, active30,
      },
      topPages: topPages.map((r) => ({ action: r._id, n: r.n })),
      staff: Object.fromEntries(staff.map((r) => [r._id, r.n])),
      at: new Date(),
    };
  });
}

// Per day from a store collection's `date` (HIS local time, 'YYYY-MM-DDThh:mm:ss').
function countByDay(model, field, first, end, extra = {}) {
  return model.aggregate([
    { $match: { ...extra, [field]: { $gte: first, $lt: end }, removedAt: null } },
    { $group: { _id: { $substrBytes: [`$${field}`, 0, 10] }, n: { $sum: 1 } } },
  ]);
}

export function hospitalActivity(days) {
  return cached(`activity:${days}`, async () => {
    const { list, first, end } = dayRange(days);
    const V = STORE_MODELS.visits;
    const [visits, discharges, registrations, lab, scans, departments, inHospital] = await Promise.all([
      V.aggregate([
        { $match: { date: { $gte: first, $lt: end }, removedAt: null } },
        { $group: {
          _id: { day: { $substrBytes: ['$date', 0, 10] }, type: '$data.type', er: { $in: ['$data.emergency', [1, true, '1']] } },
          n: { $sum: 1 },
        } },
      ]),
      countByDay(V, 'data.dischargeDate', first, end, { 'data.type': 'IP' }),
      countByDay(STORE_MODELS.patients, 'date', first, end),
      countByDay(STORE_MODELS.labTests, 'date', first, end),
      countByDay(STORE_MODELS.scanOrders, 'date', first, end),
      V.aggregate([
        { $match: { date: { $gte: first, $lt: end }, removedAt: null, 'data.type': 'OP' } },
        { $group: { _id: '$data.department', n: { $sum: 1 } } },
        { $sort: { n: -1 } },
        { $limit: 10 },
      ]),
      // Admitted in the last 60 days and not yet discharged (older open stays are left-over records).
      V.countDocuments({ 'data.type': 'IP', 'data.dischargeDate': null, removedAt: null, date: { $gte: istDay(Date.now() - 60 * 86400000) } }),
    ]);
    const pick = (fn) => visits.filter((r) => fn(r._id)).reduce((m, r) => m.set(r._id.day, (m.get(r._id.day) ?? 0) + r.n), new Map());
    const asRows = (m) => [...m].map(([_id, n]) => ({ _id, n }));
    const series = {
      opVisits: perDay(list, asRows(pick((k) => k.type === 'OP'))),
      emergency: perDay(list, asRows(pick((k) => k.er))),
      admissions: perDay(list, asRows(pick((k) => k.type === 'IP'))),
      discharges: perDay(list, discharges),
      registrations: perDay(list, registrations),
      labTests: perDay(list, lab),
      scans: perDay(list, scans),
    };
    const totals = Object.fromEntries(Object.entries(series).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0)]));
    return {
      days: list,
      series,
      totals,
      today: Object.fromEntries(Object.entries(series).map(([k, v]) => [k, v.at(-1)])),
      inHospital,
      departments: departments.map((r) => ({ department: r._id || 'Not recorded', n: r.n })),
      at: new Date(),
    };
  });
}

// The audit log, newest first, 100 at a time (`before`: the `at` of the last one shown).
export const AUDIT_KINDS = {
  all: {},
  signin: { action: 'login' },
  patient: { action: /^(view|insights)\./, staff: null },
  admin: { $or: [{ action: /^admin\./ }, { staff: { $ne: null } }] },
  monitor: { action: /^monitor-/ },
};
export async function auditLog({ kind = 'all', staff, uhid, day, before } = {}) {
  const filter = { ...(AUDIT_KINDS[kind] || {}) };
  if (staff) filter.staff = String(staff).trim().toLowerCase();
  if (uhid) filter.uhid = String(uhid).trim();
  const at = {};
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const start = new Date(Date.parse(`${day}T00:00:00Z`) - IST_MS);
    at.$gte = start;
    at.$lt = new Date(start.getTime() + 86400000);
  }
  if (before && !Number.isNaN(Date.parse(before))) {
    const b = new Date(before);
    at.$lt = at.$lt && at.$lt < b ? at.$lt : b;
  }
  if (Object.keys(at).length) filter.at = at;
  const rows = await AuditEvent.find(filter, { at: 1, action: 1, staff: 1, uhid: 1, path: 1, status: 1, ip: 1, ms: 1 })
    .sort({ at: -1 }).limit(101).lean();
  return {
    events: rows.slice(0, 100).map(({ _id, ...r }) => ({ id: String(_id), ...r })),
    more: rows.length > 100,
  };
}
