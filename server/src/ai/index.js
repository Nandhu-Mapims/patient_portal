import { config } from '../config.js';
import { AiError } from './errors.js';
import { geminiJson } from './gemini.js';

export { AiError } from './errors.js';

// One entry point for "give me JSON matching this schema", whichever provider is configured
// (AI_PROVIDER). Gemini for now; other providers are added here without touching the callers.
const PROVIDERS = { gemini: geminiJson };

export function aiEnabled() {
  return Boolean(config.ai.apiKey && PROVIDERS[config.ai.provider]);
}

export function aiModelName() {
  return `${config.ai.provider}:${config.ai.model}`;
}

// Errors worth one more try on the backup model: busy, no answer in time, unreachable, server error.
const retryable = (err) => ['AI_BUSY', 'AI_TIMEOUT', 'AI_UNREACHABLE'].includes(err.code) || (err.code === 'AI_ERROR' && err.status >= 500);

export async function generateJson({ system, prompt, schema, maxOutputTokens }) {
  const call = PROVIDERS[config.ai.provider];
  if (!call || !config.ai.apiKey) throw new AiError('AI_NOT_CONFIGURED', `AI provider "${config.ai.provider}" is not configured`);
  const attempt = (model) => call({ apiKey: config.ai.apiKey, model, system, prompt, schema, maxOutputTokens, timeoutMs: config.ai.timeoutMs });
  const backup = config.ai.fallbackModel;
  try {
    return await attempt(config.ai.model);
  } catch (err) {
    if (!backup || backup === config.ai.model || !retryable(err)) throw err;
    console.warn(`[ai] ${config.ai.model} failed (${err.code}); trying ${backup}`);
    return attempt(backup);
  }
}
