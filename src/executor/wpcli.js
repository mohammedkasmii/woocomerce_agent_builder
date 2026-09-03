import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';

const exec = promisify(execFile);

export function makeWpCli(storeDirPath) {
  const composeFile = join(storeDirPath, 'docker-compose.yml');

  async function ensureCliRunning() {
    await exec('docker', ['compose', '-f', composeFile, 'up', '-d', 'wpcli'], {
      windowsHide: true, shell: false
    }).catch(() => {});
  }

  async function raw(args) {
    try {
      return await exec(
        'docker',
        ['compose', '-f', composeFile, 'exec', '-T', 'wpcli', 'wp', ...args],
        { windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024 }
      );
    } catch (err) {
      if (/is not running|no such container|service "wpcli" is not running/i.test(err.message)) {
        await ensureCliRunning();
        return await exec(
          'docker',
          ['compose', '-f', composeFile, 'exec', '-T', 'wpcli', 'wp', ...args],
          { windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024 }
        );
      }
      throw err;
    }
  }

  async function run(args) {
    try {
      const { stdout } = await raw(args);
      return stdout;
    } catch (err) {
      const safeArgs = args.map((a) => /--[\w-]*password=/i.test(a) ? a.replace(/=.*/, '=[REDACTED]') : a);
      const e = new Error(`wp ${safeArgs.join(' ')} failed: ${err.stderr || err.message}`);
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

  async function pluginInstall(slug, { version, activate = true } = {}) {
    const installed = await isPluginInstalled(slug);
    if (!installed) {
      const args = ['plugin', 'install', slug];
      if (version) args.push('--version=' + version);
      await run(args);
    } else if (version) {
      const current = await getPluginVersion(slug);
      if (current && current !== version) {
        await run(['plugin', 'install', slug, '--version=' + version, '--force']);
      }
    }

    if (activate) {
      await run(['plugin', 'activate', slug]);
    }

    const finalVer = await getPluginVersion(slug);
    if (version && finalVer && finalVer !== version) {
      throw new Error(`Plugin "${slug}" version drift: expected pinned version ${version}, but got ${finalVer}`);
    }
    return finalVer;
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
