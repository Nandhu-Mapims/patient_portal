import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { config } from '../src/config.js';
import { mobileKey, nameWords, patientFind, patientExtras, nameQuery, mobileQuery } from '../src/admin/searchFields.js';
import { hashPassword, verifyPassword, newPassword, passwordProblem } from '../src/admin/users.js';
import { ageOf } from '../src/admin/search.js';
import { dayRange, istDay, checkDays, previousRange, EMERGENCY_DEPT } from '../src/admin/dashboards.js';
import { requireAuth, COOKIE_NAME } from '../src/auth/session.js';
import { finishDocs } from '../src/store/docs.js';

test('admin search: mobile keys are the last 10 digits, whatever the format', () => {
  assert.equal(mobileKey('+91 98765 43210'), '9876543210');
  assert.equal(mobileKey('09876543210'), '9876543210');
  assert.equal(mobileKey('98765-43210'), '9876543210');
  assert.equal(mobileKey('12345'), null);
  assert.equal(mobileKey(null), null);
  assert.deepEqual(patientFind({ mobile: '9876543210', whatsApp: '+919876543210', name: 'x' }).mobile, ['9876543210']);
  assert.deepEqual(mobileQuery('98765 43210').filter, { 'find.mobile': '9876543210' });
  assert.ok(mobileQuery('123').error);
});

test('admin search: name words in capitals; every typed word must start a word', () => {
  assert.deepEqual(nameWords('Raj  kumar.S'), ['RAJ', 'KUMAR', 'S']);
  assert.deepEqual(nameWords(''), []);
  const q = nameQuery('s rajk');
  assert.deepEqual(q.filter['find.name'].$all.map(String), ['/^RAJK/', '/^S/']); // longest first
  assert.ok(nameQuery('ra').error);
  assert.ok(nameQuery('a b c d e f ghi').error);
  assert.ok(nameQuery('.*').error); // no regex from the user's text
});

test('admin search: patient extras keep the order the sync hash depends on', () => {
  const data = { uhid: ' 123 ', name: 'A B', mobile: '9876543210' };
  assert.deepEqual(Object.keys(patientExtras(data, 1)), ['uhid', 'dead', 'find']);
  assert.equal(patientExtras(data, 1).uhid, '123');
  assert.equal(patientExtras(data, 1).dead, true);
  const a = finishDocs(1, [{ _id: 'pat:1', date: null, data, ...patientExtras(data, 0) }])[0];
  const b = finishDocs(1, [{ _id: 'pat:1', date: null, data, ...patientExtras({ ...data }, false) }])[0];
  assert.equal(a.hash, b.hash);
});

test('admin accounts: passwords are hashed and checked', async () => {
  const h = await hashPassword('correct horse 1');
  assert.match(h, /^scrypt\$/);
  assert.equal(await verifyPassword('correct horse 1', h), true);
  assert.equal(await verifyPassword('correct horse 2', h), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
  assert.notEqual(await hashPassword('same'), await hashPassword('same')); // salted
  const p = newPassword();
  assert.equal(p.length, 12);
  assert.doesNotMatch(p, /[01OIlo]/);
  assert.ok(passwordProblem('short'));
  assert.ok(passwordProblem('ramesh-is-here-1', { username: 'ramesh' }));
  assert.ok(passwordProblem('aaaaaaaaaaaa'));
  assert.equal(passwordProblem('a-good-password-9', { username: 'ramesh' }), null);
});

test('admin summary: age from date of birth, else as recorded at registration', () => {
  const now = new Date('2026-12-09T10:00:00');
  assert.deepEqual(ageOf({ dob: '1970-12-10T00:00:00', age: 5 }, now), { years: 55, fromDob: true });
  assert.deepEqual(ageOf({ dob: '1970-12-09T00:00:00' }, now), { years: 56, fromDob: true });
  assert.deepEqual(ageOf({ dob: null, age: 40 }, now), { years: 40, fromDob: false });
  assert.equal(ageOf({ dob: '1800-01-01', age: 0 }, now), null);
});

test('admin dashboards: days in India time', () => {
  // 20:00 UTC on 8 Dec is 01:30 on 9 Dec in India
  const now = Date.parse('2026-12-08T20:00:00Z');
  assert.equal(istDay(now), '2026-12-09');
  const r = dayRange(7, now);
  assert.deepEqual([r.list[0], r.list.at(-1), r.end], ['2026-12-03', '2026-12-09', '2026-12-10']);
  assert.equal(r.start.toISOString(), '2026-12-02T18:30:00.000Z');
  assert.equal(checkDays('30'), 30);
  assert.equal(checkDays('1000'), 14);
  // The previous period: the same number of days, ending the day before the range starts.
  const p = previousRange(7, now);
  assert.deepEqual([p.list.length, p.list[0], p.list.at(-1), p.end], [7, '2026-11-26', '2026-12-02', '2026-12-03']);
});

test('admin dashboards: emergency is the Emergency department', () => {
  const re = new RegExp(EMERGENCY_DEPT, 'i');
  assert.ok(re.test('EMERGENCY MEDICINE'));
  assert.ok(re.test('Casualty'));
  assert.ok(!re.test('GENERAL MEDICINE'));
});

function runAuth(claims, method = 'GET', { iatAgo = 0 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const token = jwt.sign({ ...claims, iat: now - iatAgo }, config.jwtSecret, { expiresIn: '1h' });
  const out = { status: null, next: false, body: null };
  const req = { method, cookies: { [COOKIE_NAME]: token } };
  const res = {
    status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; }, cookie() {}, clearCookie() {},
  };
  requireAuth(req, res, () => { out.next = true; });
  return { ...out, patient: req.patient };
}

test('admin view of a patient portal: read-only, named, and short', () => {
  const now = Math.floor(Date.now() / 1000);
  const view = { sub: '5', uhid: '1000005', name: 'X', sat: now, adm: 'boss' };
  const get = runAuth(view);
  assert.equal(get.next, true);
  assert.equal(get.patient.adminView, 'boss');
  const post = runAuth(view, 'POST');
  assert.equal(post.next, false);
  assert.equal(post.status, 403);
  assert.equal(post.body.code, 'ADMIN_VIEW');
  // A patient's own session may still post (consent etc.)
  assert.equal(runAuth({ sub: '5', uhid: '1000005', sat: now }, 'POST').next, true);
  // The admin view ends after ADMIN_VIEW_MINUTES; a patient's session lasts longer.
  const old = now - (config.adminViewMinutes + 1) * 60;
  assert.equal(runAuth({ ...view, sat: old }).status, 401);
  assert.equal(runAuth({ sub: '5', uhid: '1000005', sat: old }).next, true);
});
