import { config } from '../config.js';
import { assertReadOnly } from './sql.js';
import { hisConnected } from '../control.js';

export class HisUnavailableError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'HisUnavailableError';
    this.cause = cause;
  }
}

// Simple semaphore so the portal never floods the live hospital database.
let active = 0;
const waiting = [];
async function acquire() {
  if (active < config.his.maxConcurrency) {
    active++;
    return;
  }
  await new Promise((resolve) => waiting.push(resolve));
  active++;
}
function release() {
  active--;
  const next = waiting.shift();
  if (next) next();
}

function extractRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const v of Object.values(payload)) {
      if (Array.isArray(v)) return v;
    }
  }
  return [];
}

/**
 * Run a read-only SELECT against the HIS and return an array of row objects.
 * Throws HisUnavailableError on network/HTTP/SQL errors, so callers can show
 * "temporarily unavailable" instead of a misleading empty list.
 */
export async function hisQuery(sql, { label = 'query' } = {}) {
  assertReadOnly(sql);
  if (!config.his.url) throw new HisUnavailableError(`HIS ${label}: HIS_URL is not set`);
  if (!(await hisConnected())) throw new HisUnavailableError(`HIS ${label}: disconnected on the monitor page`);
  await acquire();
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.his.timeoutMs);
  try {
    const headers = { 'Content-Type': 'application/json; charset=UTF-8' };
    if (config.his.cookie) headers.Cookie = config.his.cookie;
    let res;
    try {
      res = await fetch(config.his.url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ strCon: config.his.conn, strQuery: sql }),
        signal: controller.signal,
      });
    } catch (err) {
      throw new HisUnavailableError(`HIS ${label}: network error`, err);
    }
    const text = await res.text();
    if (!res.ok) {
      // Body contains the SQL Server message + stack trace: log server-side only.
      let msg = text.slice(0, 300);
      try { msg = JSON.parse(text).Message || msg; } catch { /* not JSON */ }
      throw new HisUnavailableError(`HIS ${label}: HTTP ${res.status}: ${msg}`);
    }
    let d;
    try {
      ({ d } = JSON.parse(text));
      if (typeof d === 'string') d = d === '' ? [] : JSON.parse(d);
    } catch (err) {
      throw new HisUnavailableError(`HIS ${label}: unparseable response`, err);
    }
    return extractRows(d);
  } finally {
    clearTimeout(timer);
    release();
    const ms = Date.now() - started;
    if (ms >= config.his.slowMs) console.warn(`[his] slow ${label}: ${ms}ms`);
  }
}
