import { getGeminiKey, loadEnv } from '../utils/env.js';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const MAX_RETRIES = 5;
const BASE_DELAY_MS = 2000;

export function brainStatus() {
  const key = getGeminiKey();
  if (!key) return { ok: false, reason: 'missing' };
  if (key === 'paste_your_key_here') return { ok: false, reason: 'placeholder' };
  return { ok: true, model: loadEnv().GEMINI_MODEL || 'gemini-2.5-flash' };
}

export async function llm(prompt, { json = false, temperature, images = [] } = {}) {
  const status = brainStatus();
  if (!status.ok) {
    throw new Error(
      status.reason === 'missing'
        ? 'GEMINI_API_KEY not found. Create .env in the storeforge folder (copy .env.example), paste your free key from https://aistudio.google.com/apikey'
        : 'GEMINI_API_KEY is still the placeholder. Edit .env and paste your real key.'
    );
  }

  const parts = [{ text: prompt }];
  for (const im of images) {
    parts.push({ inline_data: { mime_type: im.mimeType || 'image/png', data: im.data } });
  }

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      ...(json ? { responseMimeType: 'application/json' } : {}),
      ...(temperature != null ? { temperature } : {})
    }
  };

  let lastError = null;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    let res;
    try {
      res = await fetch(
        `${API_BASE}/${status.model}:generateContent?key=${encodeURIComponent(getGeminiKey())}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body)
        }
      );
    } catch (err) {
      lastError = err;
      await sleep(BASE_DELAY_MS * attempt);
      continue;
    }

    if (res.ok) {
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ?? '';
      if (!text.trim()) throw new Error(`Empty LLM response: ${JSON.stringify(data).slice(0, 400)}`);
      return text;
    }

    if (RETRYABLE.has(res.status)) {
      const delay = BASE_DELAY_MS * 2 ** (attempt - 1);
      lastError = new Error(`${res.status} ${res.statusText}`);
      console.log(`  rate limit / server hiccup (${res.status}), retry ${attempt}/${MAX_RETRIES} in ${delay / 1000}s...`);
      await sleep(delay);
      continue;
    }

    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini API error ${res.status}: ${errText.slice(0, 500)}`);
  }
  throw lastError ?? new Error('LLM call failed after retries');
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
