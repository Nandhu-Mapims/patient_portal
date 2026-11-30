import mongoose from 'mongoose';
import { sendAlert } from '../alerts.js';
import { syncHealth } from './health.js';

// Runs inside the portal API (the worker cannot report its own death): checks the sync worker's health
// every minute and alerts IT when a problem starts, again every few hours while it lasts, and when it
// clears. See sync/health.js for the problems.

const CHECK_MS = 60 * 1000;
const REMIND_MS = 6 * 60 * 60 * 1000;

// Pure: which alerts to send, from the problems open before and the problems now.
// open: Map code -> { since, lastSent }. Returns { messages, open }.
export function alertsFor(open, problems, now = Date.now(), remindMs = REMIND_MS) {
  const next = new Map();
  const messages = [];
  for (const p of problems) {
    const prev = open.get(p.code);
    if (!prev) {
      messages.push(`PROBLEM ${p.code}: ${p.text}`);
      next.set(p.code, { since: now, lastSent: now });
    } else if (now - prev.lastSent >= remindMs) {
      messages.push(`STILL ${p.code} (since ${new Date(prev.since).toISOString()}): ${p.text}`);
      next.set(p.code, { since: prev.since, lastSent: now });
    } else next.set(p.code, prev);
  }
  for (const [code, prev] of open) {
    if (!next.has(code)) messages.push(`RESOLVED ${code} after ${Math.round((now - prev.since) / 60000)} min`);
  }
  return { messages, open: next };
}

export function startSyncMonitor({ log = console.log } = {}) {
  let open = new Map();
  const memory = {};
  const check = async () => {
    if (mongoose.connection.readyState !== 1) return; // the database itself is checked by /api/health
    try {
      const health = await syncHealth(memory);
      const r = alertsFor(open, health.problems);
      open = r.open;
      for (const m of r.messages) await sendAlert(m);
    } catch (err) {
      log(`[monitor] health check failed: ${err.message}`);
    }
  };
  const timer = setInterval(check, CHECK_MS);
  timer.unref();
  setTimeout(check, 30 * 1000).unref(); // first check once the worker has had time to start
  log('[monitor] watching the sync worker (alerts to the webhook when it stops or falls behind)');
  return () => clearInterval(timer);
}
