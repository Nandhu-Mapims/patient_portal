import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inWindow, cycleId, ist } from '../src/sync/worker.js';
import { toEntries, differs, NEW_ROWS } from '../src/sync/changes.js';
import { modulesFor } from '../src/sync/queue.js';
import { MODULES } from '../src/sync/modules.js';
import { assertReadOnly } from '../src/his/sql.js';

// IST = UTC + 5:30. These helpers take UTC instants and reason in IST, whatever the server's zone.
const at = (istText) => new Date(`${istText}+05:30`);

test('ist: hospital clock from any server time zone', () => {
  const t = ist(at('2026-11-29T23:15:00')); // a Sunday, late evening in IST (still Sunday 17:45 UTC)
  assert.equal(t.day, 0);
  assert.equal(t.minutes, 23 * 60 + 15);
  assert.equal(t.ymd, '2026-11-29');
});

test('inWindow: night window across midnight, in IST', () => {
  assert.equal(inWindow(at('2026-11-29T22:00:00'), '22:00', '06:00'), true);
  assert.equal(inWindow(at('2026-11-30T05:59:00'), '22:00', '06:00'), true);
  assert.equal(inWindow(at('2026-11-30T06:00:00'), '22:00', '06:00'), false);
  assert.equal(inWindow(at('2026-11-30T14:00:00'), '22:00', '06:00'), false);
  assert.equal(inWindow(at('2026-11-30T02:00:00'), '01:00', '05:00'), true);
  assert.equal(inWindow(at('2026-11-30T05:00:00'), '01:00', '05:00'), false);
});

test('cycleId: a weekly cycle starts in the refresh day\'s night window and covers the following nights', () => {
  const sun = (t) => cycleId(at(t), 0, '22:00');
  assert.equal(sun('2026-11-29T22:30:00'), '2026-11-29'); // Sunday night: new cycle
  assert.equal(sun('2026-11-30T03:00:00'), '2026-11-29'); // Monday early morning: same window
  assert.equal(sun('2026-11-30T23:00:00'), '2026-11-29'); // Monday night: resumes the same cycle
  assert.equal(sun('2026-12-05T23:00:00'), '2026-11-29'); // Saturday night: still last Sunday's
  assert.equal(sun('2026-11-29T21:00:00'), '2026-11-22'); // Sunday before the window opens: last week
  assert.equal(sun('2026-12-06T22:05:00'), '2026-12-06'); // next Sunday night: next cycle
});

test('toEntries: one queue entry per patient, modules merged, all wins', () => {
  const e = toEntries([
    { patId: 1, modules: ['lab'], reason: 'labOrders' },
    { patId: 1, modules: ['bills'], reason: 'opBills' },
    { patId: 2, modules: ['lab'], reason: 'labOrders' },
    { patId: 2, modules: ['all'], reason: 'opVisits' },
  ]);
  assert.deepEqual(e, [
    { patId: 1, modules: ['lab', 'bills'], reason: 'labOrders,opBills' },
    { patId: 2, modules: ['all'], reason: 'labOrders,opVisits' },
  ]);
});

test('countByReason: counts what is left after Zpatients are dropped', async () => {
  const { countByReason } = await import('../src/sync/changes.js');
  assert.deepEqual(countByReason([{ reason: 'opVisits' }, { reason: 'opVisits' }, { reason: 'lab' }]), { opVisits: 2, lab: 1 });
  assert.deepEqual(countByReason([]), {});
});

test('modulesFor: the module list of a queue entry, in module order', () => {
  const all = Object.keys(MODULES);
  assert.deepEqual(modulesFor({ modules: ['all'] }, all), all);
  assert.deepEqual(modulesFor({ modules: [] }, all), all);
  assert.deepEqual(modulesFor({ modules: ['bills', 'lab', 'gone'] }, all), ['lab', 'bills']);
});

test('differs: compares as HIS values (numbers and strings alike, missing = empty)', () => {
  assert.equal(differs({ a: 1, b: '2026-01-01T00:00:00' }, { a: '1', b: '2026-01-01T00:00:00' }, ['a', 'b']), false);
  assert.equal(differs({ a: 1 }, { a: 2 }, ['a']), true);
  assert.equal(differs({ a: null }, {}, ['a']), false);
  assert.equal(differs({ a: 3 }, null, ['a']), true);
});

test('new-row queries are read-only, use their key range and name known modules', () => {
  const known = new Set([...Object.keys(MODULES), 'all']);
  for (const [key, def] of Object.entries(NEW_ROWS)) {
    const sql = def.patients(`t.${def.pk} > 1 and t.${def.pk} <= 2`);
    assert.doesNotThrow(() => assertReadOnly(sql), key);
    assert.match(sql, new RegExp(`t\\.${def.pk} > 1`), key);
    assert.ok(def.modules.every((m) => known.has(m)), key);
  }
});

test('evaluateHealth: stopped worker, failing or stale scans, a queue that does not shrink', async () => {
  const { evaluateHealth, THRESHOLDS: T } = await import('../src/sync/health.js');
  const now = Date.parse('2026-11-26T12:00:00Z');
  const ago = (ms) => new Date(now - ms);
  const codes = (snap) => evaluateHealth(snap, now).problems.map((p) => p.code);
  const fine = { at: ago(5000), lastScanOkAt: ago(60000), scanFailures: 0 };
  assert.deepEqual(codes({ heartbeat: fine, queue: 10 }), []);
  assert.deepEqual(codes({ heartbeat: null, queue: 0 }), ['WORKER_NEVER_STARTED']);
  assert.deepEqual(codes({ heartbeat: { ...fine, at: ago(T.heartbeatMs + 1) }, queue: 0 }), ['WORKER_STOPPED']);
  assert.deepEqual(codes({ heartbeat: { ...fine, lastScanOkAt: ago(T.scanMs + 1) }, queue: 0 }), ['SCAN_STALE']);
  assert.deepEqual(codes({ heartbeat: { ...fine, scanFailures: T.scanFailures, lastError: 'HIS timeout' }, queue: 0 }), ['SCAN_FAILING']);
  assert.deepEqual(codes({ heartbeat: fine, queue: T.queueSize, largeQueueSince: now - 60000 }), []); // just went over
  assert.deepEqual(codes({ heartbeat: fine, queue: T.queueSize, largeQueueSince: now - T.queueMs - 1 }), ['QUEUE_BACKLOG']);
  assert.equal(JSON.stringify(evaluateHealth({ heartbeat: null, queue: 0 }, now)).includes('patId'), false);
});

test('evaluateHealth: HIS switched off on the monitor page is a pause, not a failure', async () => {
  const { evaluateHealth } = await import('../src/sync/health.js');
  const now = Date.parse('2026-12-02T12:00:00Z');
  const ago = (ms) => new Date(now - ms);
  const paused = { at: ago(5000), lastScanOkAt: ago(3 * 3600 * 1000), scanFailures: 0, hisDisconnected: true };
  assert.deepEqual(evaluateHealth({ heartbeat: paused, queue: 0 }, now).problems, []);
  // A stopped worker is still a problem while paused.
  assert.deepEqual(evaluateHealth({ heartbeat: { ...paused, at: ago(3600 * 1000) }, queue: 0 }, now).problems.map((p) => p.code), ['WORKER_STOPPED']);
  // Connected again with an old scan: reported as before.
  assert.deepEqual(evaluateHealth({ heartbeat: { ...paused, hisDisconnected: false }, queue: 0 }, now).problems.map((p) => p.code), ['SCAN_STALE']);
});

test('alertsFor: alert when a problem starts, remind while it lasts, tell when it clears', async () => {
  const { alertsFor } = await import('../src/sync/monitor.js');
  const p = { code: 'WORKER_STOPPED', text: 'stopped' };
  const a = alertsFor(new Map(), [p], 1000, 5000);
  assert.deepEqual(a.messages, ['PROBLEM WORKER_STOPPED: stopped']);
  const b = alertsFor(a.open, [p], 3000, 5000);
  assert.deepEqual(b.messages, []); // no repeat within the reminder interval
  const c = alertsFor(b.open, [p], 7000, 5000);
  assert.equal(c.messages.length, 1);
  assert.match(c.messages[0], /^STILL WORKER_STOPPED/);
  const d = alertsFor(c.open, [], 9000 + 120000, 5000);
  assert.deepEqual(d.messages, ['RESOLVED WORKER_STOPPED after 2 min']);
  assert.equal(d.open.size, 0);
});
