import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT } from '../utils/env.js';
import { log } from '../utils/logger.js';

const exec = promisify(execFile);

const ALLOWLIST_PATH = join(ROOT, 'config', 'allowlist.json');
const LOCK_PATH = join(ROOT, 'config', 'allowlist.lock.json');

export async function lockPins(wp) {
  const data = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8'));

  const plugins = [];
  for (const entry of data.plugins ?? []) {
    const installedVersion = await wp.getPluginVersion(entry.slug);
    plugins.push({
      slug: entry.slug,
      pinnedVersion: entry.pin,
      installedVersion: installedVersion || 'not-installed',
      status: installedVersion === entry.pin ? 'matched' : (installedVersion ? 'drift' : 'missing')
    });
  }

  const themes = [];
  try {
    const tt5Version = (await wp.run(['theme', 'get', 'twentytwentyfive', '--field=version'])).trim();
    themes.push({
      slug: 'twentytwentyfive',
      installedVersion: tt5Version
    });
  } catch {
    themes.push({
      slug: 'twentytwentyfive',
      installedVersion: 'unknown'
    });
  }

  const docker = {};
  for (const image of ['wordpress:php8.2-apache', 'mariadb:10.11', 'wordpress:cli-php8.2']) {
    try {
      const { stdout } = await exec('docker', ['image', 'inspect', image, '--format', '{{json .RepoDigests}}'], { windowsHide: true });
      const digests = JSON.parse(stdout.trim() || '[]');
      docker[image] = digests?.[0] || 'present';
    } catch {
      docker[image] = 'present';
    }
  }

  const lockContent = {
    $comment: 'Machine-generated lockfile recording tested versions and image digests. Source policy lives in config/allowlist.json.',
    generatedAt: new Date().toISOString(),
    plugins,
    themes,
    docker
  };

  writeFileSync(LOCK_PATH, JSON.stringify(lockContent, null, 2) + '\n');
  log.info('Allowlist lockfile updated at config/allowlist.lock.json.');
  return lockContent;
}
