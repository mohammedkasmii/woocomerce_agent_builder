import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { assertSlug } from '../utils/slug.js';

const exec = promisify(execFile);

export function makeSnapshots(storeDirPath) {
  const composeFile = join(storeDirPath, 'docker-compose.yml');
  const snapDir = join(storeDirPath, 'snapshots');

  function ensureDir() {
    if (!existsSync(snapDir)) mkdirSync(snapDir, { recursive: true });
    return snapDir;
  }

  async function create(name) {
    assertSlug(name, 'snapshot name');
    const dir = join(ensureDir(), name);
    mkdirSync(dir, { recursive: true });

    await exec('docker', [
      'compose', '-f', composeFile, 'run', '--rm', 'wpcli', 'sh', '-c',
      `wp db export /tmp/snap-${name}.sql --add-drop-table --skip-ssl && tar -cf /tmp/content-${name}.tar -C /var/www/html wp-content`
    ], { windowsHide: true });

    await exec('docker', [
      'compose', '-f', composeFile, 'cp',
      'wp:/tmp/snap-' + name + '.sql', join(dir, 'db.sql')
    ], { windowsHide: true });
    await exec('docker', [
      'compose', '-f', composeFile, 'cp',
      'wp:/tmp/content-' + name + '.tar', join(dir, 'wp-content.tar')
    ], { windowsHide: true });

    await exec('docker', [
      'compose', '-f', composeFile, 'exec', '-T', 'wp', 'sh', '-c',
      `rm -f /tmp/snap-${name}.sql /tmp/content-${name}.tar`
    ], { windowsHide: true }).catch(() => {});

    return dir;
  }

  async function restore(name) {
    assertSlug(name, 'snapshot name');
    const dir = join(snapDir, name);
    const sqlPath = join(dir, 'db.sql');
    const tarPath = join(dir, 'wp-content.tar');
    if (!existsSync(sqlPath)) throw new Error(`Snapshot "${name}" not found (missing db.sql).`);

    // 1. Import database
    await exec('docker', [
      'compose', '-f', composeFile, 'cp', sqlPath, 'wp:/tmp/restore.sql'
    ], { windowsHide: true });
    await exec('docker', [
      'compose', '-f', composeFile, 'run', '--rm', 'wpcli',
      'sh', '-c', 'mysql -h db -u wp -pwp wordpress --skip-ssl < /tmp/restore.sql'
    ], { windowsHide: true });
    await exec('docker', [
      'compose', '-f', composeFile, 'exec', '-T', 'wp', 'rm', '-f', '/tmp/restore.sql'
    ], { windowsHide: true }).catch(() => {});

    // 2. Restore wp-content files (if tar exists)
    if (existsSync(tarPath)) {
      await exec('docker', [
        'compose', '-f', composeFile, 'cp', tarPath, 'wp:/tmp/wp-content-restore.tar'
      ], { windowsHide: true });
      await exec('docker', [
        'compose', '-f', composeFile, 'exec', '-T', 'wp',
        'sh', '-c', 'rm -rf /var/www/html/wp-content && tar -xf /tmp/wp-content-restore.tar -C /var/www/html && rm -f /tmp/wp-content-restore.tar && chown -R 33:33 /var/www/html/wp-content'
      ], { windowsHide: true });
    }

    // 3. Post-restore verification
    const { stdout: version } = await exec('docker', [
      'compose', '-f', composeFile, 'run', '--rm', 'wpcli', 'wp', 'core', 'version'
    ], { windowsHide: true });
    if (!version.trim()) throw new Error('Post-restore verification failed: wp core version returned empty.');

    const { stdout: blogname } = await exec('docker', [
      'compose', '-f', composeFile, 'run', '--rm', 'wpcli', 'wp', 'option', 'get', 'blogname'
    ], { windowsHide: true });
    if (!blogname.trim()) throw new Error('Post-restore verification failed: wp option get blogname returned empty.');

    return dir;
  }

  async function list() {
    if (!existsSync(snapDir)) return [];
    const { readdirSync } = await import('node:fs');
    return readdirSync(snapDir);
  }

  return { create, restore, list };
}
