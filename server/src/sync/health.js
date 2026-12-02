import { SyncState } from '../store/models.js';
import { SyncQueue } from './queue.js';

// Is the copy being kept current? (docs/vps-runbook.md, "Alerts")
// The sync worker writes a heartbeat on every tick; the portal API (and /api/health/sync) read it.
// Problems are codes and counts only, never patient data.

const HEARTBEAT = 'worker:heartbeat';

export const THRESHOLDS = {
  heartbeatMs: 5 * 60 * 1000, // the worker ticks every 5 s; 5 min of silence = stopped or stuck
  scanMs: 25 * 60 * 1000, // a scan runs every 10 min; none for 25 min = scans are not getting through
  scanFailures: 3, // in a row
  queueSize: 3000, // patients waiting; a normal cycle is 100-200
  queueMs: 30 * 60 * 1000, // and still that long half an hour later = the worker cannot keep up
};

// Worker: called every tick.
export async function recordHeartbeat(state) {
  await SyncState.updateOne({ _id: HEARTBEAT }, { $set: { at: new Date(), ...state } }, { upsert: true });
}

// Pure: problems from a snapshot of the worker's state. `largeQueueSince` is when the queue first went
// over the limit (null if it is under it).
export function evaluateHealth(snap, now = Date.now(), t = THRESHOLDS) {
  const problems = [];
  const age = (d) => (d ? now - new Date(d).getTime() : Infinity);
  if (!snap.heartbeat) problems.push({ code: 'WORKER_NEVER_STARTED', text: 'The sync worker has never run.' });
  else if (age(snap.heartbeat.at) > t.heartbeatMs) {
    problems.push({ code: 'WORKER_STOPPED', text: `The sync worker has not reported for ${Math.round(age(snap.heartbeat.at) / 60000)} min.` });
  } else if (!snap.heartbeat.hisDisconnected) {
    // While HIS is switched off on the monitor page the worker pauses on purpose: no scan problems.
    if (age(snap.heartbeat.lastScanOkAt) > t.scanMs) {
      problems.push({ code: 'SCAN_STALE', text: `No successful change scan for ${snap.heartbeat.lastScanOkAt ? Math.round(age(snap.heartbeat.lastScanOkAt) / 60000) + ' min' : 'since the worker started'}.` });
    }
    if ((snap.heartbeat.scanFailures || 0) >= t.scanFailures) {
      problems.push({ code: 'SCAN_FAILING', text: `The last ${snap.heartbeat.scanFailures} change scans failed (${snap.heartbeat.lastError || 'unknown error'}).` });
    }
  }
  if (snap.queue >= t.queueSize && snap.largeQueueSince && now - snap.largeQueueSince > t.queueMs) {
    problems.push({ code: 'QUEUE_BACKLOG', text: `${snap.queue} patients have been waiting to be re-copied for over ${Math.round(t.queueMs / 60000)} min.` });
  }
  return { ok: problems.length === 0, problems };
}

// Reads the current state. `memory` keeps when the queue went over the limit, between checks.
export async function syncHealth(memory = {}) {
  const [heartbeat, queue] = await Promise.all([
    SyncState.findById(HEARTBEAT).lean(),
    SyncQueue.estimatedDocumentCount(),
  ]);
  if (queue >= THRESHOLDS.queueSize) memory.largeQueueSince ??= Date.now();
  else memory.largeQueueSince = null;
  const result = evaluateHealth({ heartbeat, queue, largeQueueSince: memory.largeQueueSince });
  return {
    ...result,
    worker: heartbeat ? { at: heartbeat.at, lastScanOkAt: heartbeat.lastScanOkAt ?? null, scanFailures: heartbeat.scanFailures || 0, refreshing: Boolean(heartbeat.refreshing), hisDisconnected: Boolean(heartbeat.hisDisconnected) } : null,
    queue,
  };
}
