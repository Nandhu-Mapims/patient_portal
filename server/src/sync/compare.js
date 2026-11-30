import mongoose from 'mongoose';
import { config } from '../config.js';
import { getProfile, getLabBloodGroup, getPhoto, findPatientsByUhid } from '../his/queries/patient.js';
import { listVisits } from '../his/queries/visits.js';
import { listLabTests } from '../his/queries/lab.js';
import { getLabResult, getLabTrend } from '../his/queries/labResults.js';
import { listRadiology } from '../his/queries/radiology.js';
import { listPrescriptions } from '../his/queries/prescriptions.js';
import { listFreeMedicines, listPharmacyBills } from '../his/queries/pharmacy.js';
import { listBills, getBillLines, listReceipts } from '../his/queries/billing.js';
import { listInsurance, insuranceView } from '../his/queries/insurance.js';
import { listSurgeries } from '../his/queries/surgery.js';
import { listPhysio } from '../his/queries/physio.js';
import { getStayDetails, EMPTY_STAY_DETAILS } from '../his/queries/stay.js';
import { listDischargeSummaries } from '../his/queries/discharge.js';
import { StorePatient } from '../store/models.js';
import { isCovered } from '../store/coverage.js';
import { storeList, storeDoc } from '../store/read.js';
import { diffLists } from './diff.js';
import { storeLabTrend, storeFindByUhid, storeLabValues, storeInsightRows } from '../records/index.js';
import { recentLabValues, listVitals, listMedicineGenerics, listDiagnosisCodes, listBilledPackages, sinceDayOnly, diagnosesForStays } from '../insights/queries.js';
import { addMonths, todayIst, LAB_MONTHS } from '../insights/snapshot.js';
import { STORE_MODELS } from '../store/models.js';

// Comparison tool (docs/data-store-plan.md, section 7): for sampled patients, compares what each page gets
// from live HIS with what it would get from the copy. Prints counts, record ids and field NAMES only,
// never values. A check is ready for `store` when no sampled patient has a real mismatch.
//   npm run compare -- [--sample 300] [--checks visits,labTests] [--uhids <UHID>,<UHID>] [--recent 100] [--details 15]
//   --recent N: the N patients the sync worker re-copied most recently (checks the incremental sync)
//   --queue: put patients with mismatches on the sync worker's queue (repair)

const MAX_DETAIL = () => Number(opt.details || 15); // per patient: lab results, bill lines, stays checked
const list = (collection, keyOf, live) => ({ collection, keyOf, run: async (id) => diffLists(await live(id), await storeList(collection, id), keyOf) });
const one = (fn) => async (id) => {
  const [live, copy] = await fn(id);
  return diffLists(live == null ? [] : [live], copy == null ? [] : [copy], () => 'record');
};
// Per-record pages (one lab result, one bill's lines, one stay): the live page function vs the copy's record.
const each = (items, liveOf, copyOf) => async (id) => {
  const keys = (await items(id)).slice(0, MAX_DETAIL());
  const live = [];
  const copy = [];
  for (const k of keys) {
    const [l, c] = await Promise.all([liveOf(id, k), copyOf(id, k)]);
    if (l != null) live.push({ k: String(k), v: l });
    if (c != null) copy.push({ k: String(k), v: c });
  }
  return diffLists(live, copy, (x) => x.k, { dateOf: () => null });
};

// check name -> { module (for coverage), run(patId) -> diffLists result }
const CHECKS = {
  patients: { module: 'patients', run: one(async (id) => [await getProfile(id), (await storeDoc('patients', `pat:${id}`, id))?.data]) },
  visits: { module: 'visits', ...list('visits', (v) => `${v.type}:${v.id}`, listVisits) },
  labTests: { module: 'lab', ...list('labTests', (t) => t.itemId, listLabTests) },
  labResults: {
    module: 'lab',
    run: each(async (id) => (await listLabTests(id)).map((t) => t.itemId),
      (id, item) => getLabResult(id, item), async (id, item) => (await storeDoc('labResults', `labres:${item}`, id))?.data),
  },
  labTrend: {
    module: 'lab',
    run: async (id) => {
      const docs = await STORE_MODELS.labResults.find({ patId: id, removedAt: null }, { trend: 1 }).lean();
      const params = [...new Set(docs.flatMap((d) => (d.trend || []).map((p) => p.paramId)))].slice(0, MAX_DETAIL());
      const tests = params.length ? await listLabTests(id) : [];
      return each(async () => params, (pid, param) => getLabTrend(pid, param, tests), (pid, param) => storeLabTrend(pid, param))(id);
    },
  },
  signIn: {
    module: 'patients',
    run: async (id) => {
      const uhid = (await StorePatient.findById(`pat:${id}`, { uhid: 1 }).lean())?.uhid;
      const key = (r) => r.patId;
      return diffLists(uhid ? await findPatientsByUhid(uhid) : [], uhid ? await storeFindByUhid(uhid) : [], key, { dateOf: () => null });
    },
  },
  bloodGroup: { module: 'lab', run: one(async (id) => [await getLabBloodGroup(id), (await storeDoc('bloodGroups', `bg:${id}`, id))?.data]) },
  scanOrders: { module: 'scans', ...list('scanOrders', (r) => r.itemId, listRadiology) },
  prescriptions: { module: 'medicines', ...list('prescriptions', (p) => p.presId, listPrescriptions) },
  freeMedicines: { module: 'medicines', ...list('freeMedicines', (i) => i.issueId, listFreeMedicines) },
  pharmacyBills: { module: 'pharmacyBills', ...list('pharmacyBills', (b) => b.issueId, listPharmacyBills) },
  bills: { module: 'bills', ...list('bills', (b) => `${b.type}:${b.billId}`, listBills) },
  billLines: {
    module: 'bills',
    run: each(async (id) => (await listBills(id)).map((b) => `${b.type}:${b.billId}`),
      (id, key) => getBillLines(id, key.split(':')[0], key.split(':')[1]),
      async (id, key) => (await storeDoc('billLines', `lines:${key}`, id))?.data ?? []),
  },
  receipts: { module: 'bills', ...list('receipts', (r) => r.key, listReceipts) },
  insurance: { module: 'insurance', run: one(async (id) => [await listInsurance(id), (await storeDoc('insurance', `ins:${id}`, id))?.data ?? insuranceView([])]) },
  surgeries: { module: 'surgeries', ...list('surgeries', (s) => s.id, listSurgeries) },
  physio: { module: 'physio', ...list('physio', (s) => s.id, listPhysio) },
  stayDetails: {
    module: 'stays',
    run: each(async (id) => (await listVisits(id)).filter((v) => v.type === 'IP').map((v) => v.id),
      (id, ipId) => getStayDetails(id, ipId), async (id, ipId) => (await storeDoc('stayDetails', `stay:${ipId}`, id))?.data ?? { ...EMPTY_STAY_DETAILS }),
  },
  dischargeSummaries: { module: 'discharge', ...list('dischargeSummaries', (d) => d.summaryId, listDischargeSummaries) },
  insightLabs: {
    module: 'lab',
    run: one(async (id) => {
      const tests = await listLabTests(id);
      const since = addMonths(todayIst(), -LAB_MONTHS);
      return [await recentLabValues(tests, since), await storeLabValues(id, tests, since)];
    }),
  },
  insightRows: {
    module: 'insights',
    run: one(async (id) => {
      const since = addMonths(todayIst(), -LAB_MONTHS);
      const ipIds = (await listVisits(id)).filter((v) => v.type === 'IP').map((v) => v.id);
      const [vitals, medicines, diagnoses, packages, c] = await Promise.all([
        listVitals(id, since), listMedicineGenerics(id, since), listDiagnosisCodes(id, ipIds), listBilledPackages(id), storeInsightRows(id)]);
      return [{ vitals, medicines, diagnoses, packages }, {
        vitals: sinceDayOnly(c.vitals, since), medicines: sinceDayOnly(c.medicines, since),
        diagnoses: diagnosesForStays(c.diagnoses, ipIds), packages: c.packages ?? [] }];
    }),
  },
  photo: {
    module: 'photos',
    run: one(async (id) => {
      const live = await getPhoto(id);
      return [live && { type: live.type, base64: live.bytes.toString('base64') }, (await storeDoc('photos', `photo:${id}`, id))?.data];
    }),
  },
};

let opt = {};
function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) o[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return o;
}

async function samplePatients(n) {
  const rows = await StorePatient.aggregate([{ $match: { removedAt: null } }, { $sample: { size: n } }, { $project: { patId: 1 } }]);
  return rows.map((r) => r.patId);
}

async function main() {
  opt = parseArgs(process.argv.slice(2));
  const names = String(opt.checks || Object.keys(CHECKS).join(',')).split(',');
  if (!names.every((m) => CHECKS[m])) throw new Error(`--checks: ${Object.keys(CHECKS).join(', ')}`);
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  try {
    let patIds;
    if (opt.recent) {
      const { PatientSync } = await import('./queue.js');
      patIds = (await PatientSync.find().sort({ at: -1 }).limit(Number(opt.recent)).lean()).map((r) => r._id);
    } else if (opt.uhids) {
      patIds = [];
      for (const u of String(opt.uhids).split(',')) patIds.push(...(await findPatientsByUhid(u.trim())).map((r) => r.patId));
    } else {
      patIds = await samplePatients(Number(opt.sample || 300));
    }
    console.log(`[compare] ${patIds.length} patients, checks: ${names.join(', ')}`);
    let failed = false;
    const toQueue = new Map(); // patId -> modules with a real mismatch (--queue)
    for (const name of names) {
      const check = CHECKS[name];
      const t = { patients: 0, notCopied: 0, matching: 0, same: 0, changed: 0, missing: 0, extra: 0, recent: 0, badOrder: 0, errors: 0 };
      const examples = [];
      const fieldCounts = {};
      for (const patId of patIds) {
        t.patients++;
        if (!(await isCovered(check.module, patId))) { t.notCopied++; continue; }
        let d;
        try { d = await check.run(patId); } catch (err) { t.errors++; if (examples.length < 8) examples.push(`error: ${err.message}`); continue; }
        t.same += d.same; t.changed += d.changed.length; t.missing += d.missing.length; t.extra += d.extra.length; t.recent += d.recent;
        if (!d.orderOk) t.badOrder++;
        for (const c of d.changed) for (const f of c.fields) fieldCounts[f] = (fieldCounts[f] || 0) + 1;
        const bad = d.changed.length + d.missing.length + d.extra.length + (d.orderOk ? 0 : 1);
        if (bad) toQueue.set(patId, new Set([...(toQueue.get(patId) || []), check.module]));
        if (!bad) t.matching++;
        else if (examples.length < 8) examples.push(`patient ${patId}: changed ${d.changed.map((c) => `${c.key}(${c.fields.join('/')})`).join(' ') || '-'}; missing ${d.missing.join(' ') || '-'}; extra ${d.extra.join(' ') || '-'}${d.orderOk ? '' : '; order'}`);
      }
      const compared = t.patients - t.notCopied - t.errors;
      const ok = compared > 0 && t.matching === compared && t.errors === 0;
      failed ||= !ok;
      console.log(`${name.padEnd(19)} ${ok ? 'MATCH   ' : 'MISMATCH'} ${String(t.matching).padStart(4)}/${String(compared).padEnd(4)} patients | records ${t.same} same, ${t.changed} changed, ${t.missing} missing, ${t.extra} extra, ${t.recent} newer than copy, ${t.badOrder} order, ${t.notCopied} not copied, ${t.errors} errors`);
      if (Object.keys(fieldCounts).length) console.log(`  changed fields: ${Object.entries(fieldCounts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
      for (const e of examples) console.log(`  ${e}`);
    }
    if (opt.queue && toQueue.size) {
      const { enqueue, PRIORITY } = await import('./queue.js');
      await enqueue([...toQueue].map(([patId, mods]) => ({ patId, modules: [...mods], reason: 'compare' })), { priority: PRIORITY.check });
      console.log(`[compare] queued ${toQueue.size} patients with mismatches for the sync worker`);
    }
    process.exitCode = failed ? 1 : 0;
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => { console.error(`[compare] failed: ${err.message}`); process.exitCode = 1; });
