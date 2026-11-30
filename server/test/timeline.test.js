import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline } from '../src/timeline.js';

const sources = (over = {}) => ({
  visits: async () => [
    { type: 'OP', id: 1, date: '2026-11-07T12:57:46', department: 'GENERAL SURGERY', doctor: 'UMESH RAJ', visitKind: 'Review', emergency: 0 },
    { type: 'IP', id: 2, visitNo: 'IP123', date: '2026-07-12T09:22:04', dischargeDate: '2026-07-15T12:44:00', department: 'EMERGENCY MEDICINE', doctor: 'Dr. MEGHA K' },
  ],
  lab: async () => [
    { orderId: 10, orderDate: '2026-09-16T07:13:13', testName: 'GLUCOSE - FASTING', doctor: 'R RAJKUMAR', status: 'Report ready', final: true },
    { orderId: 10, orderDate: '2026-09-16T07:13:13', testName: 'GLUCOSE - 2 HR PP', status: 'In process', final: false },
    { orderId: 10, orderDate: '2026-09-16T07:13:13', testName: 'HIV', status: 'Cancelled', final: false },
    { orderId: 11, orderDate: '2024-10-24T08:00:00', testName: 'URINE COMPLETE', status: 'Report ready', final: true },
  ],
  scans: async () => [{ studyUid: '1.2.3', studyDate: '2026-07-17', studyTime: '11:30', modality: 'DX', description: null, status: 'Report ready', final: true }],
  medicines: async () => [
    { presId: 5, date: '2026-07-14T16:05:01', doctor: 'MEGHA K', dischargeMeds: true, medicines: [{ medicine: 'TAZOMAC ' }, { medicine: 'IPRAVENT' }] },
    { presId: 6, date: '2026-07-13T10:00:00', medicines: [] },
  ],
  surgeries: async () => [{ id: 7, date: '2025-02-27T15:00:00', status: 'Completed', anaesthesia: 'Local anaesthesia', procedures: ['AV fistula'], surgeons: ['APPANRAJ S, M.D'] }],
  physio: async () => [{ id: 8, date: '2026-07-14T14:42:48', physioType: 'limb physio', status: 'Completed', services: ['Post-operative care'], doctor: 'MEGHA K' }],
  ...over,
});

test('timeline: all record types merged, newest first, one event per lab order', async () => {
  const { events, unavailable } = await buildTimeline(sources());
  assert.deepEqual(unavailable, []);
  assert.deepEqual(events.map((e) => e.kind), ['op', 'lab', 'scan', 'medicine', 'physio', 'stay', 'surgery', 'lab']);
  const order = events.find((e) => e.id === 'lab-10');
  assert.equal(order.title, '2 lab tests', 'the cancelled test is left out');
  assert.equal(order.status, '1 of 2 ready');
  assert.equal(order.ready, false);
  assert.deepEqual(order.detail, ['GLUCOSE - FASTING', 'GLUCOSE - 2 HR PP']);
  assert.equal(order.by, 'Dr. R RAJKUMAR', 'the doctor is kept apart, so it always shows');
  assert.equal(events.find((e) => e.id === 'lab-11').title, 'URINE COMPLETE');
  assert.equal(events.find((e) => e.kind === 'scan').title, 'X-ray');
  assert.equal(events.find((e) => e.kind === 'scan').date, '2026-07-17T11:30:00');
  assert.equal(events.find((e) => e.kind === 'stay').detail[1], 'Discharged 2026-07-15');
  assert.equal(events.find((e) => e.kind === 'stay').by, 'Dr. MEGHA K', 'no "Dr. Dr."');
  assert.equal(events.find((e) => e.kind === 'medicine').title, 'Medicines at discharge');
  assert.ok(!events.some((e) => e.id === 'rx-6'), 'an empty prescription is left out');
  assert.deepEqual(events.find((e) => e.kind === 'surgery').detail, ['Local anaesthesia']);
  assert.equal(events.find((e) => e.kind === 'surgery').by, 'Dr. APPANRAJ S');
  assert.equal(events.find((e) => e.kind === 'surgery').to, '/visits?tab=surgeries');
});

test('timeline: a failing source is named, the rest still shown', async () => {
  const { events, unavailable } = await buildTimeline(sources({ scans: async () => { throw new Error('PACS down'); } }));
  assert.deepEqual(unavailable, ['scans']);
  assert.ok(events.length > 0);
  assert.ok(!events.some((e) => e.kind === 'scan'));
});
