import { createHash } from 'node:crypto';
import { memo } from '../his/cache.js';
import { records, modeFor } from '../records/index.js';
import { listPacsStudies } from '../pacs/client.js';
import { config } from '../config.js';
import { AiError, aiEnabled, aiModelName, generateJson } from '../ai/index.js';
import { translateAll, translationEnabled } from '../ai/sarvam.js';
import { buildFacts, openStay, toAiView, identifiersOf, findLeaks, addMonths, todayIst, LAB_MONTHS, STAY_YEARS } from './snapshot.js';
import { suggestCheckup } from './rules.js';
import { PACKAGES, ADDONS, CHECKUP_INFO } from './catalog.js';
import { SYSTEM_PROMPT, ANALYSIS_SCHEMA, suggestionForAi, buildPrompt, checkAnalysis, collectIds, textsOf, withTexts } from './analysis.js';
import { storeReady, getConsent, setConsent, latestAnalysis, countToday, saveAnalysis } from './store.js';

const INSIGHTS_CACHE_MS = 10 * 60 * 1000;

// The patient's facts, the de-identified AI view and the rule-based checkup suggestion. Cached briefly.
// `ids` (the patient's identifiers, for the privacy check) stays on the server: see publicInsights.
function loadInsights(patient) {
  return memo(`insights:${patient.patId}`, INSIGHTS_CACHE_MS, () => buildInsights(patient));
}

async function buildInsights({ patId, uhid }) {
  const today = todayIst();
  const since = addMonths(today, -LAB_MONTHS);
  const unavailable = [];
  const settle = async (name, p, fallback) => {
    try { return await p; } catch { unavailable.push(name); return fallback; }
  };

  const profile = await records.profile(patId);
  if (!profile) return null;
  const [visits, tests, surgeries, admission, scans, packages, vitals, medicines] = await Promise.all([
    settle('visits', records.visits(patId), []),
    settle('lab', records.labTests(patId), []),
    settle('surgeries', memo(`ot:${patId}`, 2 * 60 * 1000, () => records.surgeries(patId)), []),
    settle('admission', records.admission(patId), null),
    // Shares the Scans page's cache key.
    settle('scans', memo(`pacs:${uhid}`, 2 * 60 * 1000, () => listPacsStudies(uhid)), []),
    settle('checkups', records.insightPackages(patId), []),
    settle('vitals', records.insightVitals(patId, since), []),
    settle('medicines', records.insightMedicines(patId, since), []),
  ]);
  const ipIds = visits.filter((v) => v.type === 'IP' && String(v.date).slice(0, 10) >= addMonths(today, -12 * STAY_YEARS)).map((v) => v.id);
  const [labs, diagnoses] = await Promise.all([
    settle('lab', records.insightLabs(patId, tests, since), []),
    settle('diagnoses', records.insightDiagnoses(patId, ipIds), { ip: [], op: [] }),
  ]);

  // The live admission cannot be read (HIS closed or down): a patient with a recent open stay is treated as
  // admitted, so a checkup is never suggested to someone in a hospital bed.
  const admissionUnknown = modeFor('visits') === 'store' || unavailable.includes('admission');
  const inBed = admission || (admissionUnknown ? openStay(visits, today) : null);
  const facts = buildFacts({ today, profile, admission: inBed, labs, vitals, medicines, visits, surgeries, diagnoses, scans, packages });
  const aiView = toAiView(facts);
  const suggestion = suggestCheckup(facts);
  const ids = identifiersOf({ profile, uhid, visits });
  const prompt = buildPrompt(aiView, suggestionForAi(suggestion));
  // The privacy check covers everything that would be sent: the records and the suggestion.
  const leaks = findLeaks({ prompt }, ids);
  if (leaks.length) console.warn(`[insights] privacy check blocked sending: ${leaks.join(', ')}`);

  return {
    ids,
    prompt,
    viewHash: createHash('sha256').update(prompt.replace(/"asOf":"[^"]*"/, '')).digest('hex').slice(0, 32),
    public: {
      asOf: today,
      suggestion,
      aiView,
      privacy: { ok: leaks.length === 0, found: leaks },
      catalogue: { packages: PACKAGES, addons: ADDONS, ...CHECKUP_INFO },
      unavailable: [...new Set(unavailable)],
    },
  };
}

// GET /me/insights: the suggestion, what the AI sees, consent and the saved explanation (if any).
export async function getInsights(patient) {
  const ins = await loadInsights(patient);
  if (!ins) return null;
  const [consent, latest] = await Promise.all([getConsent(patient.patId), latestAnalysis(patient.patId)]);
  return {
    ...ins.public,
    ai: { enabled: aiEnabled() && storeReady(), tamil: translationEnabled() },
    consent: { agreed: consent?.agreed === true, agreedAt: consent?.agreedAt || null },
    analysis: latest && consent?.agreed ? present(latest, ins.viewHash) : null,
  };
}

export async function updateConsent(patient, agreed) {
  if (!storeReady()) throw new AiError('AI_UNAVAILABLE', 'consent store unavailable');
  const c = await setConsent(patient.patId, agreed);
  return { agreed: c?.agreed === true, agreedAt: c?.agreedAt || null };
}

const present = (doc, viewHash) => ({
  createdAt: doc.createdAt, model: doc.model, en: doc.en, ta: doc.ta || null,
  // The records have changed since (new results): the page can offer a fresh analysis.
  outdated: doc.viewHash !== viewHash,
});

// POST /me/insights/analysis: explain the records with the AI (or return the saved explanation when the
// records have not changed, or the daily limit is reached). One call per patient at a time.
const running = new Map();
export function runAnalysis(patient) {
  const key = patient.patId;
  if (!running.has(key)) {
    running.set(key, doRun(patient).finally(() => running.delete(key)));
  }
  return running.get(key);
}

async function doRun(patient) {
  if (!aiEnabled()) throw new AiError('AI_NOT_CONFIGURED', 'AI provider not configured');
  if (!storeReady()) throw new AiError('AI_UNAVAILABLE', 'store unavailable');
  const ins = await loadInsights(patient);
  if (!ins) return null;
  const consent = await getConsent(patient.patId);
  if (!consent?.agreed) throw new AiError('CONSENT_REQUIRED', 'patient has not agreed');
  if (!ins.public.privacy.ok) throw new AiError('PRIVACY_BLOCKED', `identifiers found: ${ins.public.privacy.found.join(', ')}`);

  const latest = await latestAnalysis(patient.patId);
  if (latest && latest.viewHash === ins.viewHash) return { ...present(latest, ins.viewHash), fresh: false };
  const day = todayIst();
  if ((await countToday(patient.patId, day)) >= config.ai.dailyPerPatient) {
    if (latest) return { ...present(latest, ins.viewHash), fresh: false, limited: true };
    throw new AiError('AI_LIMIT', 'daily limit reached');
  }

  const started = Date.now();
  const result = await generateJson({ system: SYSTEM_PROMPT, prompt: ins.prompt, schema: ANALYSIS_SCHEMA });
  const { analysis, dropped } = checkAnalysis(result.data, ins.prompt, collectIds(ins.public.aiView));
  if (!analysis.summary && !analysis.watch.length && !analysis.goodNews.length) throw new AiError('AI_BAD_OUTPUT', 'nothing usable in the answer');
  // The AI never saw who the patient is; checked anyway before anything is saved or translated.
  if (findLeaks(analysis, ins.ids).length) throw new AiError('PRIVACY_BLOCKED', 'identifier in the AI answer');
  if (dropped.length) console.warn(`[insights] removed from the AI answer: ${dropped.join('; ')}`);

  let ta = null;
  if (translationEnabled()) {
    try {
      ta = withTexts(analysis, await translateAll(textsOf(analysis)));
    } catch (err) {
      console.warn(`[insights] Tamil translation failed: ${err.message}`);
    }
  }
  const doc = {
    day, viewHash: ins.viewHash, model: result.model ? `${config.ai.provider}:${result.model}` : aiModelName(),
    en: analysis, ta, usage: result.usage, ms: Date.now() - started, dropped,
  };
  await saveAnalysis(patient.patId, doc);
  return { ...present({ ...doc, createdAt: new Date() }, ins.viewHash), fresh: true };
}
