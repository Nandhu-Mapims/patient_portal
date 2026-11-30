import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

// Responses are kept in memory (never in browser storage) for a short time, so going back to a
// screen or switching tabs is instant. Cleared on sign-in and sign-out (see auth.jsx).
const FRESH_MS = 60 * 1000;
const cache = new Map(); // path -> { at, data }

export function clearApiCache() {
  cache.clear();
}

// After a change (e.g. consent given), so the next visit to the screen loads it again.
export function forgetApi(path) {
  cache.delete(path);
}

function fresh(path) {
  const hit = cache.get(path);
  return hit && Date.now() - hit.at < FRESH_MS ? hit : null;
}

// Loads one endpoint and exposes { data, error, loading, reload }. A null path loads nothing.
export function useApi(path) {
  const [state, setState] = useState(() => {
    if (!path) return { data: null, error: null, loading: false };
    const hit = fresh(path);
    return hit ? { data: hit.data, error: null, loading: false } : { data: null, error: null, loading: true };
  });

  const fetchNow = useCallback(() => {
    let cancelled = false;
    if (!path) return () => {};
    setState((s) => ({ ...s, loading: true, error: null }));
    api(path)
      .then((data) => {
        cache.set(path, { at: Date.now(), data });
        if (!cancelled) setState({ data, error: null, loading: false });
      })
      .catch((error) => !cancelled && setState({ data: null, error, loading: false }));
    return () => {
      cancelled = true;
    };
  }, [path]);

  useEffect(() => {
    if (!path) {
      setState({ data: null, error: null, loading: false });
      return undefined;
    }
    const hit = fresh(path);
    if (hit) {
      setState({ data: hit.data, error: null, loading: false });
      return undefined;
    }
    return fetchNow();
  }, [path, fetchNow]);

  return { ...state, reload: fetchNow };
}
