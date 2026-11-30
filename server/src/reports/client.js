import { Readable } from 'node:stream';
import { config } from '../config.js';

// Client for the hospital's finalized-report service
// (Patient_Reports_API_Specification: GET /api/reports?ipnumber=...).
// It must only ever be called
// from this backend after the portal has checked that the IP stay belongs
// to the signed-in patient. The browser never sees its URL.

export class ReportServiceError extends Error {
  constructor(message, status = 503) {
    super(message);
    this.name = 'ReportServiceError';
    this.status = status;
  }
}

export const REPORT_TYPES = ['lab', 'summary'];

function baseUrl() {
  if (!config.reports.baseUrl) throw new ReportServiceError('Report service not configured', 501);
  return config.reports.baseUrl.replace(/\/+$/, '');
}

function assertIpNo(ipNo) {
  if (!/^IP\d{1,15}$/i.test(String(ipNo))) throw new ReportServiceError('Invalid IP number', 400);
}

async function call(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.reports.timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } catch (err) {
    throw new ReportServiceError(`Report service unreachable: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }
}

// Which documents exist for one IP stay.
export async function getStayReportAvailability(ipNo) {
  assertIpNo(ipNo);
  const qs = new URLSearchParams({ ipnumber: ipNo, lab: 'true', summary: 'true' });
  const res = await call(`${baseUrl()}/api/reports?${qs}`);
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok || !data?.ok) {
    // Treat "not found" style answers as "no documents" rather than an outage.
    if (res.status === 404 || data?.ok === false) return { lab: false, summary: false };
    throw new ReportServiceError(`Report service HTTP ${res.status}`);
  }
  return {
    lab: Boolean(data.reports?.lab?.available),
    summary: Boolean(data.reports?.summary?.available),
  };
}

// Fetch one PDF for one IP stay and pipe it to the Express response.
export async function streamStayReport(ipNo, type, res) {
  assertIpNo(ipNo);
  if (!REPORT_TYPES.includes(type)) throw new ReportServiceError('Invalid report type', 400);
  const qs = new URLSearchParams({
    ipnumber: ipNo,
    lab: String(type === 'lab'),
    summary: String(type === 'summary'),
    download: 'true',
  });
  const upstream = await call(`${baseUrl()}/api/reports?${qs}`);
  const contentType = upstream.headers.get('content-type') || '';
  if (upstream.status === 404) throw new ReportServiceError('Report not available', 404);
  if (!upstream.ok || !contentType.includes('application/pdf') || !upstream.body) {
    throw new ReportServiceError(`Report service returned ${upstream.status} ${contentType}`);
  }
  res.status(200);
  res.setHeader('Content-Type', 'application/pdf');
  // Inline only, no filename: the portal shows reports, it does not offer downloads.
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const len = upstream.headers.get('content-length');
  if (len) res.setHeader('Content-Length', len);
  await new Promise((resolve, reject) => {
    Readable.fromWeb(upstream.body).on('error', reject).pipe(res).on('finish', resolve).on('error', reject);
  });
}
