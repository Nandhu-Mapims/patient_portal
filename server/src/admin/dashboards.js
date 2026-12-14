import { AuditEvent } from '../audit.js';
import { LastSeen } from '../lastSeen.js';
import { config } from '../config.js';
import { hisConnected } from '../control.js';
import { ACTIVITY_KEYS, EMERGENCY_DEPT, IN_HOSPITAL_DAYS, hisSource, storeSource } from './activitySources.js';

export { ACTIVITY_KEYS, EMERGENCY_DEPT, IN_HOSPITAL_DAYS };

// Dashboards for the admin page: counts only, never patient details.
//   usage     portal use, from the audit log and the last-sign-in records
//   activity  hospital activity, live from HIS while it is connected, else from the portal's copy of HIS
//             (src/admin/activitySources.js: both count by the same rules)
// A period is today, yesterday (per hour, compared with the same day last week) or the last 7/14/30/90 days (per
// day, compared with the days just before). Answers are kept for a minute (today) or five (the rest).

export const PERIODS = ['today', 'yesterday', '7', '14', '30', '90'];
export const DAY_CHOICES = [7, 14, 30, 90];
const TZ = 'Asia/Kolkata';
const IST_MS = 330 * 60 * 1000;
const DAY_MS = 86400000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// One answer per key for a while; callers arriving meanwhile share the same work.
const cache = new Map();
function cached(key, ms, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.promise;
  const promise = fn();
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  return promise;
}
export const clearDashboardCache = () => cache.clear();

// 'YYYY-MM-DD' in India for a time; 'YYYY-MM-DDTHH:MM:SS' in India for a time.
export const istDay = (t) => new Date(new Date(t).getTime() + IST_MS).toISOString().slice(0, 10);
export const istStamp = (t) => new Date(new Date(t).getTime() + IST_MS).toISOString().slice(0, 19);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const atStart = (day) => `${day}T00:00:00`;
const utcOf = (stamp) => new Date(Date.parse(`${stamp}Z`) - IST_MS);
const weekdayOf = (day) => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
const dayText = (day) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

// The last `days` days in India, oldest first, and the UTC instant the first one starts.
export function dayRange(days, now = Date.now()) {
  const list = [];
  for (let i = days - 1; i >= 0; i--) list.push(istDay(now - i * DAY_MS));
  return { list, first: list[0], start: utcOf(atStart(list[0])), end: addDays(list.at(-1), 1) };
}
// The same number of days just before the range: the "previous period" the tiles compare with.
export const previousRange = (days, now = Date.now()) => dayRange(days, now - days * DAY_MS);

export function checkDays(value) {
  const n = Number(value ?? 14);
  return DAY_CHOICES.includes(n) ? n : 14;
}
export function checkPeriod(value) {
  const s = String(value ?? 'today');
  return PERIODS.includes(s) ? s : 'today';
}

// What a period covers: from..to (local stamps, `to` not included), its buckets, and what it is compared with.
export function periodRange(period, now = Date.now()) {
  if (period === 'today' || period === 'yesterday') {
    const live = period === 'today';
    const day = istDay(live ? now : now - DAY_MS);
    const before = addDays(day, -7);
    const to = live ? istStamp(now) : atStart(addDays(day, 1));
    const lastHour = live ? Number(to.slice(11, 13)) : 23;
    return {
      period, by: 'hour', day,
      buckets: Array.from({ length: lastHour + 1 }, (_, h) => String(h).padStart(2, '0')),
      from: atStart(day), to,
      prev: { from: atStart(before), to: live ? `${before}${to.slice(10)}` : atStart(addDays(before, 1)) },
      compare: live ? `same time last ${weekdayOf(before)}` : `${weekdayOf(before)} ${dayText(before)}`,
    };
  }
  const days = checkDays(period);
  const r = dayRange(days, now);
  const prevFirst = addDays(r.first, -days);
  return {
    period, by: 'day', days,
    buckets: r.list,
    from: atStart(r.first), to: atStart(r.end),
    prev: { from: atStart(prevFirst), to: atStart(r.first) },
    compare: `previous ${days} days`,
  };
}

const sumMap = (m) => [...m.values()].reduce((a, b) => a + b, 0);
const sumOver = (m, keys) => keys.reduce((s, k) => s + (m.get(k) ?? 0), 0);

// ---- portal usage (the portal's own records) ----
const bucketAt = (by) => ({ $dateToString: { format: by === 'day' ? '%Y-%m-%d' : '%H', date: '$at', timezone: TZ } });

async function usageCounts(from, to, by) {
  const at = { $gte: utcOf(from), $lt: utcOf(to) };
  const [signIns, views] = await Promise.all([
    AuditEvent.aggregate([
      { $match: { action: 'login', at } },
      { $group: { _id: { b: bucketAt(by), ok: { $eq: ['$status', 200] } }, n: { $sum: 1 }, pats: { $addToSet: '$patId' } } },
    ]),
    AuditEvent.aggregate([
      { $match: { action: /^view\./, at, staff: null } },
      { $group: { _id: bucketAt(by), n: { $sum: 1 } } },
    ]),
  ]);
  const ok = signIns.filter((r) => r._id.ok);
  return {
    signIns: new Map(ok.map((r) => [r._id.b, r.n])),
    patients: new Map(ok.map((r) => [r._id.b, r.pats.filter((x) => x != null).length])),
    failed: new Map(signIns.filter((r) => !r._id.ok).map((r) => [r._id.b, r.n])),
    pageViews: new Map(views.map((r) => [r._id, r.n])),
  };
}

export function portalUsage(period) {
  const p = checkPeriod(period);
  return cached(`usage:${p}`, p === 'today' ? 60000 : 300000, async () => {
    const r = periodRange(p);
    const at = { $gte: utcOf(r.from), $lt: utcOf(r.to) };
    const [cur, prev, topPages, staff, ai, total, active7, active30] = await Promise.all([
      usageCounts(r.from, r.to, r.by),
      usageCounts(r.prev.from, r.prev.to, 'day'),
      AuditEvent.aggregate([
        { $match: { action: /^view\./, at, staff: null } },
        { $group: { _id: '$action', n: { $sum: 1 } } },
        { $sort: { n: -1 } },
        { $limit: 10 },
      ]),
      AuditEvent.aggregate([{ $match: { action: /^admin\./, at } }, { $group: { _id: '$action', n: { $sum: 1 } } }]),
      AuditEvent.countDocuments({ action: 'insights.analysis', at, status: 200 }),
      LastSeen.estimatedDocumentCount(),
      LastSeen.countDocuments({ lastSignInAt: { $gte: new Date(Date.now() - 7 * DAY_MS) } }),
      LastSeen.countDocuments({ lastSignInAt: { $gte: new Date(Date.now() - 30 * DAY_MS) } }),
    ]);
    const series = Object.fromEntries(Object.entries(cur).map(([k, m]) => [k, r.buckets.map((b) => m.get(b) ?? 0)]));
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    return {
      period: p, by: r.by, buckets: r.buckets, days: r.by === 'day' ? r.buckets : undefined, compare: r.compare,
      series,
      totals: {
        signIns: sum(series.signIns), failed: sum(series.failed), pageViews: sum(series.pageViews), aiAnalyses: ai,
        everSignedIn: total, active7, active30,
      },
      previous: { signIns: sumMap(prev.signIns), failed: sumMap(prev.failed), pageViews: sumMap(prev.pageViews) },
      topPages: topPages.map((x) => ({ action: x._id, n: x.n })),
      staff: Object.fromEntries(staff.map((x) => [x._id, x.n])),
      at: new Date(),
    };
  });
}

// ---- hospital activity ----
async function activityFrom(src, r, now) {
  // One step after another, so that counting from HIS uses one HIS connection at a time.
  let cur;
  let previous;
  if (r.by === 'day') {
    const all = await src.counts(r.prev.from, r.to, 'day'); // the previous days and these, in one go
    const prevDays = [];
    for (let d = r.prev.from.slice(0, 10); d < r.from.slice(0, 10); d = addDays(d, 1)) prevDays.push(d);
    cur = all;
    previous = Object.fromEntries(ACTIVITY_KEYS.map((k) => [k, sumOver(all[k], prevDays)]));
  } else {
    cur = await src.counts(r.from, r.to, 'hour');
    const before = await src.counts(r.prev.from, r.prev.to, 'day');
    previous = Object.fromEntries(ACTIVITY_KEYS.map((k) => [k, sumMap(before[k])]));
  }
  const departments = await src.departments('OP', r.from, r.to, 10);
  const ipDepartments = await src.departments('IP', r.from, r.to, 8);
  const open = await src.openStays(atStart(istDay(now - IN_HOSPITAL_DAYS * DAY_MS)));

  const series = Object.fromEntries(ACTIVITY_KEYS.map((k) => [k, r.buckets.map((b) => cur[k].get(b) ?? 0)]));
  series.opReview = series.opVisits.map((n, i) => n - series.opNew[i]);
  const totals = Object.fromEntries(Object.entries(series).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0)]));
  return {
    series,
    totals,
    previous,
    // Per-day periods: the last day is today.
    today: r.by === 'day' ? Object.fromEntries(Object.entries(series).map(([k, v]) => [k, v.at(-1)])) : undefined,
    inHospital: open.inHospital,
    oldOpenStays: open.oldOpenStays,
    inHospitalDays: IN_HOSPITAL_DAYS,
    departments,
    ipDepartments,
  };
}

async function hisUsable() {
  if (!config.his.url) return { ok: false, note: 'HIS is not set up here' };
  if (!(await hisConnected())) return { ok: false, note: 'HIS is switched off on the monitor page' };
  return { ok: true };
}

export function hospitalActivity(period) {
  const p = checkPeriod(period);
  return cached(`activity:${p}`, p === 'today' ? 60000 : 300000, async () => {
    const now = Date.now();
    const r = periodRange(p, now);
    const head = { period: p, by: r.by, buckets: r.buckets, days: r.by === 'day' ? r.buckets : undefined, day: r.day, compare: r.compare };
    const use = await hisUsable();
    let note = use.note ?? null;
    if (use.ok) {
      try {
        return { ...head, ...(await activityFrom(hisSource, r, now)), source: 'his', at: new Date() };
      } catch (err) {
        console.warn(`[admin] live counts from HIS failed, showing the copy: ${err.message}`);
        note = 'HIS did not answer';
      }
    }
    return { ...head, ...(await activityFrom(storeSource, r, now)), source: 'copy', sourceNote: note, at: new Date() };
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
