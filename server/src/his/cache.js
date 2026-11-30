// Small in-memory cache for slow, per-patient HIS reads.
// Stores the promise, so concurrent requests for the same key share one HIS query.
// Failures are not cached. Data never leaves this process and is dropped on restart.

const MAX_ENTRIES = 500;
const store = new Map(); // key -> { expires, promise }

export function memo(key, ttlMs, load) {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expires > now) return hit.promise;

  const promise = load();
  store.delete(key);
  store.set(key, { expires: now + ttlMs, promise });
  promise.catch(() => {
    if (store.get(key)?.promise === promise) store.delete(key);
  });

  // Map keeps insertion order: drop the oldest entries first.
  while (store.size > MAX_ENTRIES) store.delete(store.keys().next().value);
  return promise;
}

export function clearCache() {
  store.clear();
}
