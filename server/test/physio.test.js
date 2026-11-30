import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conditionHelp, groupSessions, physioStatus, treatmentTerms } from '../src/his/queries/physio.js';

const row = (id, extra = {}) => ({
  id, date: '2026-10-09T12:01:59', completedDate: '2026-10-10T15:20:35', opId: 5, ipId: 0, ipNo: null,
  status: 1, cancelApproved: null, doctor: 'TEST', physioType: null, requested: null, remarks: 'FOLLOW UP',
  subjective: 'Pain in the heel ', objective: 'Ray x shows new bone formation', assessment: 'CALCANEAL SPUR', planText: 'US & EXERCISES',
  service: 'PHYSIOTHERAPY CHARGES', ...extra,
});

test('status follows the vendor report: completed, cancelled only when approved, else in progress', () => {
  assert.deepEqual(physioStatus({ status: 1 }), { status: 'Completed', final: true });
  assert.deepEqual(physioStatus({ status: 2, cancelApproved: 1 }), { status: 'Cancelled', final: false });
  assert.equal(physioStatus({ status: 2, cancelApproved: 0 }).status, 'In progress');
  assert.equal(physioStatus({ status: 0 }).status, 'In progress');
});

test('one entry per session, with SOAP notes only once completed', () => {
  const list = groupSessions([
    row(1),
    row(1, { service: 'PHYSIO -Post-Operative Care' }),
    row(2, { status: 0 }),
    row(3, { opId: 0, ipId: 9, ipNo: 'IP123', subjective: '.', objective: 'IP', assessment: null, planText: '', physioType: 'limb  physio', requested: 'EXERCISE', service: 'PHYSIO -CPM ( Ward)' }),
  ]);
  assert.equal(list.length, 3);
  assert.deepEqual(list[0].services, ['Physiotherapy session', 'Post-operative care']);
  assert.deepEqual(list[0].notes.map((n) => n.label), ['Complaint', 'Findings', 'Assessment', 'Treatment']);
  assert.equal(list[0].notes[0].value, 'Pain in the heel');
  assert.deepEqual(list[0].treatments, ['Ultrasound therapy', 'Exercises']);
  assert.equal(list[1].status, 'In progress');
  assert.deepEqual(list[1].notes, [], 'notes of an unfinished session are not shown');
  assert.equal(list[1].completedDate, null);
  assert.equal(list[2].type, 'IP');
  assert.deepEqual(list[2].notes, [], 'placeholder text ("." / "IP") is dropped');
  assert.equal(list[2].physioType, 'limb physio');
  assert.deepEqual(list[2].services, ['CPM (ward)']);
});

test('a ward entry with only the first field filled is the treatment given, not a complaint', () => {
  const [s] = groupSessions([row(1, { opId: 0, ipId: 9, subjective: 'IFT AND WAX', objective: '', assessment: null, planText: ' ' })]);
  assert.deepEqual(s.notes, [{ label: 'Treatment given', value: 'IFT AND WAX' }]);
  assert.deepEqual(s.treatments, ['Interferential therapy', 'Wax bath therapy']);
  const [junk] = groupSessions([row(2, { subjective: '45', objective: '', assessment: '', planText: '' })]);
  assert.deepEqual(junk.notes, [], 'a bare number is not a note');
  assert.deepEqual(treatmentTerms('EXRECISE'), ['Exercises'], 'common misspellings of exercise');
});

test('treatment abbreviations are spelled out in the order written', () => {
  assert.deepEqual(treatmentTerms('IFT & EXERCISE'), ['Interferential therapy', 'Exercises']);
  assert.deepEqual(treatmentTerms('WAX+EX'), ['Wax bath therapy', 'Exercises']);
  assert.deepEqual(treatmentTerms('IFT IPT'), ['Interferential therapy', 'Lumbar (pelvic) traction']);
  assert.deepEqual(treatmentTerms('IFT & LASER THERAPY'), ['Interferential therapy', 'Laser therapy']);
  assert.deepEqual(treatmentTerms('ELECTRICAL STIMULATION'), ['Electrical muscle stimulation']);
  assert.deepEqual(treatmentTerms('LOW BACK PAIN'), []);
  assert.deepEqual(treatmentTerms(null), []);
});

test('common assessment terms get a plain-language meaning', () => {
  assert.deepEqual(conditionHelp('PTS IP JOINT').map((x) => x.term), ['PTS', 'IP joint']);
  assert.deepEqual(conditionHelp('B/L OA KNEE').map((x) => x.term), ['OA', 'B/L']);
  assert.deepEqual(conditionHelp('RIGHT PA SHOULDER').map((x) => x.term), ['PA shoulder']);
  assert.deepEqual(conditionHelp('LATERAL EPICONDYLITIS').map((x) => x.meaning), ['tennis elbow']);
  assert.deepEqual(conditionHelp('LOW BACK PAIN'), []);
  assert.deepEqual(conditionHelp(''), []);
});
