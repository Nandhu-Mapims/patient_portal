import { hisQuery } from '../his/client.js';
import { findPatientsByUhid } from '../his/queries/patient.js';
import { STORE_MODELS, SyncState } from '../store/models.js';
import { finishDocs } from '../store/docs.js';
import { writeScope } from '../store/write.js';
import { addCoverage } from '../store/coverage.js';
import { MODULES } from './modules.js';
import { MAX_PAT_RANGE } from '../his/sql.js';

export { MODULES };

// Sync jobs (docs/data-store-plan.md, sections 5-6). Each module copies one scope: a single patient
// ({ patId }) or a range of iPat_id ({ fromPatId, toPatId }), with the same SQL the portal pages use.
// HIS is only read (hisQuery blocks anything else). Logs and syncState hold ids, counts and timings only.

// Copies one module for one scope into each of its collections; coverage is recorded only when every
// collection was written, so a failed batch is never treated as copied.
export async function syncModule(name, scope) {
  const m = MODULES[name];
  if (!m) throw new Error(`Unknown module ${name}`);
  const loaded = await m.load(scope);
  const totals = { records: 0, added: 0, changed: 0, unchanged: 0, restored: 0, removed: 0 };
  for (const [collection, byPat] of Object.entries(loaded)) {
    const model = STORE_MODELS[collection];
    if (!model) throw new Error(`Module ${name} returned unknown collection ${collection}`);
    const docs = [...byPat].flatMap(([patId, records]) => finishDocs(patId, records));
    const counts = await writeScope(model, scope, docs);
    totals.records += docs.length;
    for (const k of Object.keys(counts)) totals[k] += counts[k];
  }
  await addCoverage(name, scope.fromPatId ?? scope.patId, scope.toPatId ?? scope.patId);
  return totals;
}

// Every module for one patient (the per-patient refresh of section 6).
export async function syncPatient(patId, modules = Object.keys(MODULES)) {
  const out = {};
  for (const name of modules) out[name] = await syncModule(name, { patId });
  return out;
}

export async function patientIdsForUhid(uhid) {
  return (await findPatientsByUhid(uhid)).map((r) => r.patId);
}

// Highest iPat_id in HIS: where a backfill ends.
export async function maxPatId() {
  const rows = await hisQuery(`Use kmch_frontoffice; select top 1 iPat_id as id from Mast_Patient order by iPat_id desc`, { label: 'maxPatId' });
  return Number(rows[0]?.id ?? 0);
}

export const backfillKey = (name) => `backfill:${name}`;

// Copies a module for every patient, resuming from the last finished batch saved in syncState.
// Batch size adapts (nextBatchSize): it starts at `batch` (the module's default) and grows for quick batches
// (old patient ids hold little data) up to MAX_PAT_RANGE, and shrinks again for slow ones. Stops cleanly between batches when `shouldStop()` says so (Ctrl+C, end of the
// night window), so it can be run night after night until done.
// With `from`/`to` it is a one-off run of that range (testing, or re-copying a gap): the saved progress of
// the full backfill is neither used nor changed.
export async function backfill(name, { from, to, batch: batchSize, pauseMs = 100, restart = false, stateKey, shouldStop = () => false, log = console.log } = {}) {
  if (!MODULES[name]) throw new Error(`Unknown module ${name}`);
  const batch = batchSize ?? MODULES[name].batch ?? 5000;
  const oneOff = from != null || to != null;
  const key = stateKey ?? backfillKey(name);
  const state = oneOff || restart ? null : await SyncState.findById(key).lean();
  if (state?.done) {
    log(`[sync] ${name}: backfill already finished (up to ${state.toPatId}); use --restart to run it again`);
    return state;
  }
  const end = Number(to ?? (await maxPatId()));
  let next = Number(from ?? (state?.nextPatId ?? 1));
  const save = oneOff ? async () => {} : (set, extra = {}) => SyncState.updateOne({ _id: key }, { $set: { ...set, updatedAt: new Date() }, ...extra }, { upsert: true });
  await save(
    { module: name, toPatId: end, nextPatId: next, done: false, running: true, lastStartedAt: new Date(), lastError: null, ...(restart ? { totals: {}, startedAt: new Date() } : {}) },
    restart ? {} : { $setOnInsert: { startedAt: new Date(), totals: {} } },
  );

  const totals = { ...(state?.totals || {}) };
  try {
    let size = batch;
    const min = Math.max(100, Math.floor(batch / 8));
    let cap = MAX_PAT_RANGE; // after a failed attempt: the size that worked, kept for CAP_BATCHES batches
    let capLeft = 0;
    while (next <= end) {
      if (shouldStop()) { log(`[sync] ${name}: stopping, next run resumes at ${next}`); break; }
      const t0 = Date.now();
      const { scope, counts, size: used, retried } = await runBatch(name, next, end, size, min);
      const ms = Date.now() - t0;
      for (const [k, v] of Object.entries(counts)) totals[k] = (totals[k] || 0) + v;
      next = scope.toPatId + 1;
      await save({ nextPatId: next, totals });
      log(`[sync] ${name} ${scope.fromPatId}-${scope.toPatId}: ${fmt(counts)} (${ms} ms)`);
      if (retried) { cap = used; capLeft = CAP_BATCHES; } else if (capLeft > 0 && --capLeft === 0) cap = MAX_PAT_RANGE;
      size = retried ? used : nextBatchSize(used, ms, { min, max: cap });
      if (pauseMs) await sleep(pauseMs);
    }
  } catch (err) {
    await save({ running: false, lastError: err.message });
    throw err;
  }
  const done = next > end;
  await save({ running: false, done, ...(done ? { finishedAt: new Date() } : {}) });
  return oneOff ? { module: name, nextPatId: next, toPatId: end, done, totals, oneOff } : SyncState.findById(key).lean();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (c) => Object.entries(c).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(', ') || 'nothing';

// Pure: the next batch size from how long the last one took. Quick batches (little data) double, slow ones
// halve, within [min, MAX_PAT_RANGE]; anything in between keeps its size. Small batches cost HIS more per
// patient, and from the VPS even an empty batch takes over a second, so FAST_MS must be well above that:
// with 1.5 s, batches halved by one slow spell never grew back. Doubling a FAST_MS batch stays below SLOW_MS.
export const FAST_MS = 4000;
export const SLOW_MS = 12000;
export const CAP_BATCHES = 20;
export function nextBatchSize(size, ms, { min = 100, max = MAX_PAT_RANGE } = {}) {
  let next = size;
  if (ms < FAST_MS) next = size * 2;
  else if (ms > SLOW_MS) next = Math.floor(size / 2);
  return Math.max(min, Math.min(max, next));
}

// One batch. HIS can time out under load or on a batch that is too big: each retry (up to three) waits
// longer and halves the batch, so the range that is copied may end earlier than first planned.
async function runBatch(name, from, end, size, min, tries = 3) {
  let s = size;
  for (let i = 1; ; i++) {
    const scope = { fromPatId: from, toPatId: Math.min(end, from + s - 1) };
    try {
      return { scope, counts: await syncModule(name, scope), size: s, retried: i > 1 };
    } catch (err) {
      if (i >= tries) throw err;
      s = Math.max(min, Math.floor(s / 2));
      await sleep(5000 * i);
    }
  }
}
