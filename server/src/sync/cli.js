import mongoose from 'mongoose';
import { config } from '../config.js';
import { STORE_MODELS, SyncState } from '../store/models.js';
import { MODULES, backfill, syncPatient, patientIdsForUhid } from './jobs.js';
import { runWorker, scanOnce, drainOnce } from './worker.js';
import { SyncQueue, PatientSync, queueStats } from './queue.js';
import { syncHealth } from './health.js';
import { sendAlert } from '../alerts.js';

// Sync worker command line (docs/data-store-plan.md). Run from server/:
//   npm run sync -- backfill <module>|all [--batch N] [--until 06:00] [--max-batches N] [--restart]
//       resumes where the last run stopped; --from N --to N copies just that range (one-off, progress untouched)
//   npm run sync -- patient <UHID>        copy one patient now (all modules)
//   npm run sync -- worker                keep the copy current: scans every 10 min, queue, weekly refresh (runs until Ctrl+C)
//   npm run sync -- changes [--drain N]   one scan for new rows and open items now; --drain copies up to N queued patients
//   npm run sync -- health [--test-alert] is the copy kept current (what /api/health/sync answers); --test-alert sends a test alert
//   npm run sync -- status                progress, queue and record counts
//   npm run sync -- clear --yes           delete the copy (development only)
// Output is ids, counts and timings only, never patient details.

const HELP = `Usage: npm run sync -- <backfill|patient|worker|changes|health|status|clear> ...  (see src/sync/cli.js)
Modules: ${Object.keys(MODULES).join(', ')}`;

function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      opt[k] = v;
    } else pos.push(a);
  }
  return { pos, opt };
}

// --until 06:00 stops between batches once that local time is reached (next morning if it is already past).
function untilTime(hhmm) {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm));
  if (!m) throw new Error('--until must be HH:MM');
  const t = new Date();
  t.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (t <= new Date()) t.setDate(t.getDate() + 1);
  return t;
}

const intOpt = (v, name) => {
  if (v == null) return undefined;
  if (!/^\d+$/.test(String(v))) throw new Error(`--${name} must be a whole number`);
  return Number(v);
};

async function main() {
  const { pos, opt } = parseArgs(process.argv.slice(2));
  const [cmd, arg] = pos;
  if (!cmd) { console.log(HELP); return; }
  if (!config.mongoUri) throw new Error('MONGO_URI is not set');
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  try {
    if (cmd === 'backfill') {
      const names = arg === 'all' ? Object.keys(MODULES) : [arg];
      if (!names.every((n) => MODULES[n])) throw new Error(`backfill needs one of: ${Object.keys(MODULES).join(', ')}, all`);
      const until = untilTime(opt.until);
      const maxBatches = intOpt(opt['max-batches'], 'max-batches');
      let stop = false;
      process.on('SIGINT', () => { stop = true; console.log('[sync] Ctrl+C: finishing the current batch, then stopping'); });
      for (const name of names) {
        if (stop) break;
        await Promise.all(Object.values(STORE_MODELS).map((m) => m.syncIndexes()));
        let batches = 0;
        const state = await backfill(name, {
          from: intOpt(opt.from, 'from'), to: intOpt(opt.to, 'to'),
          batch: intOpt(opt.batch, 'batch'), restart: opt.restart === true,
          shouldStop: () => stop || (until && new Date() >= until) || (maxBatches != null && batches++ >= maxBatches),
        });
        console.log(`[sync] ${name}: ${state?.oneOff ? 'one-off range, ' : ''}next ${state?.nextPatId} of ${state?.toPatId}${state?.done ? ' (done)' : ''}`);
      }
    } else if (cmd === 'patient') {
      if (!/^\d{1,12}$/.test(String(arg ?? ''))) throw new Error('patient needs a UHID');
      await Promise.all(Object.values(STORE_MODELS).map((m) => m.syncIndexes()));
      const ids = await patientIdsForUhid(arg);
      if (!ids.length) console.log('[sync] no active patient with that UHID');
      for (const id of ids) console.log(`[sync] patient ${id}:`, JSON.stringify(await syncPatient(id)));
    } else if (cmd === 'worker') {
      await Promise.all([...Object.values(STORE_MODELS), SyncQueue, PatientSync].map((m) => m.syncIndexes()));
      let stop = false;
      process.on('SIGINT', () => { stop = true; console.log('[worker] Ctrl+C: stopping after the current step'); });
      process.on('SIGTERM', () => { stop = true; });
      await runWorker({ shouldStop: () => stop, log: (m) => console.log(`${new Date().toISOString()} ${m}`) });
    } else if (cmd === 'changes') {
      await Promise.all([...Object.values(STORE_MODELS), SyncQueue, PatientSync].map((m) => m.syncIndexes()));
      await scanOnce();
      const n = intOpt(opt.drain === true ? '50' : opt.drain, 'drain');
      if (n) {
        const t0 = Date.now();
        const copied = await drainOnce({ max: n });
        console.log(`[worker] re-copied ${copied} patients (${Date.now() - t0} ms); ${(await queueStats()).waiting} waiting`);
      }
    } else if (cmd === 'health') {
      const h = await syncHealth();
      console.log(h.ok ? 'OK: the sync worker is keeping the copy current' : 'PROBLEMS:');
      for (const p of h.problems) console.log(`  ${p.code}: ${p.text}`);
      console.log(`worker: ${h.worker ? `last report ${h.worker.at?.toISOString?.()}, last good scan ${h.worker.lastScanOkAt?.toISOString?.() ?? 'none'}, failed scans in a row ${h.worker.scanFailures}` : 'never ran'}; queue ${h.queue}`);
      if (opt['test-alert']) console.log(`test alert ${(await sendAlert('TEST: alerts from the sync monitor reach this channel.')) ? 'sent' : 'not sent (no SYNC_ALERT_WEBHOOK_URL, or the webhook failed: see above)'}`);
      if (!h.ok) process.exitCode = 2;
    } else if (cmd === 'status') {
      for (const s of await SyncState.find().lean()) {
        if (s._id === 'changes:watermarks') { console.log(`${s._id}: ${Object.keys(s.ids || {}).length} tables, updated ${s.updatedAt?.toISOString?.() ?? s.updatedAt}`); continue; }
        if (s._id === 'refresh:cycle') { console.log(`weekly refresh ${s.cycle}: ${(s.done || []).length}/${Object.keys(MODULES).length} modules done${s.finishedAt ? ', finished' : ''}`); continue; }
        if (s._id.startsWith('refresh:')) continue;
        if (s._id.startsWith('coverage:')) {
          const ids = (s.ranges || []).reduce((n, [a, b]) => n + b - a + 1, 0);
          console.log(`${s._id}: ${ids} patient ids copied in ${(s.ranges || []).length} range(s)`);
          continue;
        }
        console.log(`${s._id}: ${s.done ? 'done' : s.running ? 'running' : 'paused'}, next ${s.nextPatId} of ${s.toPatId}, totals ${JSON.stringify(s.totals || {})}${s.lastError ? `, last error: ${s.lastError}` : ''}`);
      }
      for (const [name, m] of Object.entries(STORE_MODELS)) {
        const [all, removed] = await Promise.all([m.estimatedDocumentCount(), m.countDocuments({ removedAt: { $ne: null } })]);
        console.log(`${name}: ${all} records (${removed} marked removed)`);
      }
      const q = await queueStats();
      console.log(`queue: ${q.waiting} patients waiting (${q.signin} from sign-in); ${await PatientSync.estimatedDocumentCount()} patients re-copied by the worker so far`);
    } else if (cmd === 'clear') {
      if (process.env.NODE_ENV === 'production') throw new Error('clear is for development only');
      if (opt.yes !== true) throw new Error('clear deletes the whole copy: add --yes');
      for (const [name, m] of Object.entries(STORE_MODELS)) console.log(`${name}: deleted ${(await m.deleteMany({})).deletedCount}`);
      console.log(`syncState: deleted ${(await SyncState.deleteMany({})).deletedCount}`);
      console.log(`queue: deleted ${(await SyncQueue.deleteMany({})).deletedCount}; worker log: ${(await PatientSync.deleteMany({})).deletedCount}`);
    } else {
      console.log(HELP);
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(`[sync] failed: ${err.message}`);
  process.exitCode = 1;
});
