import { config } from '../config.js';
import { SyncState } from '../store/models.js';
import { MODULES, syncPatient, syncModule, backfill, maxPatId } from './jobs.js';
import { scanNewRows, scanOpenItems, toEntries, settleHits, recentPatientsScope } from './changes.js';
import { enqueue, takeNext, modulesFor, markSynced, PRIORITY, queueStats } from './queue.js';
import { recordHeartbeat } from './health.js';
import { hisConnected } from '../control.js';

// The sync worker (docs/data-store-plan.md, section 6): one long-running process that keeps the copy current.
//   every 10 minutes   new rows in HIS (by identity key) and open items in the copy -> queue
//   all the time       the queue: each patient re-copied (sign-in first), two at a time
//   weekly, at night   full refresh of every module for every patient (catches edits and anything missed);
//                      runs in the night window, resumes the next night until done
// Logs: counts and timings only.

const SCAN_MS = 10 * 60 * 1000;
const TICK_MS = 5000;
const PARALLEL = 2;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One scan: new rows plus open items, queued. Returns counts.
export async function scanOnce(log = console.log) {
  const t0 = Date.now();
  const fresh = await scanNewRows();
  const open = await scanOpenItems();
  const settle = await settleHits(fresh.hits);
  // Newest registrations: their profiles are often corrected in the first hours (one range query).
  const recent = await syncModule('patients', recentPatientsScope(await maxPatId()));
  const queued = await enqueue(toEntries([...fresh.hits, ...settle]), { priority: PRIORITY.background })
    + await enqueue(toEntries(open.hits), { priority: PRIORITY.check });
  const changedOpen = Object.entries(open.counts).filter(([, c]) => c.changed).map(([k, c]) => `${k} ${c.changed}/${c.checked}`).join(', ');
  log(`[worker] scan: ${fresh.initialised ? `watermarks set for ${fresh.initialised} tables (first run); ` : ''}`
    + `new rows ${Object.entries(fresh.counts).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}; `
    + `open items changed: ${changedOpen || 'none'}; settling ${new Set(settle.map((h) => h.patId)).size}; `
    + `recent profiles updated ${recent.changed + recent.added}; ${queued} queue entries (${Date.now() - t0} ms)`);
  return { fresh, open, queued };
}

// Takes up to `max` patients off the queue and re-copies them. Returns how many were copied.
export async function drainOnce({ max = 50, log = console.log } = {}) {
  let done = 0;
  const all = Object.keys(MODULES);
  while (done < max) {
    const batch = await takeNext(Math.min(PARALLEL, max - done));
    if (!batch.length) break;
    await Promise.all(batch.map(async (entry) => {
      const modules = modulesFor(entry, all);
      try {
        await syncPatient(entry._id, modules);
        await markSynced(entry._id);
      } catch (err) {
        // Put it back at the end so one failing patient never blocks the rest.
        log(`[worker] patient ${entry._id} failed (${err.message}); queued again`);
        await enqueue([{ patId: entry._id, modules: entry.modules, reason: 'retry' }], { priority: PRIORITY.background });
      }
    }));
    done += batch.length;
  }
  return done;
}

// --- weekly full refresh -------------------------------------------------------------------------

const REFRESH = 'refresh:cycle';
const hhmm = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };

// The hospital's clock (IST), whatever time zone the server runs in.
export function ist(date) {
  const d = new Date(date.getTime() + 5.5 * 3600 * 1000);
  return { day: d.getUTCDay(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes(), ymd: d.toISOString().slice(0, 10), utc: d };
}

// Pure: is `date` inside the IST night window [start, end) (the window may cross midnight).
export function inWindow(date, start, end) {
  const now = ist(date).minutes;
  const a = hhmm(start);
  const b = hhmm(end);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}

// Pure: the refresh cycle `date` belongs to: the IST date of the refresh day's window start on or before it.
// With a 22:00-06:00 window and Sunday, Sunday 23:00 and Monday 02:00 are the same cycle.
export function cycleId(date, refreshDay, start = '22:00') {
  const t = ist(date);
  const back = t.minutes < hhmm(start) ? 1 : 0; // before the window opens today: it belongs to yesterday's window
  const d = new Date(t.utc.getTime() - back * 86400 * 1000);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() - refreshDay + 7) % 7));
  return d.toISOString().slice(0, 10);
}

async function refreshTick(state, log) {
  const { refreshDay, refreshStart, refreshEnd } = config.sync;
  const now = new Date();
  if (!inWindow(now, refreshStart, refreshEnd)) return;
  const cycle = cycleId(now, refreshDay, refreshStart);
  let doc = await SyncState.findById(REFRESH).lean();
  if (!doc) {
    // First start: the backfill has just copied everything, so this week counts as refreshed.
    await SyncState.replaceOne({ _id: REFRESH }, { _id: REFRESH, cycle, done: Object.keys(MODULES), startedAt: now, note: 'first start' }, { upsert: true });
    return;
  }
  if (doc.cycle !== cycle) {
    doc = { _id: REFRESH, cycle, done: [], startedAt: now };
    await SyncState.replaceOne({ _id: REFRESH }, doc, { upsert: true });
    log(`[worker] weekly refresh ${cycle} started`);
  }
  const left = Object.keys(MODULES).filter((m) => !doc.done.includes(m));
  if (!left.length) return;
  state.refreshing = true;
  (async () => {
    try {
      for (const name of left) {
        const key = `refresh:${name}`;
        const prev = await SyncState.findById(key).lean();
        const restart = prev?.cycle !== cycle;
        if (restart) await SyncState.updateOne({ _id: key }, { $set: { cycle } }, { upsert: true });
        const r = await backfill(name, {
          stateKey: key, restart,
          shouldStop: () => state.stopping || !inWindow(new Date(), refreshStart, refreshEnd),
          log: () => {},
        });
        if (!r?.done) { log(`[worker] weekly refresh paused in ${name} (resumes in the next night window)`); return; }
        await SyncState.updateOne({ _id: REFRESH }, { $addToSet: { done: name } });
        log(`[worker] weekly refresh: ${name} done (${JSON.stringify(r.totals || {})})`);
      }
      await SyncState.updateOne({ _id: REFRESH }, { $set: { finishedAt: new Date() } });
      log(`[worker] weekly refresh ${cycle} finished`);
    } catch (err) {
      log(`[worker] weekly refresh error: ${err.message}`);
    } finally {
      state.refreshing = false;
    }
  })();
}

// The worker loop. Runs until shouldStop() is true; stops between steps.
export async function runWorker({ log = console.log, shouldStop = () => false } = {}) {
  const state = { refreshing: false, stopping: false };
  // For the health check (sync/health.js): scan results and the heartbeat written every tick.
  const health = { startedAt: new Date(), lastScanOkAt: null, lastScanMs: null, scanFailures: 0, lastError: null, lastCopyAt: null, lastCopyCount: 0, hisDisconnected: false };
  let lastScan = 0;
  log(`[worker] started: scan every ${SCAN_MS / 60000} min, weekly refresh day ${config.sync.refreshDay} ${config.sync.refreshStart}-${config.sync.refreshEnd}`);
  while (!shouldStop()) {
    // HIS switched off on the monitor page: no HIS queries at all (no scans, re-copies or refresh) until it is
    // switched on again; the next scan then catches up on everything since the last good one.
    const off = !(await hisConnected());
    if (off !== health.hisDisconnected) log(off ? '[worker] HIS disconnected on the monitor page: paused' : '[worker] HIS connected again: resuming');
    health.hisDisconnected = off;
    if (off) {
      await recordHeartbeat({ ...health, refreshing: state.refreshing, pid: process.pid })
        .catch((err) => log(`[worker] heartbeat not saved: ${err.message}`));
      await sleep(TICK_MS);
      continue;
    }
    if (Date.now() - lastScan >= SCAN_MS) {
      lastScan = Date.now();
      try {
        await scanOnce(log);
        Object.assign(health, { lastScanOkAt: new Date(), lastScanMs: Date.now() - lastScan, scanFailures: 0, lastError: null });
      } catch (err) {
        health.scanFailures += 1;
        health.lastError = String(err.message).slice(0, 200);
        log(`[worker] scan failed (${health.scanFailures} in a row): ${err.message}`);
      }
    }
    try {
      const t0 = Date.now();
      const copied = await drainOnce({ max: 50, log });
      if (copied) {
        Object.assign(health, { lastCopyAt: new Date(), lastCopyCount: copied });
        const q = await queueStats();
        log(`[worker] re-copied ${copied} patients in ${((Date.now() - t0) / 1000).toFixed(1)} s; ${q.waiting} waiting (${q.signin} sign-in)`);
      }
      if (!state.refreshing) await refreshTick(state, log);
    } catch (err) {
      log(`[worker] error: ${err.message}`); // HIS or MongoDB down: keep going, try again next tick
    }
    await recordHeartbeat({ ...health, refreshing: state.refreshing, pid: process.pid })
      .catch((err) => log(`[worker] heartbeat not saved: ${err.message}`));
    await sleep(TICK_MS);
  }
  state.stopping = true;
  while (state.refreshing) await sleep(500);
  log('[worker] stopped');
}
