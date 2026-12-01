import { test } from 'node:test';
import assert from 'node:assert/strict';
import { patScope, isRangeScope, MAX_PAT_RANGE, CENSUS_PAT_TYPE, assertReadOnly } from '../src/his/sql.js';
import { planWrites, scopeFilter } from '../src/store/write.js';
import { finishDocs, recordsOf, dataHash } from '../src/store/docs.js';
import { byPatient } from '../src/his/sql.js';
import { sanitizeHtml } from '../src/store/sanitize.js';

test('patScope: one patient or a capped range, always safe integers, never census entries', () => {
  const census = (c) => `not exists (select 1 from KMCH_FrontOffice.dbo.Mast_Patient zp where zp.iPat_id = ${c} and zp.iPat_Type_id = ${CENSUS_PAT_TYPE})`;
  assert.equal(CENSUS_PAT_TYPE, 62);
  assert.equal(patScope({ patId: 42 }, 'p.iPat_id'), `(p.iPat_id = 42 and ${census('p.iPat_id')})`);
  assert.equal(patScope({ patId: '42' }, 'p.iPat_id'), `(p.iPat_id = 42 and ${census('p.iPat_id')})`);
  assert.equal(patScope({ fromPatId: 1, toPatId: 5000 }, 'o.iPat_id'), `(o.iPat_id between 1 and 5000 and ${census('o.iPat_id')})`);
  assert.equal(isRangeScope({ patId: 1 }), false);
  assert.equal(isRangeScope({ fromPatId: 1, toPatId: 2 }), true);
  assert.throws(() => patScope({}, 'p.iPat_id'), TypeError);
  assert.throws(() => patScope({ patId: '1 or 1=1' }, 'p.iPat_id'), TypeError);
  assert.throws(() => patScope({ fromPatId: 10, toPatId: 5 }, 'p.iPat_id'), RangeError);
  assert.throws(() => patScope({ fromPatId: 1, toPatId: MAX_PAT_RANGE + 1 }, 'p.iPat_id'), RangeError);
  assert.throws(() => patScope({ patId: 1 }, 'iPat_id; drop'), TypeError);
  assert.doesNotThrow(() => assertReadOnly(`select 1 where ${patScope({ fromPatId: 1, toPatId: 9 }, 'p.iPat_id')}`));
});

test('scopeFilter matches the scope in Mongo', () => {
  assert.deepEqual(scopeFilter({ patId: '7' }), { patId: 7 });
  assert.deepEqual(scopeFilter({ fromPatId: 1, toPatId: 9 }), { patId: { $gte: 1, $lte: 9 } });
  assert.throws(() => scopeFilter({}), TypeError);
});

test('finishDocs: page order becomes seq; extras sit beside data and are part of the hash', () => {
  const docs = finishDocs('9', [
    { _id: 'op:2', date: '2026-02-01T09:00:00', data: { id: 2 } },
    { _id: 'op:1', date: null, data: { id: 1 }, trend: [1] },
  ]);
  assert.deepEqual(docs.map((d) => [d._id, d.patId, d.seq, d.date]), [['op:2', 9, 0, '2026-02-01T09:00:00'], ['op:1', 9, 1, null]]);
  assert.deepEqual(docs[1].trend, [1]);
  assert.equal('trend' in docs[1].data, false);
  const moved = finishDocs(9, [{ _id: 'op:1', date: null, data: { id: 1 }, trend: [1] }])[0];
  assert.notEqual(moved.hash, docs[1].hash); // same data, new position: rewritten
  const extraChanged = finishDocs(9, [{ _id: 'op:2', date: null, data: { id: 2 }, trend: [2] }])[0];
  assert.notEqual(extraChanged.hash, finishDocs(9, [{ _id: 'op:2', date: null, data: { id: 2 } }])[0].hash);
});

test("recordsOf and byPatient keep each patient's rows in query order, without patId", () => {
  const map = byPatient([{ patId: 2, a: 1 }, { patId: 1, a: 2 }, { patId: 2, a: 3 }]);
  assert.deepEqual([...map], [[2, [{ a: 1 }, { a: 3 }]], [1, [{ a: 2 }]]]);
  const rec = recordsOf(map, (r, patId) => ({ _id: `x:${r.a}`, data: { ...r, patId } }));
  assert.deepEqual(rec.get(2).map((r) => r._id), ['x:1', 'x:3']);
});

test('sanitizeHtml keeps plain formatting and drops anything active', () => {
  const html = '<!DOCTYPE html><html><head><style>p{}</style></head><body onload="x()">'
    + '<p class="a" style="color:red" onclick="steal()">Diagnosis: <b>OK</b></p>'
    + '<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">link</a>'
    + '<table border="1"><tr><td colspan="2" onmouseover="x">A</td></tr></table><!-- note --><iframe src="x"></iframe></body></html>';
  const out = sanitizeHtml(html);
  assert.equal(out, '<p>Diagnosis: <b>OK</b></p>link<table><tr><td colspan="2">A</td></tr></table>');
  for (const bad of ['script', 'onclick', 'onerror', 'javascript', 'iframe', 'style', 'img', 'href']) assert.equal(out.includes(bad), false, bad);
  assert.equal(sanitizeHtml('a < b and <p'), 'a &lt; b and &lt;p');
  // Removing the inner script re-forms an outer <script> tag; tag filtering then drops it, leaving text.
  assert.equal(sanitizeHtml('<scr<script>x</script>ipt>alert(1)</script>'), 'alert(1)');
  assert.equal(sanitizeHtml(null), '');
});

const doc = (id, v = 1) => ({ _id: id, patId: 1, date: null, data: { v }, hash: dataHash({ v }) });

test('planWrites: adds new, rewrites changed, skips unchanged', () => {
  const now = new Date('2026-11-26T00:00:00Z');
  const existing = [{ _id: 'a', hash: dataHash({ v: 1 }), removedAt: null }, { _id: 'b', hash: dataHash({ v: 1 }), removedAt: null }];
  const { ops, counts } = planWrites([doc('a'), doc('b', 2), doc('c')], existing, now);
  assert.deepEqual(counts, { added: 1, changed: 1, unchanged: 1, restored: 0, removed: 0 });
  assert.deepEqual(ops.map((o) => o.replaceOne.filter._id), ['b', 'c']);
  assert.equal(ops[0].replaceOne.upsert, true);
  assert.equal(ops[0].replaceOne.replacement.syncedAt, now);
  assert.equal(ops[0].replaceOne.replacement.removedAt, null);
});

test('planWrites: records HIS no longer returns are marked removed, and restored if they come back', () => {
  const now = new Date();
  const gone = planWrites([doc('a')], [{ _id: 'a', hash: dataHash({ v: 1 }) }, { _id: 'x', hash: 'h' }, { _id: 'y', hash: 'h', removedAt: now }], now);
  assert.equal(gone.counts.removed, 1); // y was already removed
  assert.deepEqual(gone.ops.at(-1).updateMany.filter, { _id: { $in: ['x'] } });
  const back = planWrites([doc('y')], [{ _id: 'y', hash: dataHash({ v: 1 }), removedAt: now }], now);
  assert.equal(back.counts.restored, 1);
  assert.equal(back.ops[0].replaceOne.replacement.removedAt, null);
});

test('planWrites: empty scope removes everything stored for it; duplicates from HIS are written once', () => {
  assert.equal(planWrites([], [{ _id: 'a', hash: 'h' }]).counts.removed, 1);
  const dup = planWrites([doc('a'), doc('a', 2)], []);
  assert.equal(dup.counts.added, 1);
  assert.equal(dup.ops.length, 1);
});

test('nextBatchSize: quick batches grow to the range cap, slow ones shrink to the floor', async () => {
  const { nextBatchSize, FAST_MS, SLOW_MS } = await import('../src/sync/jobs.js');
  assert.equal(nextBatchSize(5000, FAST_MS - 1), 10000);
  assert.equal(nextBatchSize(15000, 100), MAX_PAT_RANGE);
  assert.equal(nextBatchSize(5000, 5000), 5000); // in between: unchanged
  assert.equal(nextBatchSize(5000, SLOW_MS + 1), 2500);
  assert.equal(nextBatchSize(300, SLOW_MS + 1, { min: 250 }), 250);
  assert.ok(SLOW_MS > 2 * FAST_MS); // a doubled batch must not count as slow at once
  // After a slow spell the size must grow back, even where every batch takes about 2 s (the VPS).
  let size = 625;
  for (let i = 0; i < 10; i++) size = nextBatchSize(size, 1200 + 0.8 * size, { min: 625 });
  assert.ok(size >= 5000, `stuck at ${size}`);
});
