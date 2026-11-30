import { PACKAGES, ADDONS, packageById, packageCovers } from './catalog.js';
import { addMonths, dayOf, daysBetween } from './snapshot.js';

// Which health checkup to suggest, decided by fixed rules from the patient's own records (facts from
// snapshot.js). The AI explains; these rules decide what is suggested, so the same records always give
// the same suggestion and every reason points at the record it came from (evidence ids).
//
// Thresholds are the standard screening cut-offs (e.g. HbA1c 6.5% and over: diabetes range; 5.7-6.4%:
// borderline). Urgent values use the laboratory's own critical limits, not ours.

// Lab components by KMCH_Lab iProc_id (the same id whichever test they were ordered in).
export const PARAM = {
  hba1c: [101], fbs: [94], ppbs: [92], rbs: [85],
  ldl: [107], totalChol: [54], tg: [163],
  creatinine: [770], urineProtein: [151, 1058, 112, 1, 1183],
  tsh: [164], vitaminD: [170, 171], b12: [169],
};

// Generic names as the pharmacy master spells them (it has "GLIMEPRIDE"). Dapagliflozin and
// empagliflozin are left out of diabetes: they are also given for kidney disease and heart failure.
const MED = {
  diabetes: /METFORMIN|GLIMEP(I)?RIDE|GLICLAZIDE|GLIBENCLAMIDE|GLIPIZIDE|SITAGLIPTIN|VILDAGLIPTIN|TENELIGLIPTIN|LINAGLIPTIN|SAXAGLIPTIN|REMOGLIFLOZIN|PIOGLITAZONE|VOGLIBOSE|ACARBOSE|INSULIN/i,
  insulin: /INSULIN/i,
  metformin: /METFORMIN/i,
  bloodPressure: /AMLODIPINE|CILNIDIPINE|NIFEDIPINE|TELMISARTAN|LOSARTAN|OLMESARTAN|VALSARTAN|IRBESARTAN|RAMIPRIL|ENALAPRIL|LISINOPRIL|METOPROLOL|ATENOLOL|BISOPROLOL|NEBIVOLOL|CARVEDILOL|HYDROCHLOROTHIAZIDE|CHLORTHALIDONE|INDAPAMIDE|PRAZOSIN/i,
  heart: /ATORVASTATIN|ROSUVASTATIN|SIMVASTATIN|CLOPIDOGREL|TICAGRELOR|PRASUGREL|NITROGLYCERIN|ISOSORBIDE|RANOLAZINE|TRIMETAZIDINE|IVABRADINE|DIGOXIN|SACUBITRIL|WARFARIN|ACENOCOUMAROL|APIXABAN|RIVAROXABAN|DABIGATRAN/i,
  thyroid: /LEVOTHYROXINE|THYROXINE|CARBIMAZOLE|METHIMAZOLE|PROPYLTHIOURACIL/i,
};
const DEPT = { diabetes: /DIABET|ENDOCRIN/i, heart: /CARDIO/i, kidney: /NEPHRO|DIALYSIS/i, cancer: /ONCO/i };
// ICD-10: hypertension, heart disease, arrhythmia, heart failure, stroke (I10-I16, I20-I25, I44-I50, I60-I69).
const HEART_ICD = /^I(1[0-6]|2[0-5]|4[4-9]|50|6\d)/;
const KIDNEY_ICD = /^N18/;
// Under regular specialist care: kidney failure or dialysis (N18.4-N18.6, N19, Z49, Z99.2) and cancer
// (C00-C97). Their own doctors arrange their tests, so no checkup package is suggested to them.
const KIDNEY_FAILURE_ICD = /^(N18\.[456]|N19|Z49|Z99\.2)/;
const CANCER_ICD = /^C\d/;
const SPECIALIST_VISITS = { kidney: 24, cancer: 6 }; // OP visits in 24 months that mean regular care

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtMonth = (d) => (dayOf(d) ? `${MONTH_NAMES[Number(dayOf(d).slice(5, 7)) - 1]} ${dayOf(d).slice(0, 4)}` : '');

const RECHECK_MONTHS = 12; // a checkup is due a year after the last one
const ANTENATAL_MONTHS = 10;
const CRITICAL_DAYS = 30;

export function suggestCheckup(f) {
  const s = signals(f);
  const care = specialistCare(f);
  const notices = criticalNotices(f, { kidneyFailure: care?.area === 'kidney' });
  const last = f.checkups[0] || null;
  const base = {
    lastCheckup: last ? { id: last.id, date: last.date, name: last.name } : null,
    nextDue: last ? addMonths(last.date, RECHECK_MONTHS) : null,
    signals: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.length > 0])),
    notices,
  };
  const none = (status, reason, reasons = []) => ({ status, statusReason: reason, package: null, reasons, addons: [], ...base });

  if (f.age != null && f.age < 18) return none('not_applicable', 'under_18');
  if (f.admitted) return none('not_applicable', 'admitted');
  if (care) return none('not_applicable', 'specialist_care', care.reasons);
  if (f.antenatal.some((p) => daysBetween(p.date, f.asOf) <= ANTENATAL_MONTHS * 30.5)) return none('not_applicable', 'pregnancy');
  if (last && base.nextDue > f.asOf) return none('recent', null);

  const { id, reasons } = choosePackage(f, s);
  const pkg = packageById(id) || PACKAGES[0];
  return { status: 'due', statusReason: null, package: pkg, reasons, addons: chooseAddons(f, s, pkg), ...base };
}

function choosePackage(f, s) {
  const female = f.sex === 'Female';
  if (s.diabetes.length && (s.insulin.length || s.kidney.length || s.heart.length)) {
    return { id: 'premium_diabetic', reasons: [...s.diabetes, ...s.insulin, ...s.kidney, ...s.heart].slice(0, 5) };
  }
  if (s.diabetes.length) return { id: 'diabetic', reasons: s.diabetes.slice(0, 4) };
  if (s.heart.length) return { id: 'cardiac', reasons: s.heart.slice(0, 4) };
  if (female && f.age >= 30) {
    return { id: 'well_women', reasons: [{ kind: 'age', text: 'Suggested for women aged 30 and above: it includes a Pap smear, a breast scan (mammogram above 40) and a heart check.', evidence: [] }] };
  }
  if (f.age >= 40) return { id: 'master', reasons: [{ kind: 'age', text: 'Suggested for adults aged 40 and above: a complete yearly check including liver, kidney, sugar, cholesterol and thyroid.', evidence: [] }] };
  return { id: 'basic', reasons: [{ kind: 'age', text: 'A basic yearly check of blood count, sugar, cholesterol, kidney and thyroid.', evidence: [] }] };
}

function chooseAddons(f, s, pkg) {
  const want = [];
  if (s.prediabetes.length) want.push(['hba1c', s.prediabetes[0]]);
  if (s.lowVitaminD.length) want.push(['vitamin_d', s.lowVitaminD[0]]);
  if (s.lowB12.length || s.longMetformin.length) want.push(['vitamin_b12', (s.lowB12[0] || s.longMetformin[0])]);
  if (s.thyroid.length) want.push(['thyroid_complete', s.thyroid[0]]);
  if (f.sex === 'Male' && f.age >= 50) want.push(['psa', { kind: 'age', text: 'Suggested for men aged 50 and above (prostate check).', evidence: [] }]);
  if (f.sex === 'Female' && f.age >= 50) want.push(['bone_density', { kind: 'age', text: 'Suggested for women aged 50 and above (bone strength).', evidence: [] }]);
  const addons = [];
  for (const [id, reason] of want) {
    const addon = ADDONS.find((a) => a.id === id);
    if (!addon || packageCovers(pkg, id) || addons.some((a) => a.id === id)) continue;
    addons.push({ ...addon, reason });
    if (addons.length === 2) break;
  }
  return addons;
}

// --- signals: each is a list of reasons {kind, text, evidence} (empty = not seen) ----------------
export function signals(f) {
  const labHits = (ids, pred, text) => {
    const out = [];
    for (const t of f.labs.filter((l) => ids.includes(l.paramId))) {
      const r = t.results.find((x) => pred(x.value, x));
      if (r) out.push({ kind: 'lab', text: text(t, r), evidence: [t.id] });
    }
    return out;
  };
  const said = (t, r) => `${t.name} was ${r.display}${t.unit ? ` ${t.unit}` : ''} in ${fmtMonth(r.date)}`;
  const latestFlag = (ids, flags, text) => {
    const out = [];
    for (const t of f.labs.filter((l) => ids.includes(l.paramId))) {
      const r = t.results[0];
      if (r && flags.includes(r.flag)) out.push({ kind: 'lab', text: text(t, r), evidence: [t.id] });
    }
    return out;
  };
  // Medicines taken at home only (OP or discharge prescriptions).
  const meds = (re) => f.medicines.filter((m) => m.atHome > 0 && re.test(m.name)).map((m) => ({
    kind: 'medicine', text: `${m.name} prescribed (last in ${fmtMonth(m.last)})`, evidence: [m.id],
  }));
  const depts = (re) => f.departments.filter((d) => re.test(d.name)).map((d) => ({
    kind: 'department', text: `${d.visits} ${d.visits === 1 ? 'visit' : 'visits'} to ${d.name} (last in ${fmtMonth(d.last)})`, evidence: [d.id],
  }));
  const codes = (re) => diagnosisReasons(f, re);

  const diabetes = [
    ...labHits(PARAM.hba1c, (v) => v >= 6.5, said),
    ...labHits(PARAM.fbs, (v) => v >= 126, said),
    ...labHits(PARAM.ppbs, (v) => v >= 200, said),
    ...labHits(PARAM.rbs, (v) => v >= 200, said),
    ...meds(MED.diabetes),
    ...depts(DEPT.diabetes),
  ];
  const prediabetes = diabetes.length ? [] : [
    ...labHits(PARAM.hba1c, (v) => v >= 5.7 && v < 6.5, (t, r) => `${said(t, r)} (borderline)`),
    ...labHits(PARAM.fbs, (v) => v >= 100 && v < 126, (t, r) => `${said(t, r)} (borderline)`),
    ...labHits(PARAM.ppbs, (v) => v >= 140 && v < 200, (t, r) => `${said(t, r)} (borderline)`),
  ];

  const highBp = f.vitals.filter((v) => v.systolic && (v.systolic >= 140 || v.diastolic >= 90));
  const bp = highBp.length >= 2
    ? [{ kind: 'vitals', text: `BP was ${highBp[0].systolic}/${highBp[0].diastolic} mmHg in ${fmtMonth(highBp[0].date)} (high on ${highBp.length} readings)`, evidence: highBp.map((v) => v.id) }]
    : [];
  const heart = [
    ...labHits(PARAM.ldl, (v) => v >= 160, said),
    ...labHits(PARAM.totalChol, (v) => v >= 240, said),
    ...labHits(PARAM.tg, (v) => v >= 200, said),
    ...bp,
    ...meds(MED.bloodPressure),
    ...meds(MED.heart),
    ...depts(DEPT.heart),
    ...codes(HEART_ICD),
  ];
  const kidney = [
    ...latestFlag(PARAM.creatinine, ['High'], said),
    ...latestFlag(PARAM.urineProtein, ['High'], said),
    ...depts(DEPT.kidney),
    ...codes(KIDNEY_ICD),
  ];
  const thyroid = [
    ...latestFlag(PARAM.tsh, ['High', 'Low'], said),
    ...meds(MED.thyroid),
  ];
  const lowVitaminD = latestLow(f, PARAM.vitaminD, 20, said);
  const lowB12 = latestLow(f, PARAM.b12, 200, said);
  const longMetformin = f.medicines
    .filter((m) => MED.metformin.test(m.name) && daysBetween(m.first, m.last) >= 365)
    .map((m) => ({ kind: 'medicine', text: `${m.name} taken for over a year (long use can lower vitamin B12)`, evidence: [m.id] }));

  return { diabetes, prediabetes, insulin: meds(MED.insulin), heart, kidney, thyroid, lowVitaminD, lowB12, longMetformin };
}

// Coded diagnoses matching an ICD pattern, each diagnosis once (the latest stay or visit).
function diagnosisReasons(f, re) {
  const seen = new Set();
  const out = [];
  for (const st of f.stays) {
    for (const c of st.diagnoses) {
      if (!re.test(c.code) || seen.has(c.code)) continue;
      seen.add(c.code);
      out.push({ kind: 'diagnosis', text: `${c.name} recorded during a hospital stay (${fmtMonth(st.date)})`, evidence: [st.id] });
    }
  }
  for (const c of f.opDiagnoses) {
    if (!re.test(c.code) || seen.has(c.code)) continue;
    seen.add(c.code);
    out.push({ kind: 'diagnosis', text: `${c.name} recorded at a visit (${fmtMonth(c.date)})`, evidence: [c.id] });
  }
  return out;
}

// Kidney failure / dialysis or cancer care: a diagnosis code, or regular visits to that department.
export function specialistCare(f) {
  const area = (name, icd, dept, visits) => {
    const reasons = [
      ...diagnosisReasons(f, icd),
      ...f.departments.filter((d) => dept.test(d.name) && d.visits >= visits).map((d) => ({
        kind: 'department', text: `${d.visits} visits to ${d.name} (last in ${fmtMonth(d.last)})`, evidence: [d.id],
      })),
    ];
    return reasons.length ? { area: name, reasons: reasons.slice(0, 3) } : null;
  };
  return area('kidney', KIDNEY_FAILURE_ICD, DEPT.kidney, SPECIALIST_VISITS.kidney)
    || area('cancer', CANCER_ICD, DEPT.cancer, SPECIALIST_VISITS.cancer);
}

// The latest result is flagged Low, or (when the lab gives no range) below a plain cut-off.
function latestLow(f, ids, cutoff, text) {
  const out = [];
  for (const t of f.labs.filter((l) => ids.includes(l.paramId))) {
    const r = t.results[0];
    if (r && (r.flag === 'Low' || (!r.flag && !t.range && r.value < cutoff))) out.push({ kind: 'lab', text: text(t, r), evidence: [t.id] });
  }
  return out;
}

// Results of the last 30 days beyond the laboratory's own critical limits. With kidney failure or
// dialysis, a high creatinine or urea is the known condition, not news, so it is not raised.
const KIDNEY_MARKERS = [...PARAM.creatinine, 165];
export function criticalNotices(f, { kidneyFailure = false } = {}) {
  const out = [];
  for (const t of f.labs) {
    if (kidneyFailure && KIDNEY_MARKERS.includes(t.paramId)) continue;
    for (const r of t.results) {
      if (!r.critical || daysBetween(r.date, f.asOf) > CRITICAL_DAYS) continue;
      out.push({
        kind: 'critical', evidence: [t.id], test: t.name, value: r.display, unit: t.unit || '', date: r.date, direction: r.critical,
        text: `${t.name} ${r.display}${t.unit ? ` ${t.unit}` : ''} on ${dayOf(r.date)} is outside the laboratory's safe limits.`,
      });
      break; // the latest such result per test
    }
  }
  return out;
}
