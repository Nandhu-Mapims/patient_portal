import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFacts, toAiView, identifiersOf, findLeaks, ageOn, genericNames } from '../src/insights/snapshot.js';
import { suggestCheckup } from '../src/insights/rules.js';
import { PACKAGES, packageById, packageCovers } from '../src/insights/catalog.js';

const today = '2026-11-17';
const lab = (paramId, name, value, date, o = {}) => ({
  paramId, name, value, display: String(value), unit: o.unit ?? '', range: o.range ?? '', flag: o.flag ?? null,
  date, critLow: o.critLow ?? null, critHigh: o.critHigh ?? null,
});
const facts = (o = {}) => buildFacts({
  today,
  profile: { dob: '1970-03-01T00:00:00', sex: 'M', ...o.profile },
  admission: o.admission ?? null,
  labs: o.labs ?? [], vitals: o.vitals ?? [], medicines: o.medicines ?? [], visits: o.visits ?? [],
  surgeries: o.surgeries ?? [], diagnoses: o.diagnoses ?? { ip: [], op: [] }, scans: o.scans ?? [], packages: o.packages ?? [],
});

test('catalogue: the six packages and add-on coverage', () => {
  assert.deepEqual(PACKAGES.map((p) => p.id), ['basic', 'master', 'cardiac', 'well_women', 'diabetic', 'premium_diabetic']);
  assert.equal(packageById('master').price, 1999);
  assert.ok(packageCovers(packageById('premium_diabetic'), 'vitamin_d'));
  assert.ok(packageCovers(packageById('well_women'), 'mammography'));
  assert.ok(packageCovers(packageById('cardiac'), 'hba1c'));
  assert.ok(!packageCovers(packageById('master'), 'hba1c'));
  assert.ok(!packageCovers(packageById('basic'), 'thyroid_complete'), 'TSH alone is not a thyroid profile');
});

test('age from date of birth', () => {
  assert.equal(ageOn('1970-03-01T00:00:00', today), 56);
  assert.equal(ageOn('1970-12-01T00:00:00', today), 55);
  assert.equal(ageOn(null, today), null);
});

test('facts: labs grouped per component, newest first, old results left out, critical flagged', () => {
  const f = facts({
    labs: [
      lab(101, 'HbA1c', 7.2, '2026-08-10T10:00:00', { unit: '%' }),
      lab(101, 'HbA1c', 6.1, '2025-01-05T10:00:00', { unit: '%' }),
      lab(101, 'HbA1c', 9.9, '2023-01-05T10:00:00', { unit: '%' }), // older than 24 months
      lab(135, 'POTASSIUM', 6.5, '2026-11-10T09:00:00', { critLow: 2.8, critHigh: 6.2 }),
    ],
  });
  const hba1c = f.labs.find((l) => l.paramId === 101);
  assert.deepEqual(hba1c.results.map((r) => r.value), [7.2, 6.1]);
  assert.equal(f.labs[0].name, 'POTASSIUM', 'most recent test first');
  assert.equal(f.labs[0].results[0].critical, 'High');
  assert.match(f.labs[0].id, /^L\d+$/);
});

test('facts: implausible vitals are dropped, BMI computed; medicines grouped by generic', () => {
  const f = facts({
    vitals: [
      { date: '2026-11-13T15:15:00', systolic: 120, diastolic: 90, pulse: '23', weight: '', height: '', spo2: '' },
      { date: '2026-11-12T15:18:00', systolic: 150, diastolic: 90, pulse: '78', weight: '46.8', height: '168 ', spo2: '100' },
    ],
    medicines: [
      { presId: 1, brandId: 9, date: '2025-06-01T10:00:00', brand: 'GLYCOMET GP 1', days: 30, generic: 'METFORMIN' },
      { presId: 1, brandId: 9, date: '2025-06-01T10:00:00', brand: 'GLYCOMET GP 1', days: 30, generic: 'GLIMEPIRIDE' },
      { presId: 2, brandId: 9, date: '2026-09-01T10:00:00', brand: 'GLYCOMET GP 1', days: 30, generic: 'METFORMIN' },
      { presId: 2, brandId: 9, date: '2026-09-01T10:00:00', brand: 'GLYCOMET GP 1', days: 30, generic: 'GLIMEPIRIDE' },
      { presId: 2, brandId: 5, date: '2026-09-01T10:00:00', brand: 'DOLO 650', days: 3, generic: null },
    ],
  });
  assert.equal(f.vitals[0].pulse, null, 'a pulse of 23 is a typing slip');
  assert.equal(f.vitals[1].bmi, 16.6);
  const glyco = f.medicines.find((m) => m.name === 'Glimepiride + Metformin');
  assert.equal(glyco.prescriptions, 2);
  assert.equal(glyco.first, '2025-06-01T10:00:00');
  assert.ok(f.medicines.some((m) => m.name === 'Dolo 650'), 'brand when no generic is recorded');
});

test('AI view: months only, no internal ids, and the privacy check finds names and numbers', () => {
  const profile = { name: 'Ms. MALAR VIZHI', relationName: 'RAMAN', uhid: '4455497', mobile: '+91 98765 43210', dob: '1970-03-01', sex: 'F' };
  const visits = [{ type: 'OP', id: 5, visitNo: '6485302', date: '2026-10-01T09:00:00', department: 'GENERAL MEDICINE' }];
  const f = buildFacts({ today, profile, visits, labs: [lab(101, 'HbA1c', 7.2, '2026-08-10T10:00:00')], packages: [] });
  const view = toAiView(f);
  const text = JSON.stringify(view);
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(text), 'no full dates');
  assert.ok(!/paramId|ipId|itemId/.test(text));
  assert.deepEqual(view.patient, { age: 56, sex: 'Female' });
  const ids = identifiersOf({ profile, uhid: '4455497', visits });
  assert.deepEqual(findLeaks(view, ids), []);
  assert.ok(!ids.words.includes('MS'), 'salutations are not treated as names');
  assert.deepEqual(findLeaks({ ...view, note: 'malar' }, ids), ['name']);
  assert.deepEqual(findLeaks({ ...view, note: 'ref 4455497' }, ids), ['uhid']);
  assert.deepEqual(findLeaks({ ...view, note: '9876543210' }, ids), ['phone']);
  assert.deepEqual(findLeaks({ ...view, note: 'OP 6485302' }, ids), ['visitNo']);
  assert.deepEqual(findLeaks({ ...view, note: 'MALARIA' }, ids), [], 'only whole words');
});

test('rules: diabetes picks the Diabetic package with its evidence', () => {
  const s = suggestCheckup(facts({ labs: [lab(101, 'HbA1c', 7.2, '2026-08-10T10:00:00', { unit: '%' })] }));
  assert.equal(s.status, 'due');
  assert.equal(s.package.id, 'diabetic');
  assert.equal(s.reasons[0].text, 'HbA1c was 7.2 % in Aug 2026');
  assert.deepEqual(s.reasons[0].evidence, ['L1']);
});

test('rules: diabetes plus insulin or a kidney or heart sign picks Premium Diabetic', () => {
  const s = suggestCheckup(facts({
    medicines: [{ presId: 1, brandId: 1, date: '2026-09-01T10:00:00', brand: 'LANTUS', days: 30, generic: 'INSULIN GLARGINE' }],
  }));
  assert.equal(s.package.id, 'premium_diabetic');
  assert.equal(s.addons.some((a) => a.id === 'vitamin_d'), false);
});

test('rules: high BP on two readings or a cardiology visit picks the Cardio package', () => {
  const two = suggestCheckup(facts({
    vitals: [
      { date: '2026-11-12T10:00:00', systolic: 150, diastolic: 90 },
      { date: '2026-10-12T10:00:00', systolic: 146, diastolic: 84 },
    ],
  }));
  assert.equal(two.package.id, 'cardiac');
  assert.deepEqual(two.reasons[0].evidence, ['V1', 'V2']);
  const one = suggestCheckup(facts({ vitals: [{ date: '2026-11-12T10:00:00', systolic: 150, diastolic: 90 }] }));
  assert.notEqual(one.package.id, 'cardiac', 'a single high reading is not enough');
  const dept = suggestCheckup(facts({ visits: [{ type: 'OP', date: '2026-05-01T10:00:00', department: 'CARDIOLOGY' }] }));
  assert.equal(dept.package.id, 'cardiac');
});

test('rules: by age and sex when the records show nothing in particular', () => {
  assert.equal(suggestCheckup(facts({ profile: { sex: 'F', dob: '1990-01-01' } })).package.id, 'well_women');
  assert.equal(suggestCheckup(facts({ profile: { sex: 'M', dob: '1980-01-01' } })).package.id, 'master');
  assert.equal(suggestCheckup(facts({ profile: { sex: 'M', dob: '2000-01-01' } })).package.id, 'basic');
});

test('rules: add-ons only when the package does not include them, at most two', () => {
  const s = suggestCheckup(facts({
    profile: { sex: 'M', dob: '1960-01-01' },
    labs: [lab(101, 'HbA1c', 6.0, '2026-08-10T10:00:00', { unit: '%' }), lab(170, 'VITAMIN D TOTAL', 12, '2026-08-10T10:00:00', { flag: 'Low', range: '30 – 100' })],
  }));
  assert.equal(s.package.id, 'master');
  assert.deepEqual(s.addons.map((a) => a.id), ['hba1c', 'vitamin_d']);
  assert.match(s.addons[0].reason.text, /borderline/);
});

test('rules: not due within a year of the last checkup; not for children, admitted or pregnant patients', () => {
  const recent = suggestCheckup(facts({ packages: [{ date: '2026-03-12T09:00:00', name: 'MASTER HEALTH CHECKUP PACKAGE-2025' }] }));
  assert.equal(recent.status, 'recent');
  assert.equal(recent.nextDue, '2027-03-12');
  assert.equal(recent.package, null);
  const old = suggestCheckup(facts({ packages: [{ date: '2025-03-12T09:00:00', name: 'CARDIO HEALTH () CHECK - 2024' }] }));
  assert.equal(old.status, 'due');
  assert.equal(old.lastCheckup.name, 'CARDIO HEALTH () CHECK - 2024');
  assert.equal(suggestCheckup(facts({ profile: { dob: '2015-01-01' } })).statusReason, 'under_18');
  assert.equal(suggestCheckup(facts({ admission: { ipId: 1 } })).statusReason, 'admitted');
  assert.equal(suggestCheckup(facts({ profile: { sex: 'F', dob: '1995-01-01' }, packages: [{ date: '2026-07-01T09:00:00', name: '5th MONTH ANTENATAL MOTHER PACKAGE' }] })).statusReason, 'pregnancy');
  const dub = suggestCheckup(facts({ packages: [{ date: '2026-07-01T09:00:00', name: 'DUB Package' }] }));
  assert.equal(dub.status, 'due', 'a treatment package is not a health checkup');
});

test('generic names lose strength and form; a form alone is not a name', () => {
  assert.deepEqual(genericNames('GLIMEPRIDE 1MG +METFORMIN  500MG TABLET'), ['Glimepride', 'Metformin']);
  assert.deepEqual(genericNames('METFORMIN HYDROCHLORIDE 500MG SUSTAINED '), ['Metformin']);
  assert.deepEqual(genericNames('TABLET '), []);
  assert.deepEqual(genericNames(null), []);
});

test('rules: medicines given only during a stay, and dapagliflozin alone, do not mean diabetes', () => {
  const stayInsulin = suggestCheckup(facts({
    medicines: [{ presId: 1, brandId: 1, ipId: 77, dischargeMeds: 0, date: '2026-09-01T10:00:00', brand: 'ACTRAPID', days: 1, generic: 'INSULIN HUMAN' }],
  }));
  assert.equal(stayInsulin.signals.diabetes, false);
  const discharge = suggestCheckup(facts({
    medicines: [{ presId: 1, brandId: 1, ipId: 77, dischargeMeds: 1, date: '2026-09-01T10:00:00', brand: 'GLYCOMET GP', days: 30, generic: 'GLIMEPRIDE 1MG +METFORMIN 500MG TABLET' }],
  }));
  assert.equal(discharge.package.id, 'diabetic', 'discharge medicines are taken at home');
  const dapa = suggestCheckup(facts({
    medicines: [{ presId: 1, brandId: 1, date: '2026-09-01T10:00:00', brand: 'DAPAGOLD', days: 30, generic: 'DAPAGLIFLOZIN 10MG' }],
  }));
  assert.equal(dapa.signals.diabetes, false);
});

test('rules: patients on dialysis or in cancer care get no package, and no kidney-marker notices', () => {
  const dialysis = suggestCheckup(facts({
    visits: Array.from({ length: 30 }, (_, i) => ({ type: 'OP', date: `2026-${String(1 + (i % 10)).padStart(2, '0')}-0${1 + (i % 9)}T10:00:00`, department: 'NEPHROLOGY' })),
    labs: [
      lab(770, 'SERUM CREATININE', 6.18, '2026-11-01T09:00:00', { unit: 'mg/dl', critHigh: 5 }),
      lab(135, 'POTASSIUM', 6.5, '2026-11-01T09:00:00', { unit: 'mmol/L', critLow: 2.8, critHigh: 6.2 }),
    ],
  }));
  assert.equal(dialysis.status, 'not_applicable');
  assert.equal(dialysis.statusReason, 'specialist_care');
  assert.equal(dialysis.package, null);
  assert.match(dialysis.reasons[0].text, /30 visits to Nephrology/);
  assert.deepEqual(dialysis.notices.map((n) => n.test), ['POTASSIUM'], 'potassium is still raised, creatinine is not');
  const coded = suggestCheckup(facts({
    visits: [{ type: 'IP', id: 5, date: '2025-06-01T10:00:00', dischargeDate: '2025-06-10T10:00:00', department: 'ONCOLOGY' }],
    diagnoses: { ip: [{ ipId: 5, code: 'C50.9', name: 'Malignant neoplasm of breast, unspecified', date: '2025-06-05' }], op: [] },
  }));
  assert.equal(coded.statusReason, 'specialist_care');
  const fewVisits = suggestCheckup(facts({ visits: [{ type: 'OP', date: '2026-05-01T10:00:00', department: 'NEPHROLOGY' }] }));
  assert.equal(fewVisits.status, 'due', 'one nephrology visit is not regular care');
});

test('rules: a recent result beyond the lab critical limits is a notice', () => {
  const s = suggestCheckup(facts({ labs: [
    lab(135, 'POTASSIUM', 6.5, '2026-11-10T09:00:00', { unit: 'mmol/L', critLow: 2.8, critHigh: 6.2 }),
    lab(148, 'SODIUM', 118, '2026-06-10T09:00:00', { unit: 'mmol/L', critLow: 120, critHigh: 160 }), // too old for a notice
  ] }));
  assert.equal(s.notices.length, 1);
  assert.equal(s.notices[0].test, 'POTASSIUM');
  assert.equal(s.notices[0].direction, 'High');
});

test('copied insight rows are read with the same window and stays as the live queries', async () => {
  const { testsInWindow, sinceDayOnly, diagnosesForStays, newestResultFirst } = await import('../src/insights/queries.js');
  const t = (itemId, orderDate, final = true) => ({ itemId, orderDate, final });
  assert.deepEqual(testsInWindow([t(3, '2026-11-01T10:00:00'), t(2, '2026-10-01', false), t(1, '2020-01-01')], '2024-11-30').map((x) => x.itemId), [3]);
  assert.equal(testsInWindow([t(1, '2026-01-01'), t(2, '2026-01-01')], '2024-11-30', 1).length, 1);
  assert.deepEqual(sinceDayOnly([{ date: '2024-11-30T00:00:00' }, { date: '2024-11-29T23:59:00' }], '2024-11-30').length, 1);
  assert.deepEqual(sinceDayOnly(undefined, '2024-11-30'), []);
  const all = { ip: [{ ipId: 5, code: 'A' }, { ipId: 6, code: 'B' }], op: [{ code: 'C' }] };
  assert.deepEqual(diagnosesForStays(all, ['6']), { ip: [{ ipId: 6, code: 'B' }], op: [{ code: 'C' }] });
  assert.deepEqual(diagnosesForStays(undefined, []), { ip: [], op: [] });
  assert.deepEqual([{ resultId: 1 }, { resultId: 3 }, { resultId: 2 }].sort(newestResultFirst).map((x) => x.resultId), [3, 2, 1]);
});

test('openStay: a recent stay without a discharge counts as admitted, an old one never closed does not', async () => {
  const { openStay } = await import('../src/insights/snapshot.js');
  const ip = (date, dischargeDate = null) => ({ type: 'IP', date, dischargeDate });
  assert.ok(openStay([ip('2026-11-28T10:00:00')], '2026-11-30'));
  assert.equal(openStay([ip('2026-11-20T10:00:00', '2026-11-25T10:00:00')], '2026-11-30'), null);
  assert.equal(openStay([ip('2025-01-01T10:00:00')], '2026-11-30'), null);
  assert.equal(openStay([{ type: 'OP', date: '2026-11-29T10:00:00' }], '2026-11-30'), null);
});
