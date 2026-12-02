import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { config } from '../src/config.js';
import { MONITOR_COOKIE, passwordMatches, requireMonitor } from '../src/routes/monitor.js';

function run(cookie) {
  const out = { status: null, next: false, cleared: false };
  const req = { cookies: cookie ? { [MONITOR_COOKIE]: cookie } : {} };
  const res = { status(c) { out.status = c; return this; }, json() { return this; }, clearCookie() { out.cleared = true; } };
  requireMonitor(req, res, () => { out.next = true; });
  return out;
}

test('monitor: no password set means nobody gets in', () => {
  config.monitor.password = '';
  assert.equal(passwordMatches(''), false);
  assert.equal(passwordMatches('anything'), false);
});

test('monitor: only the right password, and sessions end when it changes', async () => {
  config.monitor.password = 'first-password';
  assert.equal(passwordMatches('first-password'), true);
  assert.equal(passwordMatches('first-passwor'), false);
  assert.equal(passwordMatches(undefined), false);
  // A real session cookie, as /login issues it.
  const issued = [];
  const { monitorRouter } = await import('../src/routes/monitor.js');
  const login = monitorRouter.stack.find((l) => l.route?.path === '/login').route.stack.at(-1).handle;
  login({ body: { password: 'first-password' } }, { cookie: (n, v) => issued.push(v), status() { return this; }, end() {}, json() { return this; } });
  assert.equal(issued.length, 1);
  assert.equal(run(issued[0]).next, true);
  assert.equal(run(null).status, 401);
  assert.equal(run(jwt.sign({ role: 'patient' }, config.jwtSecret)).status, 401); // a patient session is not enough
  assert.equal(run(jwt.sign({ role: 'monitor', pw: 'x' }, 'other-secret')).status, 401);
  config.monitor.password = 'second-password';
  const after = run(issued[0]);
  assert.equal(after.status, 401);
  assert.equal(after.cleared, true);
  config.monitor.password = '';
});
