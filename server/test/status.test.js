import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labStatus } from '../src/his/queries/lab.js';
import { radStatus } from '../src/his/queries/radiology.js';

test('lab: all components approved and signed => final', () => {
  assert.deepEqual(labStatus({ procStatus: 3, tasks: 20, approved: 20, signed: 20 }), { status: 'Report ready', final: true });
});

test('lab: approved but only provisionally signed => provisional, viewable, not final', () => {
  assert.deepEqual(labStatus({ procStatus: 3, tasks: 3, approved: 3, signed: 3, provisional: 1 }), { status: 'Provisional report', final: false });
});

test('lab: dispatched => final', () => {
  assert.equal(labStatus({ procStatus: 4, tasks: 0 }).final, true);
});

test('lab: some components approved => not final', () => {
  assert.deepEqual(labStatus({ procStatus: 3, tasks: 20, approved: 5, signed: 5 }), { status: 'Partly ready', final: false });
});

test('lab: approved but not digitally signed => not final', () => {
  assert.equal(labStatus({ procStatus: 3, tasks: 2, approved: 2, signed: 0 }).final, false);
});

test('lab: sample collected => in process', () => {
  assert.equal(labStatus({ procStatus: 0, specimen: 1, tasks: 7, approved: 0, signed: 0 }).status, 'In process');
});

test('lab: cancel approved => cancelled', () => {
  assert.equal(labStatus({ procStatus: 0, cancelReq: 1 }).status, 'Cancelled');
});

test('radiology statuses', () => {
  assert.equal(radStatus({ taskStatus: 4 }).final, true);
  assert.equal(radStatus({ taskStatus: 3 }).final, true);
  assert.equal(radStatus({ taskStatus: 2 }).final, false);
  assert.equal(radStatus({ foApproval: 0, procStatus: 0 }).status, 'Pending');
  assert.equal(radStatus({ taskStatus: 0, procStatus: 0, foApproval: 1 }).status, 'In process');
});
