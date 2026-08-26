import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const RUNTIME = join(ROOT, 'runtime');

const ENV_PATH = join(ROOT, '.env');

let cached = null;

export function loadEnv() {
  if (cached) return cached;
  const out = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('GEMINI_') || k.startsWith('STOREFORGE_') || k.startsWith('OLLAMA_')) out[k] = v;
  }
  if (existsSync(ENV_PATH)) {
    for (const line of readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
      if (line.trim().startsWith('#')) continue;
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !(m[1] in out)) {
        out[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
  }
  cached = out;
  return out;
}

export function getGeminiKey() {
  return loadEnv().GEMINI_API_KEY || '';
}
