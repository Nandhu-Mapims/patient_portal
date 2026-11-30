import mongoose from 'mongoose';
import { timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { syncHealth } from './health.js';

// GET /api/health/sync for an uptime monitor (docs/vps-runbook.md). No patient data: problem codes, times and
// the queue size. With SYNC_HEALTH_TOKEN set, it answers only to ?token=<that value>.
const memory = {};

function tokenOk(given) {
  const want = config.alerts.healthToken;
  if (!want) return true;
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function syncHealthHandler(req, res) {
  if (!tokenOk(req.query.token)) return res.status(404).json({ code: 'NOT_FOUND', message: 'Not found.' });
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ ok: false, problems: [{ code: 'DATABASE_DOWN', text: 'The portal database is not reachable.' }] });
  }
  try {
    const h = await syncHealth(memory);
    res.status(h.ok ? 200 : 503).json(h);
  } catch (err) {
    res.status(503).json({ ok: false, problems: [{ code: 'HEALTH_CHECK_FAILED', text: err.message }] });
  }
}
