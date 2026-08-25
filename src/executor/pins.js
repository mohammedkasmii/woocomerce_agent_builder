import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../utils/env.js';
import { log } from '../utils/logger.js';

const ALLOWLIST_PATH = join(ROOT, 'config', 'allowlist.json');

export async function lockPins(wp) {
  const data = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8'));
  let changed = false;

  for (const entry of data.plugins) {
    const version = await wp.getPluginVersion(entry.slug);
    if (!version) {
      log.warn(`Pin check: ${entry.slug} not installed, keeping pin "${entry.pin}"`);
      continue;
    }
    if (entry.pin !== version) {
      entry.pin = version;
      entry.pinnedAt = new Date().toISOString().slice(0, 10);
      changed = true;
    }
  }

  if (changed) {
    writeFileSync(ALLOWLIST_PATH, JSON.stringify(data, null, 2) + '\n');
    log.info('Allowlist pins locked to tested versions.');
  } else {
    log.info('Allowlist pins already current.');
  }
  return changed;
}
