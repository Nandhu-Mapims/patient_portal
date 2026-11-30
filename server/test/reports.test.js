import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Writable } from 'node:stream';

// Mock of the finalized-report service, following Patient_Reports_API_Specification.
const FAKE_PDF = Buffer.from('%PDF-1.4\n% fake test document\n%%EOF\n');
const seen = [];
let server;
let reports;

before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    seen.push(url.search);
    const ip = url.searchParams.get('ipnumber');
    if (url.pathname !== '/api/reports') return res.writeHead(404).end();
    if (ip === 'IP00000404') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'No stay found' }));
    }
    if (url.searchParams.get('download') === 'true') {
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': FAKE_PDF.length });
      return res.end(FAKE_PDF);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      patient: { ipNo: ip },
      reports: { lab: { available: true }, summary: { available: false } },
    }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.JWT_SECRET = 'test';
  process.env.REPORTS_API_URL = `http://127.0.0.1:${server.address().port}/`;
  reports = await import('../src/reports/client.js');
});

after(() => server.close());

function fakeResponse() {
  const chunks = [];
  const res = new Writable({
    write(chunk, enc, cb) { chunks.push(chunk); cb(); },
  });
  res.headers = {};
  res.status = (s) => { res.statusCode = s; return res; };
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
  res.body = () => Buffer.concat(chunks);
  return res;
}

test('availability is read from the JSON response', async () => {
  assert.deepEqual(await reports.getStayReportAvailability('IP07034897'), { lab: true, summary: false });
  assert.match(seen.at(-1), /ipnumber=IP07034897/);
});

test('unknown stay => nothing available (not an outage)', async () => {
  assert.deepEqual(await reports.getStayReportAvailability('IP00000404'), { lab: false, summary: false });
});

test('PDF is streamed inline, requesting only the asked-for document', async () => {
  const res = fakeResponse();
  await reports.streamStayReport('IP07034897', 'summary', res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/pdf');
  assert.equal(res.headers['content-disposition'], 'inline');
  assert.deepEqual(res.body(), FAKE_PDF);
  const q = new URLSearchParams(seen.at(-1));
  assert.equal(q.get('summary'), 'true');
  assert.equal(q.get('lab'), 'false');
  assert.equal(q.get('download'), 'true');
});

test('rejects malformed IP numbers and report types before calling the service', async () => {
  const before = seen.length;
  await assert.rejects(reports.getStayReportAvailability('IP1&uhid=1'), { status: 400 });
  await assert.rejects(reports.streamStayReport('IP07034897', 'zip', fakeResponse()), { status: 400 });
  assert.equal(seen.length, before);
});
