import mongoose from 'mongoose';
import { config } from '../config.js';
import { getProfile, getLabBloodGroup, getPhoto, findPatientsByUhid } from '../his/queries/patient.js';
import { listVisits, getOwnedStay } from '../his/queries/visits.js';
import { listLabTests } from '../his/queries/lab.js';
import { getLabResult, getLabTrend } from '../his/queries/labResults.js';
import { listRadiology } from '../his/queries/radiology.js';
import { listPrescriptions } from '../his/queries/prescriptions.js';
import { listFreeMedicines, listPharmacyBills } from '../his/queries/pharmacy.js';
import { listBills, getBillLines, listReceipts } from '../his/queries/billing.js';
import { listInsurance, insuranceView } from '../his/queries/insurance.js';
import { listSurgeries } from '../his/queries/surgery.js';
import { listPhysio } from '../his/queries/physio.js';
import { getStayDetails, getCurrentAdmission, EMPTY_STAY_DETAILS } from '../his/queries/stay.js';
import { listDischargeSummaries } from '../his/queries/discharge.js';
import {
  recentLabValues, listVitals, listMedicineGenerics, listDiagnosisCodes, listBilledPackages,
  testsInWindow, newestResultFirst, diagnosesForStays, sinceDayOnly,
} from '../insights/queries.js';
import { STORE_MODELS } from '../store/models.js';
import { isCovered } from '../store/coverage.js';
import { storeList, storeDoc } from '../store/read.js';

// Where each portal page gets its records (docs/data-store-plan.md, section 7). Per module, set in .env:
//   live        read HIS, as before (default)
//   store       read only the portal's own copy (when HIS is closed)
//   store+live  read the copy when this patient has been copied, else HIS; HIS also when the copy's
//               database is unreachable (trial mode)
// Pages call these functions instead of the HIS query modules, so switching is a setting, not a code change.
// The module names are the sync worker's (src/sync/modules.js): coverage is kept per module.

export const MODES = ['live', 'store', 'store+live'];

export function modeFor(module) {
  return config.dataSource[module] || config.dataSource.default || 'live';
}

const storeReady = () => mongoose.connection.readyState === 1;

// Does any page read the portal's copy (store or store+live)?
export function usesCopy() {
  return Object.values(config.dataSource).some((m) => m && m !== 'live');
}

// Pure: which source answers, given the mode and whether the copy can be used for this patient.
export function chooseSource(mode, { ready, covered }) {
  if (mode === 'store') return 'store';
  if (mode === 'store+live') return ready && covered ? 'store' : 'live';
  return 'live';
}

// Which source a module would use for this patient right now ('store' or 'live').
export async function sourceFor(module, patId) {
  const mode = modeFor(module);
  if (mode !== 'store+live') return chooseSource(mode, {});
  const ready = storeReady();
  let covered = false;
  if (ready) {
    try { covered = await isCovered(module, patId); } catch (err) {
      console.warn(`[records] coverage check failed for ${module}: ${err.message}`);
    }
  }
  return chooseSource(mode, { ready, covered });
}

async function read(module, patId, { live, store }) {
  const mode = modeFor(module);
  if (mode === 'live') return live();
  if (mode === 'store') return store();
  if ((await sourceFor(module, patId)) === 'live') return live();
  try {
    return await store();
  } catch (err) {
    console.warn(`[records] copy unreadable for ${module}, reading HIS: ${err.message}`);
    return live();
  }
}

// --- copy readers: the same objects the HIS query functions return --------------------------------

const dataOf = async (collection, id, patId, fallback = null) => (await storeDoc(collection, id, patId))?.data ?? fallback;

export const storeVisits = (patId) => storeList('visits', patId);
export const storeProfile = (patId) => dataOf('patients', `pat:${Number(patId)}`, patId);

// The trend of one component (getLabTrend's answer) from the points kept with each copied result.
// Same order as HIS: by date, ties by result id; the name is that of the first result row.
export async function storeLabTrend(patId, paramId) {
  const docs = await STORE_MODELS.labResults.find(
    { patId: Number(patId), removedAt: null, 'trend.paramId': Number(paramId) }, { trend: 1 },
  ).lean();
  const points = docs.flatMap((d) => d.trend.filter((p) => p.paramId === Number(paramId)));
  if (!points.length) return null;
  const first = [...points].sort((a, b) => a.resultId - b.resultId)[0];
  points.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.resultId - b.resultId);
  return {
    paramId: String(Number(paramId)), // as getLabTrend returns it (text, from the SQL-safe id)
    name: first.name,
    unit: points.at(-1).unit,
    points: points.map(({ paramId: _p, name: _n, resultId: _r, range: _g, critLow: _l, critHigh: _h, ...p }) => p),
  };
}

// AI Health Insights: recentLabValues' answer from the points kept with each copied result.
export async function storeLabValues(patId, tests, sinceDay) {
  const ids = testsInWindow(tests, sinceDay).map((t) => `labres:${t.itemId}`);
  if (!ids.length) return [];
  const docs = await STORE_MODELS.labResults.find({ _id: { $in: ids }, patId: Number(patId), removedAt: null }, { trend: 1 }).lean();
  return docs.flatMap((d) => d.trend || []).sort(newestResultFirst)
    .map(({ paramId, name, testName, date, value, display, unit, range, flag, critLow, critHigh }) => (
      { paramId, name, testName, date, value, display, unit, range, flag, critLow, critHigh }));
}

// The patient's other Insights rows in the copy (sync module `insights`), or none.
export const storeInsightRows = (patId) => dataOf('insightRecords', `ai:${Number(patId)}`, patId, {});

// The copy's own record of one stay, in getOwnedStay's shape (ownership: the stay is on this patient).
async function storeOwnedStay(patId, ipId) {
  const v = await dataOf('visits', `ip:${Number(ipId)}`, patId);
  return v ? { ipId: v.id, ipNo: v.visitNo, admittedOn: v.date, dischargedOn: v.dischargeDate } : null;
}

async function storePhoto(patId) {
  const p = await dataOf('photos', `photo:${Number(patId)}`, patId);
  return p ? { type: p.type, bytes: Buffer.from(p.base64, 'base64') } : null;
}

// Sign-in from the copy: findPatientsByUhid's answer (census entries are never in the copy).
export async function storeFindByUhid(uhid) {
  const docs = await STORE_MODELS.patients.find({ uhid: String(uhid).trim(), removedAt: null }).limit(5).lean();
  return docs.map((d) => ({ patId: d.patId, uhid: d.data.uhid, name: d.data.name, dead: d.dead ? 1 : 0 }));
}

// --- what the pages call ----------------------------------------------------------------------------

export const records = {
  profile: (id) => read('patients', id, { live: () => getProfile(id), store: () => storeProfile(id) }),
  photo: (id) => read('photos', id, { live: () => getPhoto(id), store: () => storePhoto(id) }),
  visits: (id) => read('visits', id, { live: () => listVisits(id), store: () => storeVisits(id) }),
  ownedStay: (id, ipId) => read('visits', id, { live: () => getOwnedStay(id, ipId), store: () => storeOwnedStay(id, ipId) }),

  labTests: (id) => read('lab', id, { live: () => listLabTests(id), store: () => storeList('labTests', id) }),
  labResult: (id, itemId) => read('lab', id, {
    live: () => getLabResult(id, itemId), store: () => dataOf('labResults', `labres:${Number(itemId)}`, id),
  }),
  labTrend: (id, paramId) => read('lab', id, {
    live: async () => getLabTrend(id, paramId, await listLabTests(id)), store: () => storeLabTrend(id, paramId),
  }),
  bloodGroup: (id) => read('lab', id, { live: () => getLabBloodGroup(id), store: () => dataOf('bloodGroups', `bg:${Number(id)}`, id) }),
  scanOrders: (id) => read('scans', id, { live: () => listRadiology(id), store: () => storeList('scanOrders', id) }),

  prescriptions: (id) => read('medicines', id, { live: () => listPrescriptions(id), store: () => storeList('prescriptions', id) }),
  freeMedicines: (id) => read('medicines', id, { live: () => listFreeMedicines(id), store: () => storeList('freeMedicines', id) }),
  pharmacyBills: (id) => read('pharmacyBills', id, { live: () => listPharmacyBills(id), store: () => storeList('pharmacyBills', id) }),

  bills: (id) => read('bills', id, { live: () => listBills(id), store: () => storeList('bills', id) }),
  billLines: (id, type, billId) => read('bills', id, {
    live: () => getBillLines(id, type, billId), store: () => dataOf('billLines', `lines:${type}:${Number(billId)}`, id, []),
  }),
  receipts: (id) => read('bills', id, { live: () => listReceipts(id), store: () => storeList('receipts', id) }),
  insurance: (id) => read('insurance', id, { live: () => listInsurance(id), store: () => dataOf('insurance', `ins:${Number(id)}`, id, insuranceView([])) }),

  surgeries: (id) => read('surgeries', id, { live: () => listSurgeries(id), store: () => storeList('surgeries', id) }),
  physio: (id) => read('physio', id, { live: () => listPhysio(id), store: () => storeList('physio', id) }),
  stayDetails: (id, ipId) => read('stays', id, {
    live: () => getStayDetails(id, ipId), store: () => dataOf('stayDetails', `stay:${Number(ipId)}`, id, { ...EMPTY_STAY_DETAILS }),
  }),
  dischargeSummaries: (id) => read('discharge', id, { live: () => listDischargeSummaries(id), store: () => storeList('dischargeSummaries', id) }),

  // AI Health Insights inputs (src/insights/queries.js).
  insightLabs: (id, tests, since) => read('lab', id, {
    live: () => recentLabValues(tests, since), store: () => storeLabValues(id, tests, since),
  }),
  insightVitals: (id, since) => read('insights', id, {
    live: () => listVitals(id, since), store: async () => sinceDayOnly((await storeInsightRows(id)).vitals, since),
  }),
  insightMedicines: (id, since) => read('insights', id, {
    live: () => listMedicineGenerics(id, since), store: async () => sinceDayOnly((await storeInsightRows(id)).medicines, since),
  }),
  insightDiagnoses: (id, ipIds) => read('insights', id, {
    live: () => listDiagnosisCodes(id, ipIds), store: async () => diagnosesForStays((await storeInsightRows(id)).diagnoses, ipIds),
  }),
  insightPackages: (id) => read('insights', id, {
    live: () => listBilledPackages(id), store: async () => (await storeInsightRows(id)).packages ?? [],
  }),

  // The admission happening now is only ever live: it changes by the hour, and when HIS is closed
  // (every module on `store`) nobody is admitted.
  admission: (id) => (modeFor('visits') === 'store' ? null : getCurrentAdmission(id)),

  // Sign-in. store+live: the copy when it has this UHID, else HIS (a patient registered since the last scan).
  findByUhid: async (uhid) => {
    const mode = modeFor('patients');
    if (mode === 'live' || (mode === 'store+live' && !storeReady())) return findPatientsByUhid(uhid);
    const copy = await storeFindByUhid(uhid).catch(() => []);
    if (mode === 'store' || copy.length) return copy;
    return findPatientsByUhid(uhid);
  },
};

// A stay's discharge summary (cleaned HTML) from the copy, only if it belongs to this patient. The caller shows
// it only when it is final (summaryIsFinal).
export async function storeDischargeSummary(patId, ipId) {
  const docs = await STORE_MODELS.dischargeSummaries.find({
    patId: Number(patId), removedAt: null, 'data.ipId': Number(ipId),
  }).sort({ seq: 1 }).lean();
  const d = docs[0];
  return d ? { summary: d.data, html: d.html || '' } : null;
}
