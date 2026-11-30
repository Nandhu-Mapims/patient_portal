import { Router } from 'express';
import { requireAuth } from '../auth/session.js';
import { audit, viewerOnly } from '../middleware/requestContext.js';
import { records, sourceFor, usesCopy, storeDischargeSummary } from '../records/index.js';
import { streamStayReport, REPORT_TYPES, ReportServiceError } from '../reports/client.js';
import { listPacsStudies, streamPacsReport } from '../pacs/client.js';
import { memo } from '../his/cache.js';
import { isAfter } from '../lastSeen.js';
import { stayAvailability } from '../reports/warm.js';
import { recordsStatus } from '../records/status.js';
import { summaryIsFinal } from '../his/queries/discharge.js';
import { getInsights, updateConsent, runAnalysis } from '../insights/index.js';
import { AiError } from '../ai/index.js';
import { buildTimeline } from '../timeline.js';

export const patientRouter = Router();
patientRouter.use(requireAuth);

// Wrap a query function: patId always comes from the session.
const handler = (fn) => async (req, res, next) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    next(err);
  }
};

patientRouter.get('/profile', audit('view.profile'), handler(async (req) => {
  const id = req.patient.patId;
  // The lab lookup is extra: if it fails, the profile still loads without it.
  const [profile, lab] = await Promise.all([records.profile(id), records.bloodGroup(id).catch(() => null)]);
  if (!profile) return null;
  return { ...profile, bloodGroupLab: lab };
}));

// The patient's own photo (registration / ABHA). 204 when there is none, so the page shows initials.
patientRouter.get('/photo', async (req, res, next) => {
  try {
    const id = req.patient.patId;
    const photo = await memo(`photo:${id}`, 30 * 60 * 1000, () => records.photo(id));
    if (!photo) return res.status(204).end();
    res.setHeader('Content-Type', photo.type);
    res.setHeader('Content-Length', photo.bytes.length);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.end(photo.bytes);
  } catch (err) {
    next(err);
  }
});

patientRouter.get('/visits', audit('view.visits'), handler((req) => records.visits(req.patient.patId)));
patientRouter.get('/lab', audit('view.lab'), handler((req) => records.labTests(req.patient.patId)));

// One component's released numeric values over time, e.g. /lab/trend/302 for haemoglobin.
patientRouter.get('/lab/trend/:paramId', audit('view.labTrend'), async (req, res, next) => {
  const paramId = Number(req.params.paramId);
  if (!Number.isSafeInteger(paramId) || paramId <= 0) {
    return res.status(400).json({ code: 'BAD_REQUEST', message: 'Invalid test reference.' });
  }
  try {
    const id = req.patient.patId;
    const trend = await memo(`trend:${id}:${paramId}`, 2 * 60 * 1000, () => records.labTrend(id, paramId));
    if (!trend) return res.status(404).json({ code: 'NOT_FOUND', message: 'No results to show for this test.' });
    res.json(trend);
  } catch (err) {
    next(err);
  }
});

patientRouter.get('/lab/:itemId', audit('view.labResult'), async (req, res, next) => {
  const itemId = Number(req.params.itemId);
  if (!Number.isSafeInteger(itemId) || itemId <= 0) {
    return res.status(400).json({ code: 'BAD_REQUEST', message: 'Invalid test reference.' });
  }
  try {
    const result = await records.labResult(req.patient.patId, itemId);
    // Unknown and "not your test" look the same.
    if (!result) return res.status(404).json({ code: 'NOT_FOUND', message: 'Test not found.' });
    res.json(result);
  } catch (err) {
    next(err);
  }
});
patientRouter.get('/radiology', audit('view.radiology'), handler((req) => records.scanOrders(req.patient.patId)));
patientRouter.get('/prescriptions', audit('view.prescriptions'), handler((req) => records.prescriptions(req.patient.patId)));
const surgeryList = (id) => memo(`ot:${id}`, 2 * 60 * 1000, () => records.surgeries(id));
patientRouter.get('/surgeries', audit('view.surgeries'), handler((req) => surgeryList(req.patient.patId)));
// The admission the patient is in right now, or null.
patientRouter.get('/admission', audit('view.admission'), handler((req) => records.admission(req.patient.patId)));
// Long stays can have hundreds of issues (~0.5-0.8 s), so keep briefly like the lab list.
patientRouter.get('/pharmacy-bills', audit('view.pharmacyBills'), handler((req) => memo(`phb:${req.patient.patId}`, 2 * 60 * 1000, () => records.pharmacyBills(req.patient.patId))));
patientRouter.get('/physio', audit('view.physio'), handler((req) => records.physio(req.patient.patId)));
patientRouter.get('/free-medicines', audit('view.freeMedicines'), handler((req) => records.freeMedicines(req.patient.patId)));
patientRouter.get('/discharge-summaries', audit('view.discharge'), handler((req) => records.dischargeSummaries(req.patient.patId)));
patientRouter.get('/bills', audit('view.bills'), handler((req) => records.bills(req.patient.patId)));
patientRouter.get('/receipts', audit('view.receipts'), handler((req) => records.receipts(req.patient.patId)));
// Insurance and government schemes used at the hospital, and what they covered.
patientRouter.get('/insurance', audit('view.insurance'), handler((req) => records.insurance(req.patient.patId)));

// Health timeline: the lists above merged, newest first (see timeline.js). Reuses the same caches.
patientRouter.get('/timeline', audit('view.timeline'), handler((req) => {
  const id = req.patient.patId;
  return buildTimeline({
    visits: () => records.visits(id),
    lab: () => records.labTests(id),
    // PACS not configured: no scans, but not an outage either
    scans: () => scanStudies(req).catch((e) => {
      if (e instanceof ReportServiceError && e.status === 501) return [];
      throw e;
    }),
    medicines: () => records.prescriptions(id),
    surgeries: () => surgeryList(id),
    physio: () => records.physio(id),
  });
}));
// AI Health Insights: checkup suggestion from the rules, the de-identified summary for the AI, consent,
// and the saved AI explanation.
patientRouter.get('/insights', audit('view.insights'), handler((req) => getInsights(req.patient)));

// Plain messages for the AI failures the page can show; the details stay in the server log.
const AI_STATUS = {
  CONSENT_REQUIRED: [403, 'Please agree to the AI analysis first.'],
  PRIVACY_BLOCKED: [422, 'The AI analysis is not available for your records at the moment.'],
  AI_LIMIT: [429, 'A new analysis can be made once a day. Please try again tomorrow.'],
  AI_NOT_CONFIGURED: [503, 'The AI analysis is not available yet.'],
};
function aiFailure(err, res, next) {
  if (!(err instanceof AiError)) return next(err);
  console.warn(`[insights] ${err.code}: ${err.message}`);
  const [status, message] = AI_STATUS[err.code] || [503, 'The AI service is not responding right now. Please try again later.'];
  return res.status(status).json({ code: err.code, message });
}

patientRouter.post('/insights/consent', audit('insights.consent'), async (req, res, next) => {
  if (typeof req.body?.agree !== 'boolean') return res.status(400).json({ code: 'BAD_REQUEST', message: 'agree must be true or false.' });
  try {
    res.json(await updateConsent(req.patient, req.body.agree));
  } catch (err) {
    aiFailure(err, res, next);
  }
});

patientRouter.post('/insights/analysis', audit('insights.analysis'), async (req, res, next) => {
  try {
    const result = await runAnalysis(req.patient);
    if (!result) return res.status(404).json({ code: 'NOT_FOUND', message: 'Patient not found.' });
    res.json(result);
  } catch (err) {
    aiFailure(err, res, next);
  }
});

patientRouter.get('/bills/:type/:billId', audit('view.billLines'), async (req, res, next) => {
  const type = String(req.params.type).toUpperCase();
  const billId = Number(req.params.billId);
  if (!['OP', 'IP'].includes(type) || !Number.isSafeInteger(billId) || billId <= 0) {
    return res.status(400).json({ code: 'BAD_REQUEST', message: 'Invalid bill reference.' });
  }
  try {
    const lines = await records.billLines(req.patient.patId, type, billId);
    // An empty result is indistinguishable from "not your bill": answer 404 either way.
    if (lines.length === 0) return res.status(404).json({ code: 'NOT_FOUND', message: 'Bill not found.' });
    res.json(lines);
  } catch (err) {
    next(err);
  }
});

// "Reports awaiting completion" on Home: orders from the last 30 days (IST) whose report is not final yet.
// Older unfinished orders (e.g. a sample never given) are left out: they are not awaited any more.
const AWAITING_DAYS = 30;
function awaitingCutoff() {
  return new Date(Date.now() + 5.5 * 3600 * 1000 - AWAITING_DAYS * 86400 * 1000).toISOString().slice(0, 10);
}

// Dashboard: run the lists in parallel; a failing source is reported, not hidden.
// Lab numbers come from /lab-summary instead: a long lab history can take several seconds,
// and the rest of the home page should not wait for it.
patientRouter.get('/dashboard', audit('view.dashboard'), handler(async (req) => {
  const id = req.patient.patId;
  const [visits, scans, bills] = await Promise.allSettled([
    records.visits(id), scanStudies(req), records.bills(id),
  ]);
  const ok = (r) => (r.status === 'fulfilled' ? r.value : null);
  const v = ok(visits);
  const s = ok(scans);
  const b = ok(bills);
  // Scans count only finalised PACS reports. PACS not configured yet: no count, but not an outage either.
  const pacsOff = scans.status === 'rejected' && scans.reason instanceof ReportServiceError && scans.reason.status === 501;
  return {
    lastVisit: v ? v[0] || null : undefined,
    visitCount: v ? v.length : undefined,
    radiologyReady: s ? s.filter((x) => x.final).length : null,
    recentReports: (s || []).filter((x) => x.final).slice(0, 4)
      .map((x) => ({ kind: 'radiology', name: x.description || x.modality || 'Scan', date: x.studyDate })),
    // Scans still being reported. Word-only final reports are done ("Report viewing unavailable"), not awaited.
    scansAwaiting: (s || [])
      .filter((x) => x.status === 'In progress' && String(x.studyDate || '') >= awaitingCutoff())
      .map((x) => ({
        kind: 'radiology', name: x.description || x.modality || 'Scan',
        date: x.studyTime ? `${x.studyDate}T${x.studyTime}` : x.studyDate, status: x.status,
      })),
    lastBill: b ? b[0] || null : undefined,
    unavailable: [
      visits.status === 'rejected' && 'visits',
      scans.status === 'rejected' && !pacsOff && 'radiology',
      bills.status === 'rejected' && 'bills',
    ].filter(Boolean),
  };
}));

// Lab counts and latest finished tests for the home page. Shares the cached lab list with /lab.
patientRouter.get('/lab-summary', audit('view.labSummary'), handler(async (req) => {
  const l = await records.labTests(req.patient.patId);
  return {
    labReady: l.filter((x) => x.final).length,
    labPending: l.filter((x) => !x.final && x.status !== 'Cancelled').length,
    // Status is the server's release rule (labStatus), the same one the Reports page shows.
    awaiting: l
      .filter((x) => !x.final && x.status !== 'Cancelled' && String(x.orderDate || '') >= awaitingCutoff())
      .map((x) => ({ kind: 'lab', name: x.testName, date: x.orderDate, status: x.status })),
    recentReports: l.filter((x) => x.final).slice(0, 4)
      .map((x) => ({ kind: 'lab', name: x.testName, date: x.approvedDate || x.orderDate })),
  };
}));

// --- Finalized documents for an IP stay (lab investigation chart, discharge summary) ---

async function ownedStayOr404(req, res) {
  const ipId = Number(req.params.ipId);
  if (!Number.isSafeInteger(ipId) || ipId <= 0) {
    res.status(400).json({ code: 'BAD_REQUEST', message: 'Invalid admission reference.' });
    return null;
  }
  const stay = await records.ownedStay(req.patient.patId, ipId);
  if (!stay) res.status(404).json({ code: 'NOT_FOUND', message: 'Admission not found.' });
  return stay;
}

// Diet, blood transfusions, insurance/scheme and surgeries of one stay (ownership checked first).
patientRouter.get('/stays/:ipId/details', audit('view.stayDetails'), async (req, res, next) => {
  try {
    const stay = await ownedStayOr404(req, res);
    if (!stay) return;
    const id = req.patient.patId;
    const [details, surgeries] = await Promise.all([records.stayDetails(id, stay.ipId), surgeryList(id)]);
    res.json({ ipId: stay.ipId, ipNo: stay.ipNo, ...details, surgeries: surgeries.filter((x) => x.ipId === stay.ipId) });
  } catch (err) {
    next(err);
  }
});

// Which documents a stay has. From the report service (PDFs built from HIS), or, when the discharge module
// reads the portal's copy, from the copy: the discharge summary and a lab chart of the stay's results.
patientRouter.get('/stays/:ipId/reports', audit('view.stayReports'), async (req, res, next) => {
  try {
    const stay = await ownedStayOr404(req, res);
    if (!stay) return;
    const id = req.patient.patId;
    if ((await sourceFor('discharge', id)) === 'store') {
      const [summary, tests] = await Promise.all([storeDischargeSummary(id, stay.ipId), records.labTests(id)]);
      return res.json({
        ipId: stay.ipId, ipNo: stay.ipNo, source: 'copy',
        summary: summaryIsFinal(stay) && Boolean(summary?.html),
        lab: tests.some((t) => t.ipId === stay.ipId && t.final),
      });
    }
    const available = await stayAvailability(stay.ipNo);
    res.json({ ipId: stay.ipId, ipNo: stay.ipNo, source: 'service', ...available, summary: summaryIsFinal(stay) && available.summary });
  } catch (err) {
    next(err);
  }
});

// The discharge summary of a stay, from the copy: cleaned HTML (store/sanitize.js) for the portal's
// sandboxed viewer. Viewer-only like the PDFs.
patientRouter.get('/stays/:ipId/summary', audit('view.report'), viewerOnly, async (req, res, next) => {
  try {
    const stay = await ownedStayOr404(req, res);
    if (!stay) return;
    const doc = summaryIsFinal(stay) ? await storeDischargeSummary(req.patient.patId, stay.ipId) : null;
    if (!doc?.html) return res.status(404).json({ code: 'NOT_FOUND', message: 'The discharge summary is available after discharge.' });
    const { doctor, department, admittedOn, dischargedOn, signedOn } = doc.summary;
    res.json({ ipNo: stay.ipNo, doctor, department, admittedOn, dischargedOn, signedOn, html: doc.html });
  } catch (err) {
    next(err);
  }
});

// The lab investigation chart of a stay: its final tests with their results (the copy or HIS, as the lab
// module is set). Replaces the report service's PDF chart when documents come from the copy.
patientRouter.get('/stays/:ipId/lab-chart', audit('view.report'), viewerOnly, async (req, res, next) => {
  try {
    const stay = await ownedStayOr404(req, res);
    if (!stay) return;
    const id = req.patient.patId;
    const tests = (await records.labTests(id)).filter((t) => t.ipId === stay.ipId && t.final);
    const results = [];
    for (const t of tests) {
      const r = await records.labResult(id, t.itemId);
      if (r) results.push(r);
    }
    res.json({ ipNo: stay.ipNo, admittedOn: stay.admittedOn, dischargedOn: stay.dischargedOn, tests: results });
  } catch (err) {
    next(err);
  }
});

patientRouter.get('/stays/:ipId/reports/:type', audit('view.report'), viewerOnly, async (req, res, next) => {
  try {
    if (!REPORT_TYPES.includes(req.params.type)) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'Invalid report type.' });
    }
    const stay = await ownedStayOr404(req, res);
    if (!stay) return;
    if (req.params.type === 'summary' && !summaryIsFinal(stay)) {
      return res.status(404).json({ code: 'NOT_FOUND', message: 'The discharge summary is available after discharge.' });
    }
    await streamStayReport(stay.ipNo, req.params.type, res);
  } catch (err) {
    next(err);
  }
});

// Where the patient's records come from (HIS, or the portal's copy) and how current the copy is.
patientRouter.get('/records-status', handler((req) => recordsStatus(req.patient.patId, { usesCopy: usesCopy() })));

// --- Scan reports from PACS Connect (CT, MRI, ultrasound, X-ray ...) ---
// Always by the session's UHID. Kept for 2 minutes: the list is the same for every visit to the tab.
function scanStudies(req) {
  return memo(`pacs:${req.patient.uhid}`, 2 * 60 * 1000, () => listPacsStudies(req.patient.uhid));
}

patientRouter.get('/scans/reports', audit('view.scanReports'), handler(scanStudies));

patientRouter.get('/scans/reports/:studyUid', audit('view.scanReport'), viewerOnly, async (req, res, next) => {
  try {
    // Reuse the patient's cached PACS list when it already shows this study with a PDF (saves a PACS call).
    const list = await scanStudies(req).catch(() => null);
    const known = list?.find((s) => s.studyUid === String(req.params.studyUid));
    await streamPacsReport(req.patient.uhid, req.params.studyUid, res, { verified: known?.final === true });
  } catch (err) {
    next(err);
  }
});

// What has arrived since the previous sign-in: finished lab results, scan reports (PDF), visits, bills.
// Each count is null when its source is unavailable; the whole answer is empty on a first sign-in.
patientRouter.get('/whats-new', audit('view.whatsNew'), handler(async (req) => {
  const since = req.patient.since;
  if (!since) return { since: null };
  const id = req.patient.patId;
  const [lab, scans, visits, bills] = await Promise.allSettled([
    records.labTests(id), scanStudies(req), records.visits(id), records.bills(id),
  ]);
  const count = (r, fn) => (r.status === 'fulfilled' ? r.value.filter(fn).length : null);
  return {
    since,
    lab: count(lab, (t) => t.final && isAfter(t.approvedDate || t.orderDate, since)),
    scans: count(scans, (s) => s.final && isAfter(`${s.studyDate}T${s.studyTime || '00:00'}`, since)),
    visits: count(visits, (v) => isAfter(v.date, since)),
    bills: count(bills, (b) => isAfter(b.date, since)),
  };
}));

