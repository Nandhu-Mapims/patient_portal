import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { memo, clearCache } from '../src/his/cache.js';

beforeEach(() => clearCache());

test('memo shares one load between concurrent callers and reuses it until expiry', async () => {
  let calls = 0;
  const load = async () => { calls += 1; return ['row']; };
  const [a, b] = await Promise.all([memo('k', 1000, load), memo('k', 1000, load)]);
  assert.deepEqual(a, ['row']);
  assert.equal(a, b);
  await memo('k', 1000, load);
  assert.equal(calls, 1);
});

test('memo reloads after the TTL', async () => {
  let calls = 0;
  const load = async () => ++calls;
  await memo('k', 0, load);
  await memo('k', 0, load);
  assert.equal(calls, 2);
});

test('memo does not keep failures', async () => {
  let calls = 0;
  const load = async () => { calls += 1; if (calls === 1) throw new Error('HIS down'); return 'ok'; };
  await assert.rejects(memo('k', 60000, load));
  assert.equal(await memo('k', 60000, load), 'ok');
  assert.equal(calls, 2);
});

test('memo keys are separate per patient', async () => {
  assert.equal(await memo('lab:1', 60000, async () => 'one'), 'one');
  assert.equal(await memo('lab:2', 60000, async () => 'two'), 'two');
});
