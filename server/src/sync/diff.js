import { isDeepStrictEqual } from 'node:util';

// Comparing what a page gets from live HIS with what it gets from the copy (used by compare.js).

// Pure: list comparison by record key. Records missing from the copy that are dated within `recentMs` of
// now count as `recent` (most likely added after the copy was made; the incremental sync, phase 4, picks
// those up) rather than as mismatches. orderOk: the records both lists have are in the same order.
export function diffLists(live, copy, keyOf, { now = Date.now(), recentMs = 24 * 3600 * 1000, dateOf = (r) => r?.date } = {}) {
  const out = { same: 0, changed: [], missing: [], extra: [], recent: 0, orderOk: true };
  const byKey = new Map(copy.map((r) => [keyOf(r), r]));
  const liveKeys = new Set();
  for (const r of live) {
    const k = keyOf(r);
    liveKeys.add(k);
    const c = byKey.get(k);
    if (!c) {
      const t = Date.parse(dateOf(r) ?? '');
      // HIS dates are local (IST) times without a zone; a few hours of slack covers a server in another zone.
      if (Number.isFinite(t) && now - t < recentMs + 6 * 3600 * 1000) out.recent++;
      else out.missing.push(k);
    } else if (isDeepStrictEqual(r, c)) out.same++;
    else out.changed.push({ key: k, fields: changedFields(r, c) });
  }
  for (const c of copy) if (!liveKeys.has(keyOf(c))) out.extra.push(keyOf(c));
  const common = (list, other) => list.map(keyOf).filter((k) => other.has(k));
  out.orderOk = isDeepStrictEqual(common(live, new Set(copy.map(keyOf))), common(copy, liveKeys));
  return out;
}

export function changedFields(a, b) {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return ['(whole record)'];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => !isDeepStrictEqual(a[k], b[k]));
}
