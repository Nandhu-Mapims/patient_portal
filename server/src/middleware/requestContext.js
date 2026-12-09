import { randomUUID } from 'node:crypto';
import { recordAudit } from '../audit.js';
import { HisUnavailableError } from '../his/client.js';
import { ReportServiceError } from '../reports/client.js';

export function requestId(req, res, next) {
  req.id = randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
}

// Report PDFs are only for the portal's own viewer, which draws pages without download or print buttons.
// Opening a report URL directly in a tab, frame or <embed> would show the browser's PDF viewer (which has
// both), so such requests are refused: they carry Sec-Fetch-Dest document/iframe/embed/object, and they
// cannot add the X-Portal-Viewer header that the portal's fetch() sends.
export function viewerOnly(req, res, next) {
  const dest = req.get('sec-fetch-dest');
  if (req.get('x-portal-viewer') !== '1' || (dest && dest !== 'empty')) {
    return res.status(403).json({ code: 'VIEWER_ONLY', message: 'Reports can only be viewed inside the patient portal.' });
  }
  next();
}

// Patient data must never be cached by browsers or proxies.
export function noStore(req, res, next) {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Pragma', 'no-cache');
  next();
}

// Audit every authenticated API call once the response is finished.
export function audit(action) {
  return (req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      recordAudit({
        at: new Date(),
        patId: req.patient?.patId ?? req.auditPatient?.patId,
        uhid: req.patient?.uhid ?? req.auditPatient?.uhid,
        staff: req.staff?.username ?? req.patient?.adminView ?? undefined,
        action,
        path: req.originalUrl,
        status: res.statusCode,
        ms: Date.now() - started,
        ip: req.ip,
        userAgent: req.get('user-agent')?.slice(0, 200),
        requestId: req.id,
      });
    });
    next();
  };
}

export function notFound(req, res) {
  res.status(404).json({ code: 'NOT_FOUND', message: 'Not found.' });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    // Failure mid-stream (e.g. PDF): nothing more can be sent safely.
    console.error(`[error] ${req.id} after headers sent:`, err.message);
    return res.destroy();
  }
  if (err instanceof ReportServiceError) {
    console.error(`[reports] ${req.id} ${err.message}`);
    const messages = {
      400: 'Invalid report request.',
      404: 'This report is not available yet.',
      501: 'Report viewing will be available soon.',
    };
    const status = [400, 404, 501].includes(err.status) ? err.status : 503;
    return res.status(status).json({
      code: status === 503 ? 'REPORTS_UNAVAILABLE' : status === 501 ? 'REPORTS_NOT_CONFIGURED' : 'REPORT_NOT_FOUND',
      message: messages[status] || 'Reports are temporarily unavailable. Please try again shortly.',
      requestId: req.id,
    });
  }
  if (err instanceof HisUnavailableError) {
    console.error(`[his] ${req.id} ${err.message}`);
    return res.status(503).json({
      code: 'HIS_UNAVAILABLE',
      message: 'Hospital records are temporarily unavailable. Please try again shortly.',
      requestId: req.id,
    });
  }
  console.error(`[error] ${req.id}`, err);
  res.status(500).json({ code: 'INTERNAL', message: 'Something went wrong.', requestId: req.id });
}
