import { monthOf } from './snapshot.js';

// What the AI is asked, the shape of its answer, and the checks its answer must pass before a patient
// sees it. The checkup package itself is decided by rules.js; the AI only explains.

export const SYSTEM_PROMPT = `You explain a patient's own hospital records to them, for the patient portal of a hospital in Tamil Nadu, India.
The reader is the patient, often with little medical knowledge. Write in plain, warm, simple English: short sentences, no jargon; when you must name a test, say in a few words what it measures (for example "HbA1c, your average sugar over 3 months").

Rules:
- Use only the records given. Do not invent results, conditions or history. Do not diagnose: describe what the records show and suggest discussing it with their doctor.
- Never advise starting, stopping or changing any medicine or dose.
- Be calm and reassuring. Do not use alarming words (dangerous, serious, emergency, fatal). Do not mention cancer unless it is recorded.
- If you mention a value, copy it exactly as written in the records, with its unit. Do not calculate new numbers.
- Say when a result is old (more than a year before "asOf").
- Medicines marked onlyDuringHospitalStay were given during a stay, not taken at home.
- Every point must list the ids of the records it is based on in "evidence" (for example "L3", "M2", "V1", "S1", "D2", "X1", "C1", "G1").
- The health checkup suggestion was already decided by the hospital's rules. In "checkupWhy", explain in 2-3 sentences why it suits this patient, using the reasons given. Do not suggest a different package or other tests. If no package is suggested, briefly say why (recent checkup, under regular specialist care, pregnancy, currently admitted, or under 18).
- "watch": up to 4 things worth keeping an eye on, most important first. "goodNews": up to 3 results that are normal or improving. Leave a list empty rather than stretch.
- "questions": 2 or 3 practical questions the patient could ask their doctor at the next visit.
- The patient's name and identity are deliberately not given. Address the reader as "you".`;

const point = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'A few words, e.g. "Sugar control"' },
    explanation: { type: 'string', description: '1-3 short sentences' },
    evidence: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 8 },
  },
  required: ['title', 'explanation', 'evidence'],
  additionalProperties: false,
};

export const ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: '3-4 sentences: the overall picture' },
    watch: { type: 'array', items: point, maxItems: 4 },
    goodNews: { type: 'array', items: point, maxItems: 3 },
    checkupWhy: { type: 'string' },
    questions: { type: 'array', items: { type: 'string' }, maxItems: 3 },
  },
  required: ['summary', 'watch', 'goodNews', 'checkupWhy', 'questions'],
  additionalProperties: false,
};

// The checkup suggestion as the AI sees it: package name and contents, reasons, months only.
// Urgent notices are not sent: they are fixed messages from the rules, shown as they are.
export function suggestionForAi(s) {
  return {
    status: s.status,
    statusReason: s.statusReason || undefined,
    lastCheckup: s.lastCheckup ? { month: monthOf(s.lastCheckup.date), package: s.lastCheckup.name } : undefined,
    package: s.package ? { name: s.package.name, includes: s.package.includes } : undefined,
    reasons: s.reasons.map((r) => ({ text: r.text, evidence: r.evidence })),
    addOnTests: s.addons.map((a) => ({ name: a.name, reason: a.reason.text })),
  };
}

export function buildPrompt(aiView, suggestion) {
  return `Patient records (de-identified):\n${JSON.stringify(aiView)}\n\nHealth checkup suggestion (already decided):\n${JSON.stringify(suggestion)}`;
}

// --- Checking the answer ----------------------------------------------------------------------
// Every id cited must exist in the records; any number in the text must appear in what was sent
// (small whole numbers such as "3 months" excepted); lengths are capped. A sentence with a number
// that is not in the records is removed; a point left with no text or no valid evidence is dropped.
const MAX = { summary: 900, title: 80, explanation: 500, checkupWhy: 700, question: 200 };

export function collectIds(aiView) {
  const ids = new Set();
  for (const list of [aiView.labResults, aiView.vitals, aiView.medicines, aiView.departmentsVisited, aiView.hospitalStays,
    aiView.outpatientDiagnoses, aiView.scans, aiView.healthCheckups]) {
    for (const x of list || []) ids.add(x.id);
  }
  return ids;
}

export function numbersIn(text) {
  return String(text ?? '').match(/\d+(?:\.\d+)?/g) || [];
}

// "120.50" and "120.5" are the same value.
const norm = (n) => String(Number(n));

export function checkAnalysis(raw, sentText, ids) {
  const known = new Set(numbersIn(sentText).map(norm));
  const dropped = [];
  const cleanText = (v, max, where) => {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim();
    const sentences = s.split(/(?<=[.!?])\s+/);
    const kept = sentences.filter((sentence) => {
      const bad = numbersIn(sentence).filter((n) => !(Number.isInteger(Number(n)) && Number(n) <= 12) && !known.has(norm(n)));
      if (bad.length) dropped.push(`${where}: number not in records`);
      return bad.length === 0;
    });
    const out = kept.join(' ').trim();
    return out.length > max ? `${out.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : out;
  };
  const points = (list, where) => (Array.isArray(list) ? list : []).map((p, i) => {
    const evidence = [...new Set((p?.evidence || []).map((e) => String(e).trim().toUpperCase()))].filter((e) => ids.has(e));
    const title = cleanText(p?.title, MAX.title, `${where}[${i}].title`);
    const explanation = cleanText(p?.explanation, MAX.explanation, `${where}[${i}]`);
    if (!evidence.length || !title || !explanation) {
      dropped.push(`${where}[${i}]: ${evidence.length ? 'no text left' : 'no valid evidence'}`);
      return null;
    }
    return { title, explanation, evidence };
  }).filter(Boolean);

  return {
    analysis: {
      summary: cleanText(raw?.summary, MAX.summary, 'summary'),
      watch: points(raw?.watch, 'watch').slice(0, 4),
      goodNews: points(raw?.goodNews, 'goodNews').slice(0, 3),
      checkupWhy: cleanText(raw?.checkupWhy, MAX.checkupWhy, 'checkupWhy'),
      questions: (Array.isArray(raw?.questions) ? raw.questions : [])
        .map((q, i) => cleanText(q, MAX.question, `questions[${i}]`)).filter(Boolean).slice(0, 3),
    },
    dropped,
  };
}

// --- Tamil ---------------------------------------------------------------------------------------
// The analysis as a flat list of texts (for translation) and back. Evidence ids stay as they are.
export function textsOf(a) {
  return [
    a.summary, a.checkupWhy,
    ...a.watch.flatMap((p) => [p.title, p.explanation]),
    ...a.goodNews.flatMap((p) => [p.title, p.explanation]),
    ...a.questions,
  ];
}

// Rebuilds the analysis from translated texts. Any text that could not be translated stays English
// and is marked, so the page can show it as English; returns null when nothing was translated.
export function withTexts(a, texts) {
  let i = 0;
  let missing = 0;
  const next = () => {
    const t = texts[i++];
    if (t == null || t === '') { missing += 1; return null; }
    return t;
  };
  const summary = next();
  const checkupWhy = next();
  const pts = (list) => list.map((p) => ({ title: next(), explanation: next(), evidence: p.evidence }));
  const watch = pts(a.watch);
  const goodNews = pts(a.goodNews);
  const questions = a.questions.map(() => next());
  if (missing === texts.length) return null;
  return { summary, checkupWhy, watch, goodNews, questions, complete: missing === 0 };
}
