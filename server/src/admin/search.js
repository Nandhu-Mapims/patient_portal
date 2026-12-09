import { STORE_MODELS } from '../store/models.js';
import { AuditEvent } from '../audit.js';
import { lastSignIn } from '../lastSeen.js';
import { lastSyncedAt } from '../sync/queue.js';
import { mobileQuery, nameQuery } from './searchFields.js';

// Patient search and the patient summary for the admin page. Both read the portal's copy only (never HIS),
// so they stay fast and keep working when HIS is busy or switched off. Census patients are never in the copy.

const Patients = STORE_MODELS.patients;
const Visits = STORE_MODELS.visits;
export const SEARCH_LIMIT = 50;
// A mobile number is often shared by a whole family: every patient under it is listed (up to this many;
// more than that is a placeholder number, e.g. the hospital's own, entered for walk-ins).
export const MOBILE_LIMIT = 200;
export const SEARCH_BY = ['uhid', 'mobile', 'name', 'visit'];

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

// Age today from the date of birth; else the age recorded at registration, marked as such.
export function ageOf(data, now = new Date()) {
  const dob = data?.dob ? new Date(String(data.dob).slice(0, 10)) : null;
  if (dob && !Number.isNaN(dob.getTime()) && dob.getFullYear() > 1900 && dob <= now) {
    let years = now.getFullYear() - dob.getFullYear();
    if (now.getMonth() < dob.getMonth() || (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate())) years--;
    return { years, fromDob: true };
  }
  const n = Number(data?.age);
  return Number.isFinite(n) && n > 0 ? { years: n, fromDob: false } : null;
}

function row(doc, visit) {
  const d = doc.data || {};
  return {
    patId: doc.patId, uhid: doc.uhid || d.uhid, salutation: d.salutation || null, name: d.name || '', sex: d.sex || null,
    age: ageOf(d), relation: d.relation || null, relationName: d.relationName || null, mobile: d.mobile || null, city: d.city || d.area || null, registeredOn: d.registeredOn || null, dead: Boolean(doc.dead),
    ...(visit ? { visit: { type: visit.data?.type, visitNo: visit.data?.visitNo, date: visit.date } } : {}),
  };
}

const PATIENT_FIELDS = { patId: 1, uhid: 1, dead: 1, data: 1 };

// by: uhid | mobile | name | visit (OP / IP number). Returns { results, more }.
export async function searchPatients(by, text) {
  const q = String(text ?? '').trim();
  if (!q) throw badRequest('Type something to search for.');
  if (q.length > 60) throw badRequest('That is too long.');
  let filter;
  const visitsByPat = new Map();
  if (by === 'uhid') {
    if (!/^\d{1,12}$/.test(q)) throw badRequest('A UHID is numbers only.');
    filter = { uhid: q };
  } else if (by === 'mobile') {
    const m = mobileQuery(q);
    if (m.error) throw badRequest(m.error);
    filter = m.filter;
  } else if (by === 'name') {
    const n = nameQuery(q);
    if (n.error) throw badRequest(n.error);
    filter = n.filter;
  } else if (by === 'visit') {
    if (!/^[A-Za-z0-9/-]{1,20}$/.test(q)) throw badRequest('Type the OP or IP number as printed.');
    const values = [...new Set([q, q.toUpperCase(), ...(/^\d+$/.test(q) ? [Number(q)] : [])])];
    const visits = await Visits.find({ 'data.visitNo': { $in: values }, removedAt: null }, { patId: 1, date: 1, 'data.type': 1, 'data.visitNo': 1 })
      .limit(SEARCH_LIMIT).lean();
    for (const v of visits) if (!visitsByPat.has(v.patId)) visitsByPat.set(v.patId, v);
    filter = { patId: { $in: [...visitsByPat.keys()] } };
  } else {
    throw badRequest(`Search by one of: ${SEARCH_BY.join(', ')}.`);
  }
  const limit = by === 'mobile' ? MOBILE_LIMIT : SEARCH_LIMIT;
  const docs = await Patients.find({ ...filter, removedAt: null }, PATIENT_FIELDS).limit(limit + 1).lean();
  const more = docs.length > limit;
  const results = docs.slice(0, limit).map((d) => row(d, visitsByPat.get(d.patId)));
  // Name: alphabetical. Mobile: the family in order of registration (oldest UHID first).
  if (by === 'name') results.sort((a, b) => a.name.localeCompare(b.name) || String(a.uhid).localeCompare(String(b.uhid)));
  if (by === 'mobile') results.sort((a, b) => String(a.registeredOn ?? '').localeCompare(String(b.registeredOn ?? '')) || a.patId - b.patId);
  return { results, more, limit };
}

// Labels for the record counts on the summary (collection -> label), in the order shown.
export const RECORD_LABELS = {
  visits: 'Visits', labTests: 'Lab tests', scanOrders: 'Scans', prescriptions: 'Prescriptions', freeMedicines: 'Free medicines',
  pharmacyBills: 'Pharmacy bills', bills: 'Bills', receipts: 'Receipts', surgeries: 'Surgeries', physio: 'Physiotherapy',
  dischargeSummaries: 'Discharge summaries',
};

// The summary card: who the patient is, their latest visits, how much the copy holds, and their portal use.
export async function patientSummary(patId) {
  const id = Number(patId);
  if (!Number.isSafeInteger(id) || id <= 0) throw badRequest('Bad patient id.');
  const doc = await Patients.findOne({ _id: `pat:${id}`, removedAt: null }).lean();
  if (!doc) return null;
  const d = doc.data || {};
  const [counts, visits, signedIn, synced, activity, photo] = await Promise.all([
    Promise.all(Object.keys(RECORD_LABELS).map(async (name) => [name, await STORE_MODELS[name].countDocuments({ patId: id, removedAt: null })])),
    Visits.find({ patId: id, removedAt: null }).sort({ seq: 1 }).limit(8).lean(),
    lastSignIn(id),
    lastSyncedAt(id),
    AuditEvent.find({ patId: id }, { at: 1, action: 1, staff: 1, status: 1 }).sort({ at: -1 }).limit(15).lean(),
    STORE_MODELS.photos.exists({ patId: id, removedAt: null }),
  ]);
  return {
    patId: id,
    profile: {
      uhid: doc.uhid || d.uhid, salutation: d.salutation || null, name: d.name || '', sex: d.sex || null, dob: d.dob || null, age: ageOf(d),
      relation: d.relation || null, relationName: d.relationName || null, mobile: d.mobile || null, whatsApp: d.whatsApp || null,
      email: d.email || null, bloodGroup: d.bloodGroup || null, abhaId: d.abhaId || null,
      address: [d.address1, d.address2, d.address3, d.area, d.city, d.state, d.pinCode].map((x) => (x == null ? '' : String(x).trim())).filter(Boolean).join(', ') || null,
      registeredOn: d.registeredOn || null, dead: Boolean(doc.dead),
    },
    hasPhoto: Boolean(photo),
    visits: visits.map((v) => ({
      type: v.data?.type, visitNo: v.data?.visitNo, date: v.date, dischargeDate: v.data?.dischargeDate || null,
      department: v.data?.department || null, doctor: v.data?.doctor || null, emergency: Boolean(v.data?.emergency),
    })),
    records: Object.fromEntries(counts),
    portal: {
      lastSignInAt: signedIn,
      activity: activity.map((a) => ({ at: a.at, action: a.action, staff: a.staff || null, status: a.status })),
    },
    copy: { syncedAt: synced || doc.syncedAt || null },
  };
}

export async function patientPhoto(patId) {
  const p = await STORE_MODELS.photos.findOne({ patId: Number(patId), removedAt: null }, { data: 1 }).lean();
  if (!p?.data?.base64) return null;
  return { type: p.data.type || 'image/jpeg', bytes: Buffer.from(p.data.base64, 'base64') };
}

// For the read-only "view as patient": who to open the portal for.
export async function patientForView(patId) {
  const doc = await Patients.findOne({ _id: `pat:${Number(patId)}`, removedAt: null }, { patId: 1, uhid: 1, 'data.name': 1, 'data.uhid': 1 }).lean();
  return doc ? { patId: doc.patId, uhid: doc.uhid || doc.data?.uhid, name: doc.data?.name || '' } : null;
}
