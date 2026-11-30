import { Readable } from 'node:stream';
import { config } from '../config.js';
import { ReportServiceError } from '../reports/client.js';

// Client for MAPIMS PACS Connect (PACS_Connect_Reports_API_Documentation): scan reports by UHID.
//
// Rules the portal applies on top of the API:
// - Only the PDF is the final report (hospital rule, confirmed again 23 Nov 2026). A study with a PDF is
//   "Report ready". A FINAL study that only has a Word (.doc/.docx) file (about three quarters of X-ray
//   reports) is shown as "Report viewing unavailable": its file is never fetched or converted.
//   Everything else (NEW, READ/draft) is "In progress".
// - Files are fetched with /file?format=pdf (inline), never /download (attachment).
// - It is only ever called from this backend, the UHID always comes
//   from the session, and a study is opened only after its UHID is checked against the session.

const MAX_PAGES = 10; // 500 per page: 5,000 studies is far beyond any one patient's history
// Study IDs are DICOM UIDs (digits and dots) or, for about a third of studies, PACS's own plain number
// (e.g. 364123). Digits and dots only, at most 64 characters, so an ID can never change the request path.
const UID_RE = /^\d+(\.\d+)*$/;

function baseUrl() {
  if (!config.pacs.baseUrl) throw new ReportServiceError('PACS Connect not configured', 501);
  return config.pacs.baseUrl.replace(/\/+$/, '');
}

export function assertStudyUid(uid) {
  const s = String(uid ?? '');
  if (s.length > 64 || !UID_RE.test(s)) throw new ReportServiceError('Invalid study reference', 400);
  return s;
}

async function call(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.pacs.timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json, application/pdf' } });
  } catch (err) {
    throw new ReportServiceError(`PACS Connect unreachable: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(url) {
  const res = await call(url);
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 404) return { notFound: true };
  if (!res.ok || !data || data.success === false) throw new ReportServiceError(`PACS Connect HTTP ${res.status}`);
  return data;
}

const clean = (v) => String(v ?? '').trim();

// A study the patient may open: a PDF report exists. Word files are never treated as final.
export function isFinalPdf(study) {
  return study?.report?.hasFinalPdf === true;
}

// Finalised by the radiologist but without a PDF: done, yet not viewable in the portal.
export function isFinalWithoutPdf(study) {
  const finalised = study?.report?.isFinal === true || clean(study?.status).toUpperCase() === 'FINAL';
  return finalised && !isFinalPdf(study);
}

function toStudy(s) {
  const ready = isFinalPdf(s);
  const wordOnly = isFinalWithoutPdf(s);
  return {
    studyUid: clean(s.studyUid),
    studyDate: clean(s.studyDate) || null,
    studyTime: clean(s.studyTime).slice(0, 5) || null,
    modality: clean(s.modality).toUpperCase() || null,
    // The live API names the study description `study` (the documentation sample omits it).
    description: [s.study, s.studyDescription, s.description].map(clean).find(Boolean) || null,
    institution: clean(s.institution) || null,
    // Only name the radiologist once the report is final.
    reportedBy: ready ? clean(s.finalizedBy) || null : null,
    // A viewable final report, a final report that cannot be viewed here, or still being reported.
    status: ready ? 'Report ready' : wordOnly ? 'Report viewing unavailable' : 'In progress',
    final: ready,
  };
}

// All studies for one UHID (all history), newest first.
export async function listPacsStudies(uhid) {
  const id = clean(uhid);
  if (!/^\d{1,12}$/.test(id)) throw new ReportServiceError('Invalid UHID', 400);
  const studies = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const qs = new URLSearchParams({ uhid: id, limit: '500', page: String(page) });
    const data = await getJson(`${baseUrl()}/api/reports?${qs}`);
    if (data.notFound) break;
    const rows = Array.isArray(data.data) ? data.data : [];
    // Defensive: keep only studies whose UHID is exactly this patient's.
    for (const s of rows) if (clean(s.uhid ?? s.patientId) === id && UID_RE.test(clean(s.studyUid))) studies.push(toStudy(s));
    const totalPages = Number(data.summary?.totalPages) || 1;
    if (page >= totalPages || rows.length === 0) break;
  }
  const seen = new Set();
  return studies
    .filter((s) => !seen.has(s.studyUid) && seen.add(s.studyUid))
    .sort((a, b) => `${b.studyDate} ${b.studyTime}`.localeCompare(`${a.studyDate} ${a.studyTime}`));
}

// One study's metadata (or null). The API may answer with the study itself or wrap it in data.
export async function getPacsStudy(studyUid) {
  const uid = assertStudyUid(studyUid);
  const data = await getJson(`${baseUrl()}/api/reports/${encodeURIComponent(uid)}`);
  if (data.notFound) return null;
  const s = Array.isArray(data.data) ? data.data[0] : data.data && typeof data.data === 'object' ? data.data : data.study || data;
  return s && clean(s.studyUid) === uid ? s : null;
}

// Stream the PDF of one study, after checking it belongs to `uhid` and has a PDF.
// `verified`: the study is already in this patient's PACS list (fetched by UHID, filtered to that UHID)
// with a PDF, so the extra metadata lookup can be skipped. Anything else is checked against PACS here.
export async function streamPacsReport(uhid, studyUid, res, { verified = false } = {}) {
  const uid = assertStudyUid(studyUid);
  if (!verified) {
    const study = await getPacsStudy(uid);
    // Not this patient's study, or no PDF: the same answer either way.
    if (!study || clean(study.uhid ?? study.patientId) !== clean(uhid) || !isFinalPdf(study)) {
      throw new ReportServiceError('Scan report not available', 404);
    }
  }
  const upstream = await call(`${baseUrl()}/api/reports/${encodeURIComponent(uid)}/file?format=pdf`);
  const contentType = upstream.headers.get('content-type') || '';
  if (upstream.status === 404) throw new ReportServiceError('Scan report not available', 404);
  if (!upstream.ok || !contentType.includes('application/pdf') || !upstream.body) {
    throw new ReportServiceError(`PACS Connect returned ${upstream.status} ${contentType}`);
  }
  res.status(200);
  res.setHeader('Content-Type', 'application/pdf');
  // Inline only, no filename (the upstream filename contains the patient's name): view, not download.
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const len = upstream.headers.get('content-length');
  if (len) res.setHeader('Content-Length', len);
  await new Promise((resolve, reject) => {
    Readable.fromWeb(upstream.body).on('error', reject).pipe(res).on('finish', resolve).on('error', reject);
  });
}
