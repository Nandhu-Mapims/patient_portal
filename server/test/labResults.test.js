import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toResultRow, htmlToText } from '../src/his/queries/labResults.js';

const numeric = { label: '', componentName: 'Haemoglobin', descriptive: 0, value: '12.10', unit: 'g/dl', low: 13, high: 17 };

test('numeric result: name from component, trimmed range, low flag', () => {
  assert.deepEqual(toResultRow({ ...numeric, paramId: 302 }), {
    paramId: 302,
    name: 'Haemoglobin', value: '12.10', unit: 'g/dl', range: '13 – 17', flag: 'Low',
    descriptive: false, impression: '', remarks: '',
  });
});

test('numeric result: high, in range, and no range', () => {
  assert.equal(toResultRow({ ...numeric, value: '17.5' }).flag, 'High');
  assert.equal(toResultRow({ ...numeric, value: '15' }).flag, null);
  const noRange = toResultRow({ ...numeric, value: '15', low: 0, high: 0, tmplLow: 0, tmplHigh: 0 });
  assert.equal(noRange.range, '');
  assert.equal(noRange.flag, null);
});

test('numeric result: falls back to template range, keeps prefix, hides "." unit', () => {
  const r = toResultRow({ ...numeric, low: null, high: null, tmplLow: '4.5000', tmplHigh: '5.5000', value: '0.5', prefix: '<', unit: '.' });
  assert.equal(r.range, '4.5 – 5.5');
  assert.equal(r.value, '< 0.5');
  assert.equal(r.unit, '');
});

test('display range text wins when the template asks for it', () => {
  const r = toResultRow({ ...numeric, showRangeText: 1, rangeText: 'Adult: 13 - 17<br>Child: 11 - 14' });
  assert.equal(r.range, 'Adult: 13 - 17\nChild: 11 - 14');
});

test('descriptive result: label wins over component name, text kept, never flagged', () => {
  const r = toResultRow({ label: 'URINE COLOUR', componentName: 'COLOUR.', descriptive: 1, text: 'PALE YELLOW', value: null, low: 0, high: 0 });
  assert.equal(r.name, 'URINE COLOUR');
  assert.equal(r.value, 'PALE YELLOW');
  assert.equal(r.flag, null);
  assert.equal(r.descriptive, true);
});

test('htmlToText strips tags and scripts and decodes entities', () => {
  assert.equal(
    htmlToText('<p>Smear shows <b>normocytic</b>&nbsp;cells.</p><script>alert(1)</script><div>No &lt;blasts&gt; &amp; no parasites</div>'),
    'Smear shows normocytic cells.\nNo <blasts> & no parasites',
  );
  assert.equal(htmlToText('<img src=x onerror=alert(1)>Plain'), 'Plain');
  assert.equal(htmlToText(null), '');
});

test('culture: outcome, organisms, sensitivity panel and notes', async () => {
  const { toCulture } = await import('../src/his/queries/labResults.js');
  const c = toCulture(
    { testName: 'URINE C & S', outcome: 'PATHOGEN ISOLATED', specimenType: 'Urine', iso1: 'ESCHERICHIA COLI', growth1: 'Heavy',
      ccPrefix1: '>', ccSup1: 5, microscopy: 'Pus cells 10-12/hpf', investigation: '.', reportStatus: 'COMPLETED', comments: '<b>Repeat</b> after therapy' },
    [{ name: 'CEFEPIME', sortOrder: 2, r1: 'S', mic1: '' }, { name: 'AMIKACIN', sortOrder: 1, r1: 'R', mic1: '16' }, { name: 'UNUSED', sortOrder: 3, r1: '' }],
    [{ remark: 'ESBL producer' }],
  );
  assert.equal(c.outcome, 'PATHOGEN ISOLATED');
  assert.deepEqual(c.organisms, [{ name: 'ESCHERICHIA COLI', growth: 'Heavy', colonyCount: '> 10^5' }]);
  assert.deepEqual(c.antibiotics.map((a) => `${a.name}:${a.results[0].code}`), ['AMIKACIN:R', 'CEFEPIME:S']);
  assert.equal(c.antibiotics[0].results[0].label, 'Resistant');
  assert.deepEqual(c.findings.map((f) => f.label), ['Microscopy']); // "." placeholders are dropped
  assert.deepEqual(c.notes, ['ESBL producer', 'Repeat after therapy']);
});

test('culture: no growth has no organisms or antibiotics', async () => {
  const { toCulture } = await import('../src/his/queries/labResults.js');
  const c = toCulture({ testName: 'BLOOD C & S', outcome: 'NO GROWTH', reportStatus: '5th Sub Culture (120 hrs)' });
  assert.equal(c.outcome, 'NO GROWTH');
  assert.deepEqual(c.organisms, []);
  assert.deepEqual(c.antibiotics, []);
});
