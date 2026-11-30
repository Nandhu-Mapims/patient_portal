import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { checkAnalysis, collectIds, textsOf, withTexts, suggestionForAi, buildPrompt, ANALYSIS_SCHEMA } from '../src/insights/analysis.js';
import { protect, restore, translateOne } from '../src/ai/sarvam.js';
import { geminiJson } from '../src/ai/gemini.js';
import { generateJson } from '../src/ai/index.js';
import { tidyUnit } from '../src/insights/snapshot.js';
import { config } from '../src/config.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const view = {
  patient: { age: 56, sex: 'Female' }, asOf: '2026-11',
  labResults: [{ id: 'L1', test: 'HbA1c', unit: '%', results: [{ month: '2026-08', value: '7.2', flag: 'High' }] }],
  vitals: [{ id: 'V1', month: '2026-10', bp: '150/90 mmHg' }],
  medicines: [{ id: 'M1', name: 'Metformin' }],
  departmentsVisited: [], hospitalStays: [], outpatientDiagnoses: [], scans: [], healthCheckups: [],
};
const sent = buildPrompt(view, { status: 'due', reasons: [] });

test('answer check: unknown evidence ids and invented numbers are removed', () => {
  const { analysis, dropped } = checkAnalysis({
    summary: 'Your sugar has been high. Your HbA1c was 7.2 %. It was 9.4 % last year.',
    watch: [
      { title: 'Sugar control', explanation: 'HbA1c (average sugar over 3 months) was 7.2 %.', evidence: ['l1', 'L1'] },
      { title: 'Kidneys', explanation: 'Creatinine is fine.', evidence: ['L99'] },
      { title: 'BP', explanation: 'BP was 150/90 mmHg in October.', evidence: ['V1', 'X5'] },
    ],
    goodNews: [],
    checkupWhy: 'The Diabetic package checks your eyes, kidneys and feet.',
    questions: ['How often should I check my HbA1c?', 'x'.repeat(400)],
  }, sent, collectIds(view));
  assert.equal(analysis.summary, 'Your sugar has been high. Your HbA1c was 7.2 %.', 'the sentence with 9.4 is removed');
  assert.deepEqual(analysis.watch.map((w) => w.title), ['Sugar control', 'BP']);
  assert.deepEqual(analysis.watch[0].evidence, ['L1'], 'ids normalised and de-duplicated');
  assert.deepEqual(analysis.watch[1].evidence, ['V1'], 'unknown ids dropped');
  assert.ok(analysis.questions[1].length <= 200);
  assert.ok(dropped.some((d) => d.includes('summary')));
  assert.ok(dropped.some((d) => d.includes('no valid evidence')));
});

test('answer check: a non-object answer gives an empty analysis, not a crash', () => {
  const { analysis } = checkAnalysis(null, sent, collectIds(view));
  assert.deepEqual(analysis, { summary: '', watch: [], goodNews: [], checkupWhy: '', questions: [] });
});

test('the suggestion sent to the AI has months only and no urgent notices', () => {
  const s = suggestionForAi({
    status: 'due', statusReason: null, lastCheckup: { id: 'C1', date: '2025-02-22T12:56:48', name: 'X' },
    package: { id: 'diabetic', name: 'Diabetic Health Check Package', includes: ['HbA1c'], price: 2499 },
    reasons: [{ text: 'HbA1c was 7.2 % in Aug 2026', evidence: ['L1'] }], addons: [], notices: [{ text: 'x on 2026-11-10' }],
  });
  const text = JSON.stringify(s);
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(text));
  assert.ok(!text.includes('notices'));
  assert.ok(!text.includes('price'));
  assert.equal(s.lastCheckup.month, '2025-02');
});

test('schema: required fields and list limits', () => {
  assert.deepEqual(ANALYSIS_SCHEMA.required, ['summary', 'watch', 'goodNews', 'checkupWhy', 'questions']);
  assert.equal(ANALYSIS_SCHEMA.properties.watch.maxItems, 4);
});

test('translation placeholders keep values and test names unchanged', () => {
  const { masked, tokens } = protect('Your HbA1c was 7.2 % and BP 150/90 mmHg in Aug 2026.');
  assert.deepEqual(tokens, ['HbA1c', '7.2 %', 'BP', '150/90 mmHg', 'ஆகஸ்ட் 2026']);
  assert.equal(masked, 'Your [[0]] was [[1]] and [[2]] [[3]] in [[4]].');
  assert.equal(restore('உங்கள் [[0]] [[1]] ஆக இருந்தது, [[2]] [[3]], [[4]] இல்.', tokens), 'உங்கள் HbA1c 7.2 % ஆக இருந்தது, BP 150/90 mmHg, ஆகஸ்ட் 2026 இல்.');
  // Month and year stay together, with the month in Tamil
  assert.deepEqual(protect('in September 2026 and March 2024').tokens, ['செப்டம்பர் 2026', 'மார்ச் 2024']);
  assert.equal(restore('உங்கள் [[0]] [[1]]', tokens), null, 'a lost placeholder means the translation is not used');
  assert.equal(restore('[[0]] [[0]] [[1]] [[2]] [[3]] [[4]]', tokens), null, 'a repeated placeholder too');
});

test('analysis <-> texts round trip; untranslated texts are marked', () => {
  const a = { summary: 'S', checkupWhy: 'C', watch: [{ title: 'T', explanation: 'E', evidence: ['L1'] }], goodNews: [], questions: ['Q'] };
  const texts = textsOf(a);
  assert.deepEqual(texts, ['S', 'C', 'T', 'E', 'Q']);
  const ta = withTexts(a, ['s', 'c', 't', null, 'q']);
  assert.equal(ta.watch[0].explanation, null);
  assert.deepEqual(ta.watch[0].evidence, ['L1']);
  assert.equal(ta.complete, false);
  assert.equal(withTexts(a, [null, null, null, null, null]), null);
});

test('Sarvam: request shape, placeholders restored', async () => {
  config.sarvam.apiKey = 'test-key';
  let seen;
  globalThis.fetch = async (url, init) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ request_id: 'r', translated_text: `TA ${seen.body.input}`, source_language_code: 'en-IN' }), { status: 200 });
  };
  const out = await translateOne('Your HbA1c was 7.2 %.');
  assert.equal(seen.url, 'https://api.sarvam.ai/translate');
  assert.equal(seen.init.headers['api-subscription-key'], 'test-key');
  assert.equal(seen.body.target_language_code, 'ta-IN');
  assert.equal(seen.body.input, 'Your [[0]] was [[1]].');
  assert.equal(out, 'TA Your HbA1c was 7.2 %.');
  config.sarvam.apiKey = '';
});

test('Gemini: key in a header, schema requested, JSON answer and usage read', async () => {
  let seen;
  globalThis.fetch = async (url, init) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"summary":"ok"}' }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 3, totalTokenCount: 18 },
      modelVersion: 'gemini-3.8-flash',
    }), { status: 200 });
  };
  const r = await geminiJson({ apiKey: 'k', model: 'gemini-3.8-flash', system: 'sys', prompt: 'p', schema: { type: 'object' } });
  assert.equal(seen.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.ok(!seen.url.includes('key='), 'the key is never in the URL');
  assert.equal(seen.init.headers['x-goog-api-key'], 'k');
  assert.equal(seen.body.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(seen.body.generationConfig.responseJsonSchema, { type: 'object' });
  assert.equal(seen.body.systemInstruction.parts[0].text, 'sys');
  assert.deepEqual(r.data, { summary: 'ok' });
  assert.equal(r.usage.total, 18);
});

test('Gemini: blocked, truncated and HTTP errors become AiErrors', async () => {
  const reply = (body, status = 200) => { globalThis.fetch = async () => new Response(JSON.stringify(body), { status }); };
  const call = () => geminiJson({ apiKey: 'k', model: 'm', system: 's', prompt: 'p', schema: {} });
  reply({ promptFeedback: { blockReason: 'SAFETY' } });
  await assert.rejects(call, { code: 'AI_DECLINED' });
  reply({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"su' }] } }] });
  await assert.rejects(call, { code: 'AI_TRUNCATED' });
  reply({ error: { message: 'quota' } }, 429);
  await assert.rejects(call, { code: 'AI_BUSY' });
  reply({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'not json' }] } }] });
  await assert.rejects(call, { code: 'AI_BAD_OUTPUT' });
});

test('busy main model: one more try on the backup model; other errors are not retried', async () => {
  const saved = { ...config.ai };
  Object.assign(config.ai, { provider: 'gemini', apiKey: 'k', model: 'main-model', fallbackModel: 'backup-model' });
  const ok = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"summary":"ok"}' }] } }], usageMetadata: {} };
  try {
    let urls = [];
    globalThis.fetch = async (url) => {
      urls.push(url);
      return urls.length === 1
        ? new Response(JSON.stringify({ error: { message: 'This model is currently experiencing high demand.' } }), { status: 503 })
        : new Response(JSON.stringify(ok), { status: 200 });
    };
    const r = await generateJson({ system: 's', prompt: 'p', schema: {} });
    assert.deepEqual(urls.map((u) => u.split('/').pop()), ['main-model:generateContent', 'backup-model:generateContent']);
    assert.equal(r.model, 'backup-model');

    urls = [];
    globalThis.fetch = async (url) => { urls.push(url); return new Response(JSON.stringify({ error: { message: 'bad request' } }), { status: 400 }); };
    await assert.rejects(() => generateJson({ system: 's', prompt: 'p', schema: {} }), { code: 'AI_ERROR' });
    assert.equal(urls.length, 1, 'a bad request is not sent again');
  } finally {
    Object.assign(config.ai, saved);
  }
});

test('lab units are shown readably', () => {
  assert.equal(tidyUnit('10*3/µl'), '×10³/µL');
  assert.equal(tidyUnit('10^6/ul'), '×10⁶/µL');
  assert.equal(tidyUnit('cells/µl'), 'cells/µL');
  assert.equal(tidyUnit('mg/dl'), 'mg/dl');
  assert.equal(tidyUnit(null), '');
  assert.deepEqual(protect('WBC 13.1 ×10³/µL').tokens, ['WBC', '13.1 ×10³/µL']);
});
