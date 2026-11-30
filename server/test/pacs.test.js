import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Writable } from 'node:stream';

// Mock of PACS Connect, following PACS_Connect_Reports_API_Documentation.
const FAKE_PDF = Buffer.from('%PDF-1.4\n% fake scan report\n%%EOF\n');
const UHID = '1234567';
const FINAL_UID = '1.2.840.1.1';
const DRAFT_UID = '1.2.840.1.2';
const OTHER_UID = '1.2.840.9.9';
const NUMERIC_UID = '364123'; // PACS's own numeric study ID, used for about a third of studies
const WORD_UID = '1.2.840.1.3'; // FINAL in PACS, but only a Word file: not a final report
const fileCalls = [];

function study(uid, uhid, status, extra = {}) {
  const final = status === 'FINAL';
  return {
    studyUid: uid, uhid, patientId: uhid, patientName: 'TEST PATIENT', studyDate: '2026-11-10', studyTime: '10:15:00.000000',
    modality: 'CT', status, finalizedBy: 'Dr. Test', studyDescription: 'CT BRAIN PLAIN',
    report: {
      available: status !== 'NEW', isFinal: final, hasFinalPdf: final, hasDocx: !final,
      selectedType: final ? 'FINAL_PDF' : 'DRAFT_DOCX', format: final ? 'pdf' : 'docx',
    },
    ...extra,
  };
}

const STUDIES = {
  [FINAL_UID]: study(FINAL_UID, UHID, 'FINAL'),
  [DRAFT_UID]: study(DRAFT_UID, UHID, 'READ', { studyDate: '2026-11-11', modality: 'MR' }),
  [OTHER_UID]: study(OTHER_UID, '7654321', 'FINAL'),
  [NUMERIC_UID]: study(NUMERIC_UID, UHID, 'FINAL', { studyDate: '2026-11-04', modality: 'CT' }),
  [WORD_UID]: study(WORD_UID, UHID, 'FINAL', {
    studyDate: '2025-10-29', modality: 'DX',
    report: { available: true, isFinal: true, hasFinalPdf: false, hasDoc: true, selectedType: 'FINAL_DOC', format: 'doc' },
  }),
};

let server;
let pacs;

before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/api/reports') {
      const uhid = url.searchParams.get('uhid');
      // Includes another patient's study to prove the client filters by UHID itself.
      const data = Object.values(STUDIES).filter((s) => s.uhid === uhid || s.studyUid === OTHER_UID);
      return json(200, { success: true, summary: { totalPages: 1 }, data });
    }
    const m = url.pathname.match(/^\/api\/reports\/([\d.]+)(\/file|\/download)?$/);
    if (!m || !STUDIES[m[1]]) return json(404, { success: false, error: 'Study not found' });
    if (m[2] === '/download') return json(500, { error: 'download must never be called' });
    if (m[2] === '/file') {
      fileCalls.push(m[1] + url.search);
      res.writeHead(200, {
        'Content-Type': 'application/pdf', 'Content-Length': FAKE_PDF.length,
        'Content-Disposition': 'attachment; filename="TEST_PATIENT_1234567.pdf"',
      });
      return res.end(FAKE_PDF);
    }
    return json(200, { success: true, data: STUDIES[m[1]] });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.PACS_API_URL = `http://127.0.0.1:${server.address().port}/`;  pacs = await import('../src/pacs/client.js');
});

after(() => server.close());

function sink() {
  const chunks = [];
  const headers = {};
  const res = new Writable({ write(c, _e, cb) { chunks.push(c); cb(); } });
  res.status = (s) => { res.statusCode = s; return res; };
  res.setHeader = (k, v) => { headers[k.toLowerCase()] = v; };
  return { res, headers, body: () => Buffer.concat(chunks) };
}

test('lists only this patient\'s studies, newest first, with final and draft told apart', async () => {
  const list = await pacs.listPacsStudies(UHID);
  assert.deepEqual(list.map((s) => s.studyUid), [DRAFT_UID, FINAL_UID, NUMERIC_UID, WORD_UID]);
  assert.equal(list[2].status, 'Report ready', 'numeric study IDs are listed too');
  assert.equal(list[3].status, 'Report viewing unavailable', 'a Word-only FINAL report is done but cannot be opened');
  assert.equal(list[3].final, false, 'a Word-only report is never opened');
  assert.equal(list[3].reportedBy, null);
  assert.equal(list[0].status, 'In progress');
  assert.equal(list[0].final, false);
  assert.equal(list[0].reportedBy, null);
  assert.equal(list[1].status, 'Report ready');
  assert.equal(list[1].reportedBy, 'Dr. Test');
  assert.equal(list[1].description, 'CT BRAIN PLAIN');
  assert.ok(!list.some((s) => s.studyUid === OTHER_UID));
});

test('streams a final PDF inline, via /file?format=pdf, without the patient-name filename', async () => {
  const { res, headers, body } = sink();
  await pacs.streamPacsReport(UHID, FINAL_UID, res);
  assert.equal(headers['content-type'], 'application/pdf');
  assert.equal(headers['content-disposition'], 'inline');
  assert.ok(body().toString().startsWith('%PDF'));
  assert.ok(fileCalls.includes(`${FINAL_UID}?format=pdf`));
  const numeric = sink();
  await pacs.streamPacsReport(UHID, NUMERIC_UID, numeric.res);
  assert.ok(numeric.body().toString().startsWith('%PDF'), 'numeric study IDs open too');
});

test('a study already verified from the patient\'s own list skips the metadata lookup', async () => {
  const { res, body } = sink();
  await pacs.streamPacsReport(UHID, FINAL_UID, res, { verified: true });
  assert.ok(body().toString().startsWith('%PDF'));
});

test('refuses drafts, other patients\' studies, unknown and malformed study IDs', async () => {
  const before = fileCalls.length;
  for (const uid of [DRAFT_UID, WORD_UID, OTHER_UID, '1.2.3.4']) {
    await assert.rejects(pacs.streamPacsReport(UHID, uid, sink().res), (e) => e.status === 404);
  }
  for (const uid of ['../etc', '1.2.3/download', 'abc', '', '1..2', '.123', '1'.repeat(65)]) {
    await assert.rejects(pacs.streamPacsReport(UHID, uid, sink().res), (e) => e.status === 400);
  }
  assert.equal(fileCalls.length, before, 'no file was fetched for a refused study');
});
