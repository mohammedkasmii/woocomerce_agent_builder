import { getGeminiKey, loadEnv } from '../utils/env.js';
import { log } from '../utils/logger.js';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const MAX_RETRIES = 5;
const BASE_DELAY_MS = 2000;

export function geminiStatus() {
  const key = getGeminiKey();
  if (!key) return { ok: false, reason: 'missing' };
  if (key === 'paste_your_key_here') return { ok: false, reason: 'placeholder' };
  return { ok: true, model: loadEnv().GEMINI_MODEL || 'gemini-2.5-flash' };
}

/**
 * Sanitizes JSON Schema Draft-07 into Gemini API's OpenAPI-compatible subset.
 */
export function sanitizeGeminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;

  if (Array.isArray(schema)) {
    return schema.map(sanitizeGeminiSchema);
  }

  const clean = {};
  const allowedKeys = ['type', 'format', 'description', 'nullable', 'enum', 'properties', 'required', 'items'];

  for (const key of allowedKeys) {
    if (key in schema) {
      if (key === 'properties' && typeof schema.properties === 'object') {
        clean.properties = {};
        for (const [pk, pv] of Object.entries(schema.properties)) {
          clean.properties[pk] = sanitizeGeminiSchema(pv);
        }
      } else if (key === 'items') {
        clean.items = sanitizeGeminiSchema(schema.items);
      } else {
        clean[key] = schema[key];
      }
    }
  }

  return clean;
}

export async function geminiGenerate({
  prompt,
  schema = null,
  json = false,
  temperature,
  images = []
}) {
  const status = geminiStatus();
  if (!status.ok) {
    throw new Error(
      status.reason === 'missing'
        ? 'GEMINI_API_KEY not found. Create .env in the storeforge folder (copy .env.example), paste your free key from https://aistudio.google.com/apikey'
        : 'GEMINI_API_KEY is still the placeholder. Edit .env and paste your real key.'
    );
  }

  const parts = [{ text: prompt }];
  for (const im of images) {
    const mimeType = im.mimeType || 'image/png';
    const data = (typeof im === 'string' ? im : im.data || '').replace(/^data:image\/[a-z]+;base64,/, '');
    parts.push({ inline_data: { mime_type: mimeType, data } });
  }

  const sanitizedSchema = schema ? sanitizeGeminiSchema(schema) : null;

  async function executeRequest(useResponseSchema) {
    const generationConfig = {
      ...(json || useResponseSchema ? { responseMimeType: 'application/json' } : {}),
      ...(useResponseSchema && sanitizedSchema ? { responseSchema: sanitizedSchema } : {}),
      ...(temperature != null ? { temperature } : {})
    };

    const body = {
      contents: [{ role: 'user', parts }],
      generationConfig
    };

    let lastError = null;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      let res;
      try {
        res = await fetch(
          `${API_BASE}/${status.model}:generateContent`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-goog-api-key': getGeminiKey()
            },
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
        if (!text.trim()) throw new Error(`Empty LLM response from Gemini: ${JSON.stringify(data).slice(0, 400)}`);
        return text;
      }

      if (RETRYABLE.has(res.status)) {
        const delay = BASE_DELAY_MS * 2 ** (attempt - 1);
        lastError = new Error(`${res.status} ${res.statusText}`);
        log.warn(`  Gemini rate limit / server hiccup (${res.status}), retry ${attempt}/${MAX_RETRIES} in ${delay / 1000}s...`);
        await sleep(delay);
        continue;
      }

      const errText = await res.text().catch(() => '');
      // If Gemini rejects the schema format, retry once without responseSchema
      if (res.status === 400 && useResponseSchema && errText.includes('response_schema')) {
        log.warn(`Gemini rejected responseSchema (${errText.slice(0, 120)}); falling back to JSON mode.`);
        return executeRequest(false);
      }

      throw new Error(`Gemini API error ${res.status}: ${errText.slice(0, 500)}`);
    }

    throw lastError ?? new Error('Gemini API call failed after retries');
  }

  return executeRequest(Boolean(sanitizedSchema));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
