import { ACTIVITY_KEYS, IN_HOSPITAL_DAYS, hisSource, storeSource } from './activitySources.js';
import { dayRange, istDay } from './dashboards.js';

// `npm run admin -- check-numbers [--days 7]`: the hospital counts from the portal's copy next to the same counts
// taken live from HIS, per day (src/admin/activitySources.js holds both). Counts only, never patient details;
// one HIS query at a time. Today can differ by what HIS changed since the copy's last 10-minute sync.

const LABELS = {
  opVisits: 'OP visits', opNew: '  of them new', emergency: '  emergency', admissions: 'Admissions', discharges: 'Discharges',
  registrations: 'Registrations', labTests: 'Lab tests', scans: 'Scans',
};

export async function checkNumbers(days = 7, log = console.log) {
  const { list, first, end } = dayRange(days);
  const today = istDay(Date.now());
  const from = `${first}T00:00:00`;
  const to = `${end}T00:00:00`;
  const since = `${istDay(Date.now() - IN_HOSPITAL_DAYS * 86400000)}T00:00:00`;
  log(`[admin] counting ${days} days (${first} to ${list.at(-1)}) in the portal's copy and in HIS…`);
  const copy = await storeSource.counts(from, to, 'day');
  const copyOpen = await storeSource.openStays(since);
  const his = await hisSource.counts(from, to, 'day');
  const hisOpen = await hisSource.openStays(since);

  let mismatches = 0;
  const pad = (s, n) => String(s).padStart(n);
  log(`\n${'Day'.padEnd(12)}${'What'.padEnd(16)}${pad('Portal', 9)}${pad('HIS', 9)}`);
  for (const d of list) {
    for (const k of ACTIVITY_KEYS) {
      const a = copy[k].get(d) ?? 0;
      const b = his[k].get(d) ?? 0;
      if (a !== b && d !== today) mismatches += 1;
      const verdict = a === b ? 'ok' : d === today ? `differs by ${a - b} (today: changes since the last sync)` : `DIFFERS by ${a - b}`;
      log(`${d.padEnd(12)}${LABELS[k].padEnd(16)}${pad(a, 9)}${pad(b, 9)}  ${verdict}`);
    }
  }
  const open = (label, a, b, why) => log(`${'Now'.padEnd(12)}${label.padEnd(16)}${pad(a, 9)}${pad(b, 9)}  ${a === b ? 'ok' : `differs by ${a - b}`} ${why}`);
  log('');
  open('In hospital', copyOpen.inHospital, hisOpen.inHospital, '(admitted in the last 60 days, not yet discharged)');
  open('Old open stays', copyOpen.oldOpenStays, hisOpen.oldOpenStays, `(admitted over ${IN_HOSPITAL_DAYS} days ago, never discharged in HIS)`);
  log(mismatches ? `\n[admin] ${mismatches} counts differ before today.` : '\n[admin] every count before today matches HIS.');
  return mismatches;
}
