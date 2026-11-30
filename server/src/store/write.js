// Writing a batch of copied records. One call covers one scope (one patient, or a range of patients):
// every record HIS returned for that scope is passed in, so a stored record the scope no longer returns
// has been removed in HIS (cancelled, deactivated) and is marked removed.

// Mongo filter for the records a scope covers.
export function scopeFilter(scope) {
  if (scope?.patId != null) return { patId: Number(scope.patId) };
  if (scope?.fromPatId != null && scope?.toPatId != null) {
    return { patId: { $gte: Number(scope.fromPatId), $lte: Number(scope.toPatId) } };
  }
  throw new TypeError('scope required');
}

// Pure: what to write, given the incoming docs and the stored { _id, hash, removedAt } for the scope.
export function planWrites(incoming, existing, now = new Date()) {
  const stored = new Map(existing.map((e) => [e._id, e]));
  const seen = new Set();
  const ops = [];
  const counts = { added: 0, changed: 0, unchanged: 0, restored: 0, removed: 0 };
  for (const doc of incoming) {
    if (seen.has(doc._id)) continue; // HIS returned the same record twice: keep the first
    seen.add(doc._id);
    const old = stored.get(doc._id);
    if (!old) {
      counts.added++;
    } else if (old.hash !== doc.hash) {
      counts.changed++;
    } else if (old.removedAt) {
      counts.restored++;
    } else {
      counts.unchanged++;
      continue;
    }
    ops.push({ replaceOne: { filter: { _id: doc._id }, replacement: { ...doc, syncedAt: now, removedAt: null }, upsert: true } });
  }
  const gone = existing.filter((e) => !seen.has(e._id) && !e.removedAt).map((e) => e._id);
  if (gone.length) {
    counts.removed = gone.length;
    ops.push({ updateMany: { filter: { _id: { $in: gone } }, update: { $set: { removedAt: now, syncedAt: now } } } });
  }
  return { ops, counts };
}

// Applies one scope's copy to a store collection. Returns the counts (no patient data).
export async function writeScope(Model, scope, docs, now = new Date()) {
  const existing = await Model.find(scopeFilter(scope), { _id: 1, hash: 1, removedAt: 1 }).lean();
  const { ops, counts } = planWrites(docs, existing, now);
  if (ops.length) await Model.bulkWrite(ops, { ordered: false });
  return counts;
}
