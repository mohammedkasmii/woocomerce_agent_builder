import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { RUNTIME } from './env.js';

export function getBriefHash(brief) {
  if (!brief) return '';
  const canonical = typeof brief === 'string' ? brief : JSON.stringify(brief);
  return createHash('sha256').update(canonical).digest('hex');
}

export function saveSpec(storeId, spec, brief) {
  const storeDirPath = join(RUNTIME, storeId);
  mkdirSync(storeDirPath, { recursive: true });

  const specPath = join(storeDirPath, 'storespec.json');
  writeFileSync(specPath, JSON.stringify(spec, null, 2));

  let metaPath = null;
  if (brief) {
    metaPath = join(storeDirPath, 'meta.json');
    const meta = {
      storeId,
      briefHash: getBriefHash(brief),
      generatedAt: new Date().toISOString()
    };
    writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  }

  return { specPath, metaPath };
}

export function loadSpecMeta(storeId) {
  const metaPath = join(RUNTIME, storeId, 'meta.json');
  if (!existsSync(metaPath)) return null;
  try {
    return JSON.parse(readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}
