import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseSource } from '../src/records/index.js';
import { mergeRanges, inRanges } from '../src/store/coverage.js';
import { diffLists, changedFields } from '../src/sync/diff.js';

test('chooseSource: live by default, copy only when it is usable in trial mode', () => {
  assert.equal(chooseSource('live', { ready: true, covered: true }), 'live');
  assert.equal(chooseSource('store', { ready: false, covered: false }), 'store');
  assert.equal(chooseSource('store+live', { ready: true, covered: true }), 'store');
  assert.equal(chooseSource('store+live', { ready: true, covered: false }), 'live'); // not copied yet
  assert.equal(chooseSource('store+live', { ready: false, covered: true }), 'live'); // database down
  assert.equal(chooseSource(undefined, { ready: true, covered: true }), 'live');
});

test('mergeRanges joins overlapping and touching ranges, keeps gaps', () => {
  let r = [];
  r = mergeRanges(r, [1, 1000]);
  r = mergeRanges(r, [1001, 2000]); // touching
  r = mergeRanges(r, [5000, 5000]); // one patient
  r = mergeRanges(r, [1500, 2500]); // overlapping
  assert.deepEqual(r, [[1, 2500], [5000, 5000]]);
  assert.deepEqual(mergeRanges(r, [2501, 4999]), [[1, 5000]]);
});

test('inRanges finds ids in sorted ranges', () => {
  const r = [[1, 10], [20, 20], [30, 40]];
  for (const id of [1, 10, 20, 30, 35, 40]) assert.equal(inRanges(r, id), true, `${id}`);
  for (const id of [0, 11, 19, 21, 29, 41]) assert.equal(inRanges(r, id), false, `${id}`);
  assert.equal(inRanges([], 5), false);
});

const v = (id, date, extra = {}) => ({ type: 'OP', id, date, ...extra });
const key = (r) => `op:${r.id}`;
const now = Date.parse('2026-11-26T12:00:00');

test('diffLists: identical lists match, field names of changes are reported', () => {
  const live = [v(2, '2026-01-02T10:00:00', { doctor: 'A' }), v(1, '2025-01-01T10:00:00')];
  assert.deepEqual(diffLists(live, structuredClone(live), key, { now }), { same: 2, changed: [], missing: [], extra: [], recent: 0, orderOk: true });
  const copy = [v(2, '2026-01-02T10:00:00', { doctor: 'B' }), v(1, '2025-01-01T10:00:00')];
  assert.deepEqual(diffLists(live, copy, key, { now }).changed, [{ key: 'op:2', fields: ['doctor'] }]);
});

test('diffLists: missing vs newer than the copy, extra, and order', () => {
  const live = [v(3, '2026-11-26T09:00:00'), v(2, '2026-01-02T10:00:00'), v(1, '2025-01-01T10:00:00')];
  const d = diffLists(live, [v(1, '2025-01-01T10:00:00'), v(9, '2024-01-01T00:00:00')], key, { now });
  assert.equal(d.recent, 1); // visit 3 is from today
  assert.deepEqual(d.missing, ['op:2']);
  assert.deepEqual(d.extra, ['op:9']);
  const a = [v(2, '2026-01-01'), v(1, '2025-01-01')];
  assert.equal(diffLists(a, [a[1], a[0]], key, { now }).orderOk, false);
  assert.equal(diffLists(a, [a[0]], key, { now }).orderOk, true); // a missing record is not an order problem
});

test('changedFields compares by value, not key order', () => {
  assert.deepEqual(changedFields({ a: 1, b: { c: 2 } }, { b: { c: 2 }, a: 1 }), []);
  assert.deepEqual(changedFields({ a: 1, b: null }, { a: 1 }), ['b']);
});
