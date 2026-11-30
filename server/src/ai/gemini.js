import { AiError } from './errors.js';

// Google Gemini, generateContent with JSON output constrained by a schema.
// The request carries only what the caller passes (the de-identified records): no patient ids, no
// labels or metadata. The API key goes in a header, never in the URL (URLs end up in logs).
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export async function geminiJson({ apiKey, model, system, prompt, schema, maxOutputTokens = 8192, timeoutMs = 90000 }) {
  const res = await fetch(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, maxOutputTokens },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((err) => {
    throw new AiError(err.name === 'TimeoutError' ? 'AI_TIMEOUT' : 'AI_UNREACHABLE', err.message);
  });

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // The error message from Google never contains our prompt; it is safe to log.
    // 429 = quota or rate limit; 503 = "model is experiencing high demand" (temporary, on Google's side).
    throw new AiError(res.status === 429 || res.status === 503 ? 'AI_BUSY' : 'AI_ERROR', `Gemini HTTP ${res.status}: ${body?.error?.message || ''}`.slice(0, 300), res.status);
  }
  if (body?.promptFeedback?.blockReason) throw new AiError('AI_DECLINED', `Gemini blocked the request: ${body.promptFeedback.blockReason}`);
  const candidate = body?.candidates?.[0];
  const finish = candidate?.finishReason;
  if (finish && finish !== 'STOP') throw new AiError(finish === 'MAX_TOKENS' ? 'AI_TRUNCATED' : 'AI_DECLINED', `Gemini finished with ${finish}`);
  // Thought summaries (if any) are parts marked thought: true; the answer is the rest.
  const text = (candidate?.content?.parts || []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new AiError('AI_BAD_OUTPUT', 'Gemini did not return valid JSON');
  }
  const u = body.usageMetadata || {};
  return {
    data,
    model: body.modelVersion || model,
    usage: { input: u.promptTokenCount ?? null, output: u.candidatesTokenCount ?? null, thinking: u.thoughtsTokenCount ?? null, total: u.totalTokenCount ?? null },
  };
}
