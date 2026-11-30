import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewerOnly } from '../src/middleware/requestContext.js';

function run(headers) {
  const req = { get: (h) => headers[h.toLowerCase()] };
  const out = { status: null, next: false };
  const res = { status(s) { out.status = s; return this; }, json() { return this; } };
  viewerOnly(req, res, () => { out.next = true; });
  return out;
}

test('report PDFs are served to the portal viewer only', () => {
  assert.equal(run({ 'x-portal-viewer': '1', 'sec-fetch-dest': 'empty' }).next, true);
  assert.equal(run({ 'x-portal-viewer': '1' }).next, true); // older browsers send no Sec-Fetch-Dest
  assert.equal(run({ 'sec-fetch-dest': 'document' }).status, 403); // URL opened in a tab
  assert.equal(run({ 'x-portal-viewer': '1', 'sec-fetch-dest': 'iframe' }).status, 403);
  assert.equal(run({ 'x-portal-viewer': '1', 'sec-fetch-dest': 'embed' }).status, 403);
  assert.equal(run({}).status, 403);
});
