import { SyncState } from './models.js';

// Which patients each module has been copied for, as merged iPat_id ranges, e.g. visits: [[1, 5300358]].
// A patient with no visits has no visit records, so "no records in the copy" cannot tell "copied, has
// none" from "not copied yet"; coverage can. Kept in syncState as `coverage:<module>`: ids only.

// Pure: adds [from, to] to sorted, non-overlapping ranges, joining ranges that overlap or touch.
export function mergeRanges(ranges, [from, to]) {
  const all = [...ranges, [from, to]].sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [a, b] of all) {
    const last = out.at(-1);
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

// Pure: is id inside one of the sorted ranges (binary search).
export function inRanges(ranges, id) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a, b] = ranges[mid];
    if (id < a) hi = mid - 1;
    else if (id > b) lo = mid + 1;
    else return true;
  }
  return false;
}

const key = (module) => `coverage:${module}`;

// Sync worker: record that `module` was copied for every patient in [from, to].
export async function addCoverage(module, from, to) {
  const doc = await SyncState.findById(key(module)).lean();
  const ranges = mergeRanges(doc?.ranges || [], [Number(from), Number(to)]);
  await SyncState.updateOne({ _id: key(module) }, { $set: { ranges, updatedAt: new Date() } }, { upsert: true });
  cache.delete(module);
}

// Portal API: is this patient's copy of `module` usable. Ranges are cached for a minute per process.
const CACHE_MS = 60 * 1000;
const cache = new Map();
export async function isCovered(module, patId) {
  let hit = cache.get(module);
  if (!hit || Date.now() - hit.at > CACHE_MS) {
    const doc = await SyncState.findById(key(module)).lean();
    hit = { at: Date.now(), ranges: doc?.ranges || [] };
    cache.set(module, hit);
  }
  return inRanges(hit.ranges, Number(patId));
}
