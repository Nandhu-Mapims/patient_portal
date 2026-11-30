// AI Health Insights: the patient's records reduced to the facts the analysis needs ("facts", kept on
// the server, with full dates), and the de-identified copy the AI is allowed to see ("AI view": age,
// sex, results and month/year only - never the name, UHID, phone, visit numbers, doctors or free text).
// Every item has a short id (L1 = a lab test, M1 = a medicine ...) so that what the AI says can be
// checked against, and shown with, our own values.
//
// Pure functions: the HIS reads are in queries.js, the orchestration in index.js.

export const LAB_MONTHS = 24; // lab results, vitals, medicines, departments, scans
export const STAY_YEARS = 5;
const MAX_LAB_TESTS = 60;
const RESULTS_PER_TEST = 4;
const MAX_VITALS = 8;
const MAX_MEDICINES = 40;
const MAX_SCANS = 20;
const MAX_STAYS = 10;

// --- dates (HIS dates are IST wall-clock strings, 'YYYY-MM-DDTHH:mm:ss') ------------------------
export const dayOf = (v) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
export const monthOf = (v) => (v ? dayOf(v).slice(0, 7) : null);
const toUtc = (d) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
export const daysBetween = (a, b) => Math.round((toUtc(dayOf(b)) - toUtc(dayOf(a))) / 86400000);
export function addMonths(day, n) {
  const d = new Date(toUtc(dayOf(day)));
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

// Lab units as the HIS writes them ("10*3/µl", "10^6/ul") read badly; shown as "×10³/µL".
const SUPERSCRIPT = { 3: '³', 6: '⁶', 9: '⁹' };
export function tidyUnit(u) {
  return String(u || '').trim()
    .replace(/^10\s*[*^]\s*([369])\s*\/\s*[µμu]l$/i, (_, p) => `×10${SUPERSCRIPT[p]}/µL`)
    .replace(/\/\s*[µμu]l$/i, '/µL');
}
export const todayIst = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

export function ageOn(dob, day) {
  const b = dayOf(dob);
  if (!b || b < '1900') return null;
  let age = Number(day.slice(0, 4)) - Number(b.slice(0, 4));
  if (day.slice(5) < b.slice(5)) age -= 1;
  return age >= 0 && age < 120 ? age : null;
}

const SEX = { M: 'Male', F: 'Female' };
const tidy = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const title = (v) => tidy(v).toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
const num = (v, lo, hi) => {
  const n = Number(String(v ?? '').trim());
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

// Billed packages: health checkups (incl. corporate and pre-employment ones) and antenatal packages.
const CHECKUP_RE = /HEALTH\W*CHECK|\bMHC\b|WELL\W*WOM[AE]N|HEALTHY\W*HEART|ELITE\W*PACKAGE|EMPLOYMENT|MEDICAL\W*EXAMINATION/i;
const ANTENATAL_RE = /ANTENATAL/i;

// raw = { today, profile, admission, labs, vitals, medicines, visits, surgeries, diagnoses: {ip, op},
//         scans, packages }   (each list may be empty)
// Pure: a stay without a discharge that began in the last OPEN_STAY_DAYS, or null (older ones were never closed).
const OPEN_STAY_DAYS = 90;
export function openStay(visits, today) {
  return (visits || []).find((v) => v.type === 'IP' && !v.dischargeDate && dayOf(v.date) <= today
    && daysBetween(v.date, today) <= OPEN_STAY_DAYS) || null;
}

export function buildFacts(raw) {
  const today = raw.today || todayIst();
  const since = addMonths(today, -LAB_MONTHS);
  const staySince = addMonths(today, -12 * STAY_YEARS);
  const recent = (d) => dayOf(d) && dayOf(d) >= since && dayOf(d) <= today;

  // Lab results: one entry per component (HbA1c, LDL ...), newest results first.
  const byParam = new Map();
  for (const r of raw.labs || []) {
    if (!recent(r.date) || !Number.isFinite(r.value)) continue;
    let t = byParam.get(r.paramId);
    if (!t) byParam.set(r.paramId, (t = { paramId: r.paramId, name: tidy(r.name), unit: tidyUnit(r.unit), range: r.range || '', results: [] }));
    const critical = r.critLow != null && r.value < r.critLow ? 'Low' : r.critHigh != null && r.value > r.critHigh ? 'High' : null;
    t.results.push({ date: r.date, value: r.value, display: r.display, flag: r.flag || null, critical, critLow: r.critLow, critHigh: r.critHigh });
  }
  const labs = [...byParam.values()]
    .map((t) => {
      const results = t.results.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      // A component repeated in the same test (or on one day) counts once.
      const seen = new Set();
      return { ...t, results: results.filter((x) => !seen.has(dayOf(x.date)) && seen.add(dayOf(x.date))).slice(0, RESULTS_PER_TEST) };
    })
    .sort((a, b) => String(b.results[0].date).localeCompare(String(a.results[0].date)) || a.name.localeCompare(b.name))
    .slice(0, MAX_LAB_TESTS)
    .map((t, i) => ({ id: `L${i + 1}`, ...t }));

  // Vitals: implausible entries (typing slips such as a pulse of 23) are dropped field by field.
  const vitals = (raw.vitals || [])
    .filter((v) => recent(v.date))
    .map((v) => {
      const systolic = num(v.systolic, 60, 260);
      const diastolic = num(v.diastolic, 30, 160);
      const weight = num(v.weight, 2, 250);
      const height = num(v.height, 40, 230);
      const bmi = weight && height && height >= 120 ? Math.round((weight / (height / 100) ** 2) * 10) / 10 : null;
      return {
        date: v.date,
        systolic: systolic && diastolic && systolic > diastolic ? systolic : null,
        diastolic: systolic && diastolic && systolic > diastolic ? diastolic : null,
        pulse: num(v.pulse, 30, 220),
        weight, height, bmi: bmi && bmi >= 10 && bmi <= 70 ? bmi : null,
        spo2: num(v.spo2, 50, 100),
      };
    })
    .filter((v) => v.systolic || v.pulse || v.weight || v.spo2)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, MAX_VITALS)
    .map((v, i) => ({ id: `V${i + 1}`, ...v }));

  // Medicines: by generic name without strength or form (combinations joined), else the brand; first and
  // last prescribed. "atHome" counts OP and discharge prescriptions: medicines given only during a stay
  // (e.g. insulin while admitted) say little about long-term health.
  const byPresBrand = new Map();
  for (const m of raw.medicines || []) {
    if (!recent(m.date)) continue;
    const key = `${m.presId}:${m.brandId}`;
    const atHome = !(Number(m.ipId) > 0) || Number(m.dischargeMeds) === 1;
    const e = byPresBrand.get(key) || { date: m.date, brand: title(m.brand), days: Number(m.days) || 0, atHome, generics: new Set() };
    for (const g of genericNames(m.generic)) e.generics.add(g);
    byPresBrand.set(key, e);
  }
  const byMedicine = new Map();
  for (const e of byPresBrand.values()) {
    const name = e.generics.size ? [...e.generics].sort().join(' + ') : e.brand;
    if (!name) continue;
    const m = byMedicine.get(name) || { name, generics: [...e.generics], first: e.date, last: e.date, prescriptions: 0, atHome: 0, days: 0 };
    m.prescriptions += 1;
    if (e.atHome) m.atHome += 1;
    m.days += e.days;
    if (String(e.date) < String(m.first)) m.first = e.date;
    if (String(e.date) > String(m.last)) m.last = e.date;
    byMedicine.set(name, m);
  }
  const medicines = [...byMedicine.values()]
    .sort((a, b) => String(b.last).localeCompare(String(a.last)) || a.name.localeCompare(b.name))
    .slice(0, MAX_MEDICINES)
    .map((m, i) => ({ id: `M${i + 1}`, ...m }));

  // Departments visited as an outpatient.
  const byDept = new Map();
  for (const v of raw.visits || []) {
    if (v.type !== 'OP' || !recent(v.date) || !tidy(v.department)) continue;
    const name = title(v.department);
    const d = byDept.get(name) || { name, visits: 0, last: v.date };
    d.visits += 1;
    if (String(v.date) > String(d.last)) d.last = v.date;
    byDept.set(name, d);
  }
  const departments = [...byDept.values()]
    .sort((a, b) => b.visits - a.visits || String(b.last).localeCompare(String(a.last)))
    .map((d, i) => ({ id: `D${i + 1}`, ...d }));

  // Hospital stays with their surgeries and coded diagnoses.
  const codesByIp = groupBy(raw.diagnoses?.ip || [], (c) => c.ipId);
  const surgeriesByIp = groupBy((raw.surgeries || []).filter((s) => s.status === 'Completed'), (s) => s.ipId);
  const stays = (raw.visits || [])
    .filter((v) => v.type === 'IP' && dayOf(v.date) >= staySince && dayOf(v.date) <= today)
    .slice(0, MAX_STAYS)
    .map((v, i) => ({
      id: `S${i + 1}`,
      ipId: v.id,
      date: v.date,
      discharge: v.dischargeDate || null,
      days: v.dischargeDate ? Math.max(0, daysBetween(v.date, v.dischargeDate)) : null,
      kind: v.visitKind === 'Day care' ? 'Day care' : 'Admission',
      department: v.department ? title(v.department) : null,
      surgeries: unique((surgeriesByIp.get(v.id) || []).flatMap((s) => (s.procedures || []).map(tidy))),
      diagnoses: uniqueBy((codesByIp.get(v.id) || []).map((c) => ({ code: tidy(c.code), name: tidy(c.name) })), (c) => c.code),
    }));

  const opDiagnoses = uniqueBy(
    (raw.diagnoses?.op || []).filter((c) => recent(c.date)).map((c) => ({ code: tidy(c.code), name: tidy(c.name), date: c.date })),
    (c) => c.code,
  ).map((c, i) => ({ id: `G${i + 1}`, ...c }));

  const scans = (raw.scans || [])
    .filter((s) => recent(s.studyDate) && (s.description || s.modality))
    .slice(0, MAX_SCANS)
    .map((s, i) => ({ id: `X${i + 1}`, date: s.studyDate, name: tidy(s.description || s.modality), final: s.final === true }));

  const packages = (raw.packages || []).filter((p) => dayOf(p.date) && dayOf(p.date) <= today)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const checkups = uniqueBy(packages.filter((p) => CHECKUP_RE.test(p.name)), (p) => dayOf(p.date))
    .map((p, i) => ({ id: `C${i + 1}`, date: p.date, name: tidy(p.name) }));
  const antenatal = packages.filter((p) => ANTENATAL_RE.test(p.name)).map((p) => ({ date: p.date, name: tidy(p.name) }));

  return {
    asOf: today,
    age: ageOn(raw.profile?.dob, today),
    sex: SEX[String(raw.profile?.sex || '').trim().toUpperCase()] || null,
    admitted: Boolean(raw.admission),
    labs, vitals, medicines, departments, stays, opDiagnoses, scans, checkups, antenatal,
  };
}

// "GLIMEPRIDE 1MG +METFORMIN  500MG TABLET" -> ['Glimepride', 'Metformin']. Generic names in the
// pharmacy master carry strength and form, and a few are only a form ("TABLET").
const FORM_WORDS = /\b(TABLETS?|TABLE|TAB|CAPSULES?|CAP|INJECTION|INJ|SYRUP|SUSPENSION|DROPS|SUSTAINED|RELEASE|SR|ER|XR|CR|MR|DT|HYDROCHLORIDE|HCL|IP|USP)\b/g;
export function genericNames(v) {
  return String(v ?? '').toUpperCase().split('+')
    .map((part) => part
      .replace(/\b\d+(\.\d+)?\s*(MG|MCG|G|GM|IU|ML|%|MG\/ML|MG\/5ML)?\b/g, ' ')
      .replace(FORM_WORDS, ' ')
      .replace(/[^A-Z\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim())
    .filter((p) => p.length >= 3)
    .map(title);
}

function groupBy(list, key) {
  const m = new Map();
  for (const x of list) {
    const k = key(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}
const unique = (list) => [...new Set(list.filter(Boolean))];
function uniqueBy(list, key) {
  const seen = new Set();
  return list.filter((x) => { const k = key(x); return k && !seen.has(k) && seen.add(k); });
}

// The de-identified copy for the AI: months instead of dates, no internal ids, nothing about who the
// patient is beyond age and sex.
export function toAiView(f) {
  const vital = (v) => {
    const o = { id: v.id, month: monthOf(v.date) };
    if (v.systolic) o.bp = `${v.systolic}/${v.diastolic} mmHg`;
    if (v.pulse) o.pulse = v.pulse;
    if (v.weight) o.weightKg = v.weight;
    if (v.bmi) o.bmi = v.bmi;
    if (v.spo2) o.spo2 = v.spo2;
    return o;
  };
  return {
    patient: { age: f.age, sex: f.sex },
    asOf: monthOf(f.asOf),
    currentlyAdmitted: f.admitted,
    labResults: f.labs.map((t) => ({
      id: t.id, test: t.name, unit: t.unit || undefined, normalRange: t.range || undefined,
      results: t.results.map((r) => ({ month: monthOf(r.date), value: r.display, flag: r.flag || undefined })),
    })),
    vitals: f.vitals.map(vital),
    medicines: f.medicines.map((m) => ({
      id: m.id, name: m.name, firstPrescribed: monthOf(m.first), lastPrescribed: monthOf(m.last), prescriptions: m.prescriptions,
      onlyDuringHospitalStay: m.atHome === 0 ? true : undefined,
    })),
    departmentsVisited: f.departments.map((d) => ({ id: d.id, department: d.name, visits: d.visits, lastVisit: monthOf(d.last) })),
    hospitalStays: f.stays.map((s) => ({
      id: s.id, month: monthOf(s.date), kind: s.kind, department: s.department || undefined,
      days: s.days ?? undefined, surgeries: s.surgeries.length ? s.surgeries : undefined,
      diagnoses: s.diagnoses.length ? s.diagnoses.map((c) => `${c.code} ${c.name}`) : undefined,
    })),
    outpatientDiagnoses: f.opDiagnoses.map((c) => ({ id: c.id, month: monthOf(c.date), diagnosis: `${c.code} ${c.name}` })),
    scans: f.scans.map((s) => ({ id: s.id, month: monthOf(s.date), scan: s.name })),
    healthCheckups: f.checkups.map((c) => ({ id: c.id, month: monthOf(c.date), package: c.name })),
  };
}

// --- Privacy check -----------------------------------------------------------------------------
// The last gate before anything is sent: the AI view must not contain the patient's name (or the
// relative's name on the record), UHID, phone numbers, ABHA number or visit numbers. Returns the kinds
// found (never the values, so the result can be logged).
const SALUTATIONS = new Set(['MR', 'MRS', 'MS', 'MISS', 'DR', 'MASTER', 'BABY', 'SMT', 'SRI', 'SHRI', 'THIRU', 'TMT', 'SELVI', 'KUMARI', 'LATE', 'BABYOF', 'MRS.', 'W/O', 'S/O', 'D/O', 'C/O']);

export function identifiersOf({ profile = {}, uhid, visits = [] }) {
  const words = [profile.name, profile.relationName]
    .flatMap((n) => String(n ?? '').toUpperCase().split(/[^A-Z]+/))
    .filter((w) => w.length >= 3 && !SALUTATIONS.has(w));
  const digits = (v) => String(v ?? '').replace(/\D/g, '');
  const numbers = [
    ['uhid', digits(uhid)],
    ['uhid', digits(profile.uhid)],
    ['phone', digits(profile.mobile).slice(-10)],
    ['phone', digits(profile.whatsApp).slice(-10)],
    ['abha', digits(profile.abhaId)],
    ...visits.map((v) => ['visitNo', digits(v.visitNo)]),
  ].filter(([, n]) => n.length >= 5);
  return { words: [...new Set(words)], numbers };
}

export function findLeaks(view, ids) {
  const text = JSON.stringify(view).toUpperCase();
  const found = new Set();
  for (const w of ids.words) {
    if (new RegExp(`(^|[^A-Z])${w}([^A-Z]|$)`).test(text)) found.add('name');
  }
  for (const [kind, n] of ids.numbers) {
    if (new RegExp(`(^|\\D)${n}(\\D|$)`).test(text)) found.add(kind);
  }
  return [...found];
}
