import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createHash, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { audit } from '../middleware/requestContext.js';
import { hisSwitch, setHisConnected } from '../control.js';
import { syncHealth } from '../sync/health.js';
import { queueStats } from '../sync/queue.js';
import { SyncState, STORE_MODELS } from '../store/models.js';
import { MODULES } from '../sync/modules.js';
import { hisQuery } from '../his/client.js';

// The monitor page (/monitor) for IT: how current the portal's copy is, and the HIS switch. Staff only, behind
// MONITOR_PASSWORD (no password set = the page and these routes do not exist). Shows times, counts, ids
// and module names only, never patient data.

export const MONITOR_COOKIE = 'aph_monitor';
const COOKIE_PATH = '/api/monitor';
const SESSION_HOURS = 8;

const sha = (s) => createHash('sha256').update(String(s)).digest();
// Changing MONITOR_PASSWORD signs everyone out: each session carries this fingerprint of the password.
const passwordTag = () => sha(`monitor:${config.monitor.password}`).toString('hex').slice(0, 12);

export function passwordMatches(given) {
  if (!config.monitor.password) return false;
  return timingSafeEqual(sha(given ?? ''), sha(config.monitor.password));
}

function enabled(req, res, next) {
  if (!config.monitor.password) return res.status(404).json({ code: 'NOT_FOUND', message: 'Not found.' });
  next();
}

export function requireMonitor(req, res, next) {
  try {
    const claims = jwt.verify(req.cookies?.[MONITOR_COOKIE] ?? '', config.jwtSecret);
    if (claims.role !== 'monitor' || claims.pw !== passwordTag()) throw new Error('stale');
    next();
  } catch {
    res.clearCookie(MONITOR_COOKIE, { path: COOKIE_PATH });
    res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Please sign in to the monitor.' });
  }
}

// Changes must come from the page itself (JSON from the same site), never from a form on another site.
export function jsonOnly(req, res, next) {
  if (!req.is('application/json')) return res.status(415).json({ code: 'JSON_ONLY', message: 'Send JSON.' });
  next();
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait 15 minutes.' },
});

export const monitorRouter = Router();
monitorRouter.use(enabled);

monitorRouter.post('/login', loginLimiter, jsonOnly, audit('monitor-login'), (req, res) => {
  if (!passwordMatches(req.body?.password)) {
    return res.status(401).json({ code: 'WRONG_PASSWORD', message: 'Wrong password.' });
  }
  const token = jwt.sign({ role: 'monitor', pw: passwordTag() }, config.jwtSecret, { expiresIn: `${SESSION_HOURS}h` });
  res.cookie(MONITOR_COOKIE, token, {
    httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', path: COOKIE_PATH, maxAge: SESSION_HOURS * 3600 * 1000,
  });
  res.status(204).end();
});

monitorRouter.post('/logout', (req, res) => {
  res.clearCookie(MONITOR_COOKIE, { path: COOKIE_PATH });
  res.status(204).end();
});

const healthMemory = {};

// The status the monitor page shows (also the admin page's "System health"). Times, counts and module
// names only. Throws DATABASE_DOWN (503) when the portal database is not reachable.
export async function systemStatus() {
  if (mongoose.connection.readyState !== 1) {
    throw Object.assign(new Error('The portal database is not reachable.'), { status: 503, code: 'DATABASE_DOWN' });
  }
  const [his, health, heartbeat, queue, states, counts, db] = await Promise.all([
    hisSwitch({ fresh: true }),
    syncHealth(healthMemory),
    SyncState.findById('worker:heartbeat').lean(),
    queueStats(),
    SyncState.find({ _id: { $regex: /^(backfill:|refresh:cycle$|changes:watermarks$)/ } }).lean(),
    Promise.all(Object.entries(STORE_MODELS).map(async ([name, m]) => [name, await m.estimatedDocumentCount()])),
    mongoose.connection.db.stats(),
  ]);
  const byId = Object.fromEntries(states.map((s) => [s._id, s]));
  const refresh = byId['refresh:cycle'];
  return {
    now: new Date(),
    his,
    ok: health.ok,
    problems: health.problems,
    worker: heartbeat && {
      at: heartbeat.at, startedAt: heartbeat.startedAt ?? null, lastScanOkAt: heartbeat.lastScanOkAt ?? null,
      lastScanMs: heartbeat.lastScanMs ?? null, scanFailures: heartbeat.scanFailures || 0, lastError: heartbeat.lastError ?? null,
      lastCopyAt: heartbeat.lastCopyAt ?? null, lastCopyCount: heartbeat.lastCopyCount || 0,
      refreshing: Boolean(heartbeat.refreshing), paused: Boolean(heartbeat.hisDisconnected),
    },
    queue,
    watermarksAt: byId['changes:watermarks']?.updatedAt ?? null,
    refresh: {
      day: config.sync.refreshDay, start: config.sync.refreshStart, end: config.sync.refreshEnd,
      cycle: refresh?.cycle ?? null, done: refresh?.done?.length ?? 0, of: Object.keys(MODULES).length,
      startedAt: refresh?.startedAt ?? null, finishedAt: refresh?.finishedAt ?? null,
    },
    backfills: states.filter((s) => s._id.startsWith('backfill:')).map((s) => ({
      module: s._id.slice('backfill:'.length), done: Boolean(s.done), next: s.nextPatId ?? null, to: s.toPatId ?? null,
      finishedAt: s.finishedAt ?? null, lastError: s.lastError ?? null,
    })),
    dataSource: config.dataSource,
    collections: Object.fromEntries(counts),
    storage: { dataBytes: db.dataSize, storageBytes: db.storageSize, indexBytes: db.indexSize },
    api: { startedAt: new Date(Date.now() - process.uptime() * 1000) },
  };
}

monitorRouter.get('/status', requireMonitor, async (req, res, next) => {
  try {
    res.json(await systemStatus());
  } catch (err) {
    if (err.code === 'DATABASE_DOWN') return res.status(503).json({ code: err.code, message: err.message });
    next(err);
  }
});

// The HIS switch. Off: no part of the portal queries HIS (pages read the copy only, the worker pauses).
monitorRouter.post('/his', requireMonitor, jsonOnly, audit('monitor-his-switch'), async (req, res, next) => {
  try {
    if (typeof req.body?.connected !== 'boolean') {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'connected must be true or false.' });
    }
    res.json(await setHisConnected(req.body.connected, `monitor ${req.ip}`));
  } catch (err) {
    next(err);
  }
});

// One tiny query, to see whether HIS answers and how fast. Nothing is read from any table.
monitorRouter.post('/his/test', requireMonitor, jsonOnly, async (req, res) => {
  if (!(await hisSwitch({ fresh: true })).connected) {
    return res.json({ ok: false, ms: null, message: 'HIS is switched off on this page.' });
  }
  const t0 = Date.now();
  try {
    await hisQuery('select 1 as ok', { label: 'monitor test' });
    res.json({ ok: true, ms: Date.now() - t0 });
  } catch (err) {
    res.json({ ok: false, ms: Date.now() - t0, message: String(err.message).slice(0, 160) });
  }
});
