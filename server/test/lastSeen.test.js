import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toIstString, isAfter } from '../src/lastSeen.js';

test('previous sign-in is converted to IST without a zone, like HIS timestamps', () => {
  assert.equal(toIstString(new Date('2026-11-04T09:50:00Z')), '2026-11-04T15:20:00');
  assert.equal(toIstString(null), null);
  assert.equal(toIstString('not a date'), null);
});

test('isAfter compares HIS and PACS date-times with the previous sign-in', () => {
  const since = '2026-11-04T15:20:00';
  assert.equal(isAfter('2026-11-04T15:20:01.123', since), true);
  assert.equal(isAfter('2026-11-04 16:00:00', since), true);
  assert.equal(isAfter('2026-11-04T15:19:59', since), false);
  assert.equal(isAfter('2026-11-05T00:00', since), true);
  assert.equal(isAfter(null, since), false);
  assert.equal(isAfter('2026-11-05T00:00', null), false); // first sign-in: nothing is "new"
});
