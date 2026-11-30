import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleLabResult, trendPoints } from '../src/his/queries/labResults.js';

const head = { itemId: 7, testName: 'CBC', testGroup: 'HAEMATOLOGY', orderDate: '2026-11-01T09:00:00', labNo: 'L1', doctor: 'D', opId: 5, ipId: null, procStatus: 3, specimen: 1, cancelReq: null };
const task = (taskId, extra = {}) => ({ taskId, taskApproved: 1, taskStatus: 3, taskSigned: 1, approvedOn: '2026-11-01T12:00:00', displayOrder: 1, ...extra });
const value = (taskId, resultId, extra = {}) => ({ taskId, resultId, paramId: 302, label: 'Haemoglobin', descriptive: 0, value: '11.5', low: '12', high: '16', unit: 'g/dL', ...extra });

test('assembleLabResult: only released components, in display then task order, whatever order they arrive in', () => {
  const comps = [task(30, { displayOrder: 1 }), task(10, { displayOrder: 1 }), task(20, { taskSigned: 0 })]; // 20 not signed
  const values = [value(30, 3, { label: 'B' }), value(10, 1, { label: 'A' }), value(20, 2, { label: 'Hidden' })];
  const r = assembleLabResult(head, comps, values);
  assert.deepEqual(r.results.map((x) => x.name), ['A', 'B']);
  assert.equal(r.componentsTotal, 3);
  assert.equal(r.componentsReleased, 2);
  assert.equal(r.visit, 'Outpatient');
  assert.equal(r.results[0].flag, 'Low');
  assert.deepEqual(assembleLabResult(head, [...comps].reverse(), [...values].reverse()), r);
});

test('assembleLabResult: a cancelled test releases nothing; cultures follow released task order', () => {
  const cultures = new Map([[10, [{ testName: 'URINE C&S' }]], [20, [{ testName: 'BLOOD C&S' }]]]);
  const r = assembleLabResult(head, [task(20), task(10)], [], cultures);
  assert.deepEqual(r.cultures.map((c) => c.testName), ['URINE C&S', 'BLOOD C&S']);
  const cancelled = assembleLabResult({ ...head, cancelReq: 1 }, [task(10)], [value(10, 1)], cultures);
  assert.equal(cancelled.status, 'Cancelled');
  assert.deepEqual(cancelled.results, []);
  assert.deepEqual(cancelled.cultures, []);
});

test('trendPoints: released numeric values with their range, dated by approval', () => {
  const pts = trendPoints(head, [task(10), task(20, { taskApproved: 0 })], [value(10, 1, { critLow: '7.0', critHigh: '0' }), value(20, 2), value(10, 3, { descriptive: 1, text: 'see note', paramId: 400 })]);
  assert.equal(pts.length, 1);
  assert.deepEqual(pts[0], {
    paramId: 302, name: 'Haemoglobin', resultId: 1, date: '2026-11-01T12:00:00', value: 11.5, display: '11.5',
    flag: 'Low', low: 12, high: 16, unit: 'g/dL', itemId: 7, testName: 'CBC',
    range: '12 – 16', critLow: 7, critHigh: null,
  });
});
