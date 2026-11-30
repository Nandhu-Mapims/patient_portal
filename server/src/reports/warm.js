import { records } from '../records/index.js';
import { memo } from '../his/cache.js';
import { getStayReportAvailability } from './client.js';

// The report service builds a stay's PDFs on the first request for it, which takes 20-30 seconds;
// later requests answer in well under a second. So:
// - availability answers are kept for 10 minutes (stayAvailability), and
// - at sign-in the patient's recent discharged stays are requested in the background (warmStayReports),
//   so the documents are usually ready by the time the patient opens "Hospital stays".
const AVAILABILITY_MS = 10 * 60 * 1000;
const WARM_STAYS = 6;

export function stayAvailability(ipNo) {
  return memo(`stay:${ipNo}`, AVAILABILITY_MS, () => getStayReportAvailability(ipNo));
}

export function warmStayReports(patId) {
  (async () => {
    const visits = await records.visits(patId);
    const stays = visits.filter((v) => v.type === 'IP' && v.dischargeDate && /^IP\d{1,15}$/i.test(String(v.visitNo))).slice(0, WARM_STAYS);
    // One at a time: do not load the report service with many first-time builds at once.
    for (const s of stays) await stayAvailability(String(s.visitNo)).catch(() => {});
  })().catch(() => {}); // background only: a failure here never affects the sign-in
}
