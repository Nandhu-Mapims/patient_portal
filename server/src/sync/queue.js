import mongoose from 'mongoose';

// Patients waiting to be re-copied (docs/data-store-plan.md, section 6). One entry per patient: the modules
// to copy ('all' = every module), why, and a priority (sign-in first). The sync worker takes entries
// oldest-first within each priority. Ids, module names and times only: never patient details.

const queueSchema = new mongoose.Schema({
  _id: Number, // iPat_id
  modules: [String],
  reasons: [String],
  priority: { type: Number, default: 0 },
  queuedAt: Date,
}, { versionKey: false });
queueSchema.index({ priority: -1, queuedAt: 1 });
export const SyncQueue = mongoose.models.SyncQueue || mongoose.model('SyncQueue', queueSchema, 'syncQueue');

// When each patient was last fully or partly re-copied by the worker.
const lastSchema = new mongoose.Schema({ _id: Number, at: Date }, { versionKey: false });
export const PatientSync = mongoose.models.PatientSync || mongoose.model('PatientSync', lastSchema, 'patientSync');

export const PRIORITY = { background: 0, check: 1, signin: 2 };

// entries: [{ patId, modules: ['all'] | ['lab', ...], reason }]. Repeats merge into one entry per patient.
export async function enqueue(entries, { priority = PRIORITY.background } = {}) {
  if (!entries.length) return 0;
  const now = new Date();
  const ops = entries.map(({ patId, modules = ['all'], reason }) => ({
    updateOne: {
      filter: { _id: Number(patId) },
      update: {
        $addToSet: { modules: { $each: modules }, reasons: reason },
        $max: { priority },
        $min: { queuedAt: now },
      },
      upsert: true,
    },
  }));
  for (let i = 0; i < ops.length; i += 1000) await SyncQueue.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
  return entries.length;
}

// Removes and returns up to n entries, highest priority and oldest first.
export async function takeNext(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const doc = await SyncQueue.findOneAndDelete({}, { sort: { priority: -1, queuedAt: 1 } }).lean();
    if (!doc) break;
    out.push(doc);
  }
  return out;
}

// Pure: the module list to copy for a queue entry ('all' wins).
export function modulesFor(entry, allModules) {
  const list = entry.modules || [];
  if (!list.length || list.includes('all')) return [...allModules];
  return allModules.filter((m) => list.includes(m));
}

export async function markSynced(patId, at = new Date()) {
  await PatientSync.updateOne({ _id: Number(patId) }, { $set: { at } }, { upsert: true });
}

export async function lastSyncedAt(patId) {
  return (await PatientSync.findById(Number(patId)).lean())?.at ?? null;
}

// At sign-in: when pages read the copy and this patient's copy is more than `maxAgeMs` old, put them at the
// front of the queue. Never throws and never delays the sign-in: the pages show the copy straight away.
export const SIGNIN_MAX_AGE_MS = 10 * 60 * 1000;
export function queueSigninRefresh(patId, { usesCopy, maxAgeMs = SIGNIN_MAX_AGE_MS } = {}) {
  if (!usesCopy || mongoose.connection.readyState !== 1) return;
  (async () => {
    const at = await lastSyncedAt(patId);
    if (at && Date.now() - at.getTime() < maxAgeMs) return;
    await enqueue([{ patId, modules: ['all'], reason: 'signin' }], { priority: PRIORITY.signin });
  })().catch((err) => console.warn(`[queue] sign-in refresh not queued: ${err.message}`));
}

export async function queueStats() {
  const [waiting, signin] = await Promise.all([
    SyncQueue.estimatedDocumentCount(),
    SyncQueue.countDocuments({ priority: PRIORITY.signin }),
  ]);
  return { waiting, signin };
}
