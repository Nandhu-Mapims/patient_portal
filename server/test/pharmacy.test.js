import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupIssues } from '../src/his/queries/pharmacy.js';

const row = (issueId, lineId, extra = {}) => ({
  issueId, issueNo: 100 + issueId, date: '2026-11-10T00:00:00', store: 'MAPIMS OP PHARMACY', doctor: 'TEST',
  lineId, medicine: 'PARACETAMOL', strength: '500', strengthUnit: 'Mg', form: 'TABLETS', qty: 10, mrp: 2, returnedQty: 0,
  ...extra,
});

test('groups free OP pharmacy lines per issue, with the MRP value', () => {
  const list = groupIssues([row(1, 11), row(1, 12, { medicine: 'CETIRIZINE', qty: 5, mrp: 3 }), row(2, 21)]);
  assert.equal(list.length, 2);
  assert.equal(list[0].medicines.length, 2);
  assert.equal(list[0].value, 35);
  assert.equal(list[0].store, 'MAPIMS OP Pharmacy');
});

test('subtracts returned quantities and drops fully returned lines and issues', () => {
  const list = groupIssues([
    row(1, 11, { returnedQty: 4 }),
    row(1, 12, { returnedQty: 10 }),
    row(2, 21, { returnedQty: 10 }),
  ]);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].medicines.map((m) => [m.lineId, m.qty]), [[11, 6]]);
  assert.equal(list[0].value, 12);
});
