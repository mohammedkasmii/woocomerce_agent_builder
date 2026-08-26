import http from 'node:http';
import https from 'node:https';
import { loadEnv } from '../utils/env.js';
import { log } from '../utils/logger.js';

export function getOllamaConfig() {
  const env = loadEnv();
  return {
    url: (env.OLLAMA_URL || 'http://localhost:11434').replace(/\/$/, ''),
    plannerModel: env.OLLAMA_PLANNER_MODEL || 'qwen2.5:14b',
    visionModel: env.OLLAMA_VISION_MODEL || 'llama3.2-vision:11b'
  };
}

export function sanitizeForOllamaGrammar(node, defs = null) {
  if (!node || typeof node !== 'object') return node;
  const rootDefs = defs || node.$defs || node.definitions || {};

  if (Array.isArray(node)) {
    return node.map((item) => sanitizeForOllamaGrammar(item, rootDefs));
  }

  if (node.$ref && typeof node.$ref === 'string') {
    const match = node.$ref.match(/^#\/\$defs\/(.+)$/) || node.$ref.match(/^#\/definitions\/(.+)$/);
    if (match && rootDefs[match[1]]) {
      return sanitizeForOllamaGrammar(rootDefs[match[1]], rootDefs);
    }
  }

  const result = {};
  for (const [k, v] of Object.entries(node)) {
    if (
      k === '$schema' ||
      k === '$defs' ||
      k === 'definitions' ||
      (k === 'title' && typeof v === 'string' && !node.type) ||
      k === '$comment' ||
      k === 'minLength' ||
      k === 'maxLength' ||
      k === 'minimum' ||
      k === 'maximum' ||
      k === 'minItems' ||
      k === 'maxItems' ||
      k === 'uniqueItems' ||
      (k === 'pattern' && typeof v === 'string') ||
      k === 'additionalProperties'
    ) {
      continue;
    }
    result[k] = sanitizeForOllamaGrammar(v, rootDefs);
  }
  return result;
}

function httpPostJson(urlStr, bodyObj, { timeoutMs = 600000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const data = JSON.stringify(bodyObj);
    const client = url.protocol === 'https:' ? https : http;

    const req = client.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname + (url.search || ''),
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data)
        },
        timeout: timeoutMs
      },
      (res) => {
        let resData = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          resData += chunk;
        });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(resData));
            } catch (err) {
              reject(new Error(`Failed to parse JSON response from Ollama: ${err.message}`));
            }
          } else {
            reject(new Error(`Ollama HTTP ${res.statusCode} ${res.statusMessage}: ${resData.slice(0, 500)}`));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Ollama call timed out after ${timeoutMs / 1000}s`));
    });

    req.on('error', (err) => {
      reject(new Error(`Ollama connection error (${urlStr}): ${err.message}`));
    });

    req.write(data);
    req.end();
  });
}

export async function probeOllama({ timeoutMs = 2000 } = {}) {
  const { url } = getOllamaConfig();
  try {
    const res = await fetch(`${url}/api/tags`, {
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status} ${res.statusText}` };
    const data = await res.json();
    const models = (data.models || []).map((m) => m.name);
    return { ok: true, models, url };
  } catch (err) {
    return { ok: false, error: err.message, url };
  }
}

export async function ollamaChat({
  prompt,
  model,
  schema = null,
  images = [],
  temperature = 0.4,
  numCtx = 8192,
  timeoutMs = 900000
}) {
  const { url, plannerModel, visionModel } = getOllamaConfig();
  const targetModel = model || (images.length > 0 ? visionModel : plannerModel);

  // Vision messages in Ollama use raw base64 arrays without data-URI prefix
  const formattedImages = images.map((im) => {
    const rawData = typeof im === 'string' ? im : im.data || '';
    return rawData.replace(/^data:image\/[a-z]+;base64,/, '');
  });

  const userMsg = {
    role: 'user',
    content: prompt,
    ...(formattedImages.length > 0 ? { images: formattedImages } : {})
  };

  // llama3.2-vision does NOT support schema-constrained format; only pass schema for planner/text models
  const isVision = formattedImages.length > 0 || targetModel.includes('vision');
  const format = (!isVision && schema) ? sanitizeForOllamaGrammar(schema) : undefined;

  const body = {
    model: targetModel,
    messages: [userMsg],
    stream: false,
    ...(format ? { format } : {}),
    options: {
      num_ctx: numCtx,
      ...(temperature != null ? { temperature } : {})
    }
  };

  log.debug(`[Ollama] POST ${url}/api/chat model="${targetModel}" format=${format ? 'schema' : 'none'} num_ctx=${numCtx}`);

  const data = await httpPostJson(`${url}/api/chat`, body, { timeoutMs });
  const content = data?.message?.content ?? '';
  if (!content.trim()) {
    throw new Error(`Empty response from Ollama model "${targetModel}"`);
  }

  return content;
}
