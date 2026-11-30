import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { config } from '../src/config.js';
import { COOKIE_NAME, requireAuth } from '../src/auth/session.js';

// Runs requireAuth with a token whose times are shifted into the past; returns what happened.
function run(claims, { ageSeconds = 0 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const token = jwt.sign({ ...claims, iat: now - ageSeconds }, config.jwtSecret, { expiresIn: `${config.sessionMinutes}m` });
  const out = { cookies: [], cleared: false, status: null, next: false, patient: null };
  const req = { cookies: { [COOKIE_NAME]: token } };
  const res = {
    cookie: (name, value) => out.cookies.push({ name, value }),
    clearCookie: () => { out.cleared = true; },
    status(code) { out.status = code; return this; },
    json() { return this; },
  };
  requireAuth(req, res, () => { out.next = true; out.patient = req.patient; });
  return out;
}

const base = { sub: '42', uhid: '123', name: 'TEST', since: '2026-11-01T10:00:00' };

test('a fresh session is accepted and not renewed on every request', () => {
  const r = run({ ...base, sat: Math.floor(Date.now() / 1000) });
  assert.equal(r.next, true);
  assert.equal(r.patient.patId, 42);
  assert.equal(r.cookies.length, 0);
});

test('a session past half its idle time is renewed, keeping sign-in time and "since"', () => {
  const sat = Math.floor(Date.now() / 1000) - 20 * 60;
  const r = run({ ...base, sat }, { ageSeconds: 20 * 60 });
  assert.equal(r.next, true);
  assert.equal(r.cookies.length, 1);
  const renewed = jwt.verify(r.cookies[0].value, config.jwtSecret);
  assert.equal(renewed.sat, sat);
  assert.equal(renewed.since, base.since);
  assert.equal(renewed.sub, '42');
  assert.ok(renewed.exp - renewed.iat === config.sessionMinutes * 60);
});

test('a session older than the absolute limit is ended even if recently renewed', () => {
  const sat = Math.floor(Date.now() / 1000) - (config.sessionMaxHours * 3600 + 60);
  const r = run({ ...base, sat });
  assert.equal(r.next, false);
  assert.equal(r.status, 401);
  assert.equal(r.cleared, true);
});

test('older tokens without a sign-in time still work (sign-in time taken from iat)', () => {
  const r = run(base, { ageSeconds: 60 });
  assert.equal(r.next, true);
});
