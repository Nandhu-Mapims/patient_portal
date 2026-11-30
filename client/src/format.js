// HIS timestamps are hospital local time (IST) without a zone, e.g.
// "2026-10-20T13:33:20.173". Parse the parts directly so the display never
// shifts with the viewer's device timezone.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parts(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(value ?? ''));
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  if (y === '1900') return null; // HIS placeholder for "no date"
  return { y: +y, mo: +mo, d: +d, h: h == null ? null : +h, mi: mi == null ? null : +mi };
}

export function fmtDate(value) {
  const p = parts(value);
  if (!p) return '—';
  return `${p.d} ${MONTHS[p.mo - 1]} ${p.y}`;
}

export function fmtDateTime(value) {
  const p = parts(value);
  if (!p) return '—';
  if (p.h == null || (p.h === 0 && p.mi === 0)) return fmtDate(value);
  const h12 = p.h % 12 || 12;
  const ampm = p.h < 12 ? 'AM' : 'PM';
  return `${fmtDate(value)}, ${h12}:${String(p.mi).padStart(2, '0')} ${ampm}`;
}

// Age from DOB, computed against today's date in IST.
export function ageFromDob(dob) {
  const p = parts(dob);
  if (!p) return null;
  const now = new Date(Date.now() + 5.5 * 3600 * 1000); // shift to IST, read UTC fields
  let age = now.getUTCFullYear() - p.y;
  const beforeBirthday = now.getUTCMonth() + 1 < p.mo || (now.getUTCMonth() + 1 === p.mo && now.getUTCDate() < p.d);
  if (beforeBirthday) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
export function fmtMoney(value) {
  if (value == null || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? inr.format(n) : '—';
}

export function sexLabel(s) {
  return { M: 'Male', F: 'Female', T: 'Transgender' }[String(s || '').toUpperCase()] || s || '—';
}

// Relation codes used at registration (Mast_Patient.cRelation), as "<relation>'s name" labels.
const RELATIONS = {
  FATH: "Father's name", H: "Husband's name", GU: "Guardian's name", MO: "Mother's name",
  DA: "Daughter's name", SON: "Son's name", WIFE: "Wife's name", BO: "Brother's name", SI: "Sister's name",
  SOL: "Son-in-law's name", DOL: "Daughter-in-law's name", BOL: "Brother-in-law's name", SIL: "Sister-in-law's name",
};
export function relationLabel(code) {
  const c = String(code ?? '').trim().toUpperCase();
  if (!c || c === 'SELF') return null;
  return RELATIONS[c] || "Relative's name";
}

export function maritalLabel(code) {
  return { M: 'Married', S: 'Single', D: 'Divorced', W: 'Widowed' }[String(code ?? '').trim().toUpperCase()] || '';
}

// When only the age is given at registration, the HIS stores a date of birth on the registration day and
// month (a third of recent registrations). Such a date is an estimate, not the real birthday.
export function dobIsEstimate(dob, registeredOn) {
  const a = parts(dob);
  const b = parts(registeredOn);
  return Boolean(a && b && a.mo === b.mo && a.d === b.d && a.y < b.y);
}

// Short form of a lab blood group ("O Rh (D) POSITIVE" -> "O+"). Weak D and unusual results have no
// short form: only the lab's full wording is shown for them.
export function bloodGroupShort(text) {
  const m = /^(A1B|A2B|AB|A1|A2|A|B|O)\s+RH\s*\(D\)\s*(POSITIVE|NEGATIVE)$/i.exec(String(text ?? '').trim());
  return m ? `${m[1].toUpperCase()}${m[2].toUpperCase() === 'POSITIVE' ? '+' : '−'}` : null;
}

export function clean(value) {
  const s = String(value ?? '').trim();
  return s && s !== '0' ? s : '';
}

// Medicine dose pattern like "1 - 0 - 1 - 0" (morning, afternoon, evening, night).
export function dosePattern(m) {
  const vals = [m.morning, m.afternoon, m.evening, m.night].map((v) => Number(v) || 0);
  if (vals.every((v) => v === 0)) return '';
  return vals.map((v) => (Number.isInteger(v) ? v : v.toFixed(1))).join(' - ');
}

// HIS names are usually upper case ("RAMESH KUMAR S"). Show them in title case;
// keep single letters (initials) upper case.
export function displayName(name) {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/(^|[\s.'-])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
}

export function initials(name) {
  const words = String(name ?? '').trim().split(/[\s.]+/).filter((w) => w.length > 1);
  const letters = (words.length ? words : [String(name ?? '')]).slice(0, 2).map((w) => w[0]);
  return letters.join('').toUpperCase() || '?';
}

// Greeting by the time of day in IST.
export function greeting() {
  const h = new Date(Date.now() + 5.5 * 3600 * 1000).getUTCHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export function todayLong(lang = 'en') {
  return new Intl.DateTimeFormat(lang === 'ta' ? 'ta-IN' : 'en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata',
  }).format(new Date());
}

// "14:05:00", "14:05" or an ISO date-time -> "2:05 PM" (as stored, no timezone conversion).
export function fmtTime(value) {
  const m = /(?:^|T|\s)(\d{2}):(\d{2})/.exec(String(value ?? ''));
  if (!m) return '';
  const h = Number(m[1]);
  if (h === 0 && m[2] === '00' && /T|\s/.test(String(value))) return ''; // date with no time recorded
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

// Free text typed in capitals ("PTS IP JOINT", "Difficulty in FINGER movements") made readable:
// shouted words are lower-cased and the first letter capitalised, while medical abbreviations and
// spine levels (L5-S1) keep their capitals. Mixed-case words are left as typed.
const KEEP_CAPS = new Set([
  'IP', 'PIP', 'DIP', 'MCP', 'PTS', 'PA', 'OA', 'RA', 'ACL', 'PCL', 'MCL', 'LCL', 'LSCS', 'RTA', 'SLR', 'TKR', 'THR',
  'ROM', 'LBA', 'LBP', 'IVDP', 'PIVD', 'TMJ', 'IT', 'ORIF', 'CVA', 'GBS', 'QL', 'B/L', 'BL', 'IFT', 'US', 'UST',
  'TENS', 'IPT', 'ICT', 'SWD', 'MWD', 'CPM', 'ES', 'IRR', 'MFR', 'ADL', 'ADLS', 'MMT', 'VAS', 'WAX', 'EX',
]);
export function readable(value) {
  const s = String(value ?? '').replace(/\s+/g, ' ').replace(/\s+([,.;:])/g, '$1').trim();
  if (!s) return '';
  const out = s.replace(/[A-Za-z][A-Za-z/'’]*[A-Za-z]|[A-Za-z]/g, (w) => {
    if (KEEP_CAPS.has(w.toUpperCase()) && w === w.toUpperCase()) return w;
    return w === w.toUpperCase() && w.length > 1 ? w.toLowerCase() : w;
  });
  return out.replace(/\b([CTLS])(\d)/gi, (m, a, b) => a.toUpperCase() + b).replace(/^[a-z]/, (c) => c.toUpperCase());
}
