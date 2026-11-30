import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupSurgeries } from '../src/his/queries/surgery.js';
import { componentName } from '../src/his/queries/stay.js';
import { groupBills } from '../src/his/queries/pharmacy.js';

test('surgeries: one entry per OT booking, procedures and surgeons de-duplicated, anaesthesia named', () => {
  const row = (extra) => ({ id: 7, ipId: 55, ipNo: 'IP001', date: '2026-11-11T08:30:00', endDate: '2026-11-11T09:30:00', anaesId: 1, surgery: 'LAPAROSCOPIC CHOLECYSTECTOMY', surgeon: 'Dr A', ...extra });
  const [s] = groupSurgeries([row(), row({ surgeon: 'Dr B' }), row({ surgery: 'ORIF RIGHT RADIUS' }), row({ surgery: 'ORIF RIGHT RADIUS', surgeon: 'Dr B' })], 'Completed');
  assert.equal(s.status, 'Completed');
  assert.deepEqual(s.procedures, ['Laparoscopic cholecystectomy', 'ORIF right radius']);
  assert.deepEqual(s.surgeons, ['Dr A', 'Dr B']);
  assert.equal(s.anaesthesia, 'General anaesthesia');
  assert.equal(s.ipId, 55);
  const [op] = groupSurgeries([row({ ipId: 0, ipNo: '', anaesId: 0, surgery: 'Suture removal' })], 'Planned');
  assert.equal(op.ipId, null);
  assert.equal(op.anaesthesia, null);
  assert.deepEqual(op.procedures, ['Suture removal'], 'mixed-case names are kept as written');
});

test('blood components get plain names without the WD/WOD billing detail', () => {
  assert.equal(componentName('LEUCODEPLETED RED BLOOD CELLS (WOD)'), 'Leucodepleted red blood cells');
  assert.equal(componentName('FRESH FROZEN PLASMA (WD)'), 'Fresh frozen plasma');
  assert.equal(componentName('SINGLE DONOR PLATELET (SDP)'), 'Single donor platelets (SDP)');
});

test('pharmacy bills: amount from charged price, concession against MRP, returns subtracted', () => {
  const r = (extra) => ({ issueId: 1, issueNo: 9, date: '2026-11-10', ipId: 0, ipNo: null, store: 'MAPIMS OP PHARMACY', lineId: 1, medicine: 'X', qty: 10, price: 2, mrp: 2.5, returnedQty: 0, ...extra });
  const [b] = groupBills([r(), r({ lineId: 2, qty: 4, returnedQty: 4 }), r({ lineId: 3, qty: 5, returnedQty: 1, price: 0, mrp: 3 })]);
  assert.equal(b.kind, 'counter');
  assert.deepEqual(b.medicines.map((m) => [m.lineId, m.qty, m.amount]), [[1, 10, 20], [3, 4, 0]]);
  assert.equal(b.amount, 20);
  assert.equal(b.mrpValue, 37);
  assert.equal(b.concession, 17);
  const [stay] = groupBills([r({ issueId: 2, ipId: 5, ipNo: 'IP5' })]);
  assert.equal(stay.kind, 'stay');
  assert.equal(stay.ipNo, 'IP5');
});

test('stay medicines recorded at price 0 are still charged at MRP on the stay bill, never "free"', () => {
  const r = (extra) => ({ issueId: 3, issueNo: 9, date: '2026-10-26', ipId: 133, ipNo: 'IP133', store: 'MAPIMS IP PHARMACY', lineId: 1, medicine: 'TOX', qty: 2, price: 0, mrp: 42.6, returnedQty: 0, ...extra });
  const [b] = groupBills([r(), r({ lineId: 2, medicine: 'SUMOL 1G', price: 203.74, mrp: 203.74 }), r({ lineId: 3, qty: 3, returnedQty: 1, mrp: 10 })]);
  assert.deepEqual(b.medicines.map((m) => m.amount), [85.2, 407.48, 20]);
  assert.equal(b.amount, 512.68);
  assert.equal(b.concession, 0);
});

test('surgeries: urgency, category, department, time taken and anaesthetists', () => {
  const row = { id: 9, ipId: 1, ipNo: 'IP9', date: '2026-11-21T10:00:00', endDate: '2026-11-21T11:25:00', anaesId: 2, urgencyId: 2, categoryId: 1, surgery: 'TKR', surgeon: 'Dr A', department: 'OTORHINOLARYNGOLOGY (ENT)' };
  const [s] = groupSurgeries([row], 'Completed', new Map([[9, ['Dr K']]]));
  assert.equal(s.urgency, 'Emergency');
  assert.equal(s.category, 'Major surgery');
  assert.equal(s.department, 'Otorhinolaryngology (ENT)');
  assert.equal(s.minutes, 85);
  assert.deepEqual(s.anaesthetists, ['Dr K']);
  const [odd] = groupSurgeries([{ ...row, endDate: '2026-11-21T09:00:00', urgencyId: 7, categoryId: null, department: null }], 'Completed');
  assert.equal(odd.minutes, null, 'end before start: no time shown');
  assert.equal(odd.urgency, null);
  assert.equal(odd.category, null);
  assert.deepEqual(odd.anaesthetists, []);
});

test('discharge summary: final once the patient is discharged, signed or not', async () => {
  const { summaryIsFinal } = await import('../src/his/queries/discharge.js');
  assert.equal(summaryIsFinal({ ipId: 1, dischargedOn: '2026-11-28T13:53:00' }), true);
  assert.equal(summaryIsFinal({ ipId: 1, dischargedOn: null, signed: 1 }), false); // still admitted: a draft
  assert.equal(summaryIsFinal({ ipId: 1, dischargedOn: '' }), false);
  assert.equal(summaryIsFinal(null), false);
});
