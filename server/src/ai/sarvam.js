import { config } from '../config.js';
import { AiError } from './errors.js';

// English -> Tamil with Sarvam AI (POST https://api.sarvam.ai/translate, header api-subscription-key).
// Only the AI's English explanation is sent: it was written from de-identified records and has passed
// the privacy check. Values and test names must come through unchanged, so before translating they
// are replaced by placeholders ([[0]], [[1]] ...) and put back afterwards. If a placeholder does not
// come back exactly once, that text is not used (the page shows the English instead).
const URL = 'https://api.sarvam.ai/translate';
const MAX_CHARS = 1900; // sarvam-translate:v1 takes up to 2000 characters per request
const PARALLEL = 3;

export function translationEnabled() {
  return Boolean(config.sarvam.apiKey);
}

// Numbers with their unit ("7.2 %", "150/90 mmHg", "13.8 ng/ml"), and words with digits or capitals
// that are names of tests and measures (HbA1c, LDL, TSH, ECG, BP, mmHg).
const UNIT = String.raw`(?:\s?(?:%|mmHg|mg\/dl|mg\/dL|mmol\/L|g\/dl|g\/dL|ng\/ml|pg\/ml|U\/L|IU\/L|kg|cm|micro IU\/ml|bpm|×10[³⁶⁹]\/µL|\/µL))?`;
// "September 2026" is kept as one piece (written with the Tamil month), so the year cannot drift
// away from its month in the translation.
const TA_MONTHS = ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'];
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_YEAR = String.raw`\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{4}\b`;
const PROTECT = new RegExp(String.raw`${MONTH_YEAR}|\d+(?:[.,/]\d+)*${UNIT}|\b[A-Za-z]*\d[A-Za-z\d]*\b|\b[A-Z]{2,}[a-z]*\b|\bmmHg\b`, 'g');

const inTamil = (m) => {
  const [, month, year] = /^([A-Za-z]+)\.?\s+(\d{4})$/.exec(m) || [];
  const i = month ? EN_MONTHS.indexOf(month.slice(0, 3).toLowerCase()) : -1;
  return i >= 0 ? `${TA_MONTHS[i]} ${year}` : m;
};

export function protect(text) {
  const tokens = [];
  const masked = String(text).replace(PROTECT, (m) => `[[${tokens.push(inTamil(m)) - 1}]]`);
  return { masked, tokens };
}

export function restore(translated, tokens) {
  let out = String(translated ?? '');
  for (let i = 0; i < tokens.length; i++) {
    const mark = `[[${i}]]`;
    if (out.split(mark).length !== 2) return null; // missing or repeated: do not trust this translation
    out = out.replace(mark, tokens[i]);
  }
  return /\[\[\d+\]\]/.test(out) ? null : out;
}

async function callSarvam(input) {
  const res = await fetch(URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'api-subscription-key': config.sarvam.apiKey },
    body: JSON.stringify({
      input, source_language_code: 'en-IN', target_language_code: 'ta-IN',
      model: config.sarvam.model, mode: 'formal', numerals_format: 'international',
    }),
    signal: AbortSignal.timeout(config.sarvam.timeoutMs),
  }).catch((err) => {
    throw new AiError('TRANSLATION_UNREACHABLE', err.message);
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new AiError('TRANSLATION_ERROR', `Sarvam HTTP ${res.status}: ${body?.error?.code || ''} ${body?.error?.message || ''}`.slice(0, 300), res.status);
  if (typeof body?.translated_text !== 'string') throw new AiError('TRANSLATION_ERROR', 'Sarvam returned no translated_text');
  return body.translated_text;
}

// Long text is split at sentence ends so each request stays under the limit.
function pieces(text) {
  if (text.length <= MAX_CHARS) return [text];
  const out = [];
  let cur = '';
  for (const s of text.split(/(?<=[.!?])\s+/)) {
    if (cur && (cur.length + s.length + 1) > MAX_CHARS) { out.push(cur); cur = s; } else cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) out.push(cur);
  return out;
}

export async function translateOne(text) {
  const src = String(text ?? '').trim();
  if (!src) return '';
  const parts = [];
  for (const piece of pieces(src)) {
    const { masked, tokens } = protect(piece);
    const restored = restore(await callSarvam(masked), tokens);
    if (restored == null) return null;
    parts.push(restored);
  }
  return parts.join(' ');
}

// Translates a list; each entry is the Tamil text, or null where it could not be translated safely.
export async function translateAll(texts) {
  const out = new Array(texts.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < texts.length) {
      const i = next++;
      try {
        out[i] = await translateOne(texts[i]);
      } catch (err) {
        if (err instanceof AiError && err.status === 401) throw err; // a bad key: stop, do not repeat it 20 times
        console.warn(`[sarvam] ${err.message}`);
        out[i] = null;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, texts.length) }, worker));
  return out;
}
