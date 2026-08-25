import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';

const exec = promisify(execFile);

export function makeWpCli(storeDirPath) {
  const composeFile = join(storeDirPath, 'docker-compose.yml');

  function raw(args) {
    return exec(
      'docker',
      ['compose', '-f', composeFile, 'run', '--rm', 'wpcli', 'wp', ...args],
      { windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024 }
    );
  }

  async function run(args) {
    try {
      const { stdout } = await raw(args);
      return stdout;
    } catch (err) {
      const e = new Error(`wp ${args.join(' ')} failed: ${err.stderr || err.message}`);
      e.step = `wp:${args[0]}`;
      throw e;
    }
  }

  async function tryRun(args) {
    try {
      await raw(args);
      return true;
    } catch {
      return false;
    }
  }

  async function waitForWp(timeoutMs = 180000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await tryRun(['core', 'version'])) return;
      console.log('  waiting for WordPress container...');
      await new Promise((r) => setTimeout(r, 4000));
    }
    throw new Error('WordPress did not become ready in time.');
  }

  async function coreInstall({ url, title, adminUser, adminPass, adminEmail }) {
    await run([
      'core', 'install',
      '--url=' + url,
      '--title=' + title,
      '--admin_user=' + adminUser,
      '--admin_password=' + adminPass,
      '--admin_email=' + adminEmail,
      '--skip-email'
    ]);
  }

  async function isPluginInstalled(slug) {
    return tryRun(['plugin', 'is-installed', slug]);
  }

  async function pluginInstall(slug, { activate = true } = {}) {
    if (!(await isPluginInstalled(slug))) {
      await run(['plugin', 'install', slug]);
    }
    if (activate) {
      await run(['plugin', 'activate', slug]);
    }
    return getPluginVersion(slug);
  }

  async function getPluginVersion(slug) {
    try {
      const out = await run(['plugin', 'get', slug, '--field=version']);
      return out.trim();
    } catch {
      return null;
    }
  }

  async function optionUpdate(key, value, { format = 'plaintext' } = {}) {
    const args = ['option', 'update', key];
    args.push(typeof value === 'string' ? value : JSON.stringify(value));
    if (format !== 'plaintext') args.push('--format=' + format);
    await run(args);
  }

  return { run, tryRun, waitForWp, coreInstall, pluginInstall, isPluginInstalled, getPluginVersion, optionUpdate };
}
