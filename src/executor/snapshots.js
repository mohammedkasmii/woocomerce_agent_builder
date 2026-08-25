import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const exec = promisify(execFile);

export function makeSnapshots(storeDirPath) {
  const composeFile = join(storeDirPath, 'docker-compose.yml');
  const snapDir = join(storeDirPath, 'snapshots');

  function ensureDir() {
    if (!existsSync(snapDir)) mkdirSync(snapDir, { recursive: true });
    return snapDir;
  }

  async function create(name) {
    const dir = join(ensureDir(), name);
    mkdirSync(dir, { recursive: true });

    await exec('docker', [
      'compose', '-f', composeFile, 'run', '--rm', 'wpcli', 'sh', '-c',
      `wp db export /var/www/html/snap-${name}.sql --add-drop-table --skip-ssl && tar -cf /var/www/html/content-${name}.tar -C /var/www/html wp-content`
    ], { windowsHide: true });

    await exec('docker', [
      'compose', '-f', composeFile, 'cp',
      'wp:/var/www/html/snap-' + name + '.sql', join(dir, 'db.sql')
    ], { windowsHide: true });
    await exec('docker', [
      'compose', '-f', composeFile, 'cp',
      'wp:/var/www/html/content-' + name + '.tar', join(dir, 'wp-content.tar')
    ], { windowsHide: true });

    return dir;
  }

  async function restore(name) {
    const dir = join(snapDir, name);
    const sqlPath = join(dir, 'db.sql');
    if (!existsSync(sqlPath)) throw new Error(`Snapshot "${name}" not found.`);

    await exec('docker', [
      'compose', '-f', composeFile, 'cp', sqlPath, 'wp:/var/www/html/restore.sql'
    ], { windowsHide: true });
    await exec('docker', [
      'compose', '-f', composeFile, 'run', '--rm', 'wpcli',
      'sh', '-c', 'wp db import /var/www/html/restore.sql --skip-ssl && rm /var/www/html/restore.sql'
    ], { windowsHide: true });
    return dir;
  }

  async function list() {
    if (!existsSync(snapDir)) return [];
    const { readdirSync } = await import('node:fs');
    return readdirSync(snapDir);
  }

  return { create, restore, list };
}
