import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assertSlug } from '../utils/slug.js';

const exec = promisify(execFile);

/**
 * JSON-payload eval: spec data NEVER touches PHP source strings.
 * Payload travels as a file in the container's /tmp (outside the webroot),
 * is read + decoded in PHP, and cleanup runs in a finally — success or not.
 */
export function makeEvalPayload(storeDirPath, wp) {
  const composeFile = join(storeDirPath, 'docker-compose.yml');

  async function evalWithJsonPayload(name, payload, phpBody) {
    assertSlug(name, 'payload name');

    const localFile = join(storeDirPath, `payload-${name}.json`);
    writeFileSync(localFile, JSON.stringify(payload));
    const remote = `/tmp/sf-${name}.json`;

    await exec('docker', ['compose', '-f', composeFile, 'cp', localFile, `wp:${remote}`], {
      windowsHide: true
    });

    const php = `
      $payloadRaw = @file_get_contents('${remote}');
      @unlink('${remote}');
      $payload = json_decode((string) $payloadRaw, true);
      if (!is_array($payload)) { echo json_encode(['error' => 'missing or unparseable payload: ${name}']); return; }
      ${phpBody}
    `;

    try {
      return await wp.run(['eval', php]);
    } finally {
      await exec(
        'docker',
        ['compose', '-f', composeFile, 'exec', '-T', 'wp', 'rm', '-f', remote],
        { windowsHide: true }
      ).catch(() => {});
    }
  }

  return { evalWithJsonPayload };
}
