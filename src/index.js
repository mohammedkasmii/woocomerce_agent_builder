import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import { loadEnv, ROOT, RUNTIME } from './utils/env.js';
import { setLevel } from './utils/logger.js';
import { brainStatus } from './brain/llm.js';
import { probeOllama, getOllamaConfig } from './brain/ollama.js';
import { geminiStatus } from './brain/gemini.js';
import { plan, validateSpec, semanticErrors } from './planner.js';
import { saveSpec, loadSpecMeta, getBriefHash } from './utils/spec-io.js';
import { up, down, storeDir, composeFile } from './executor/docker.js';
import { makeWpCli } from './executor/wpcli.js';
import { makeWooApi } from './executor/woo-api.js';
import { makeSnapshots } from './executor/snapshots.js';
import { runPhases } from './executor/phases.js';
import { lockPins } from './executor/pins.js';
import { paletteVariants } from './utils/color.js';
import { shoot } from './vision/screenshot.js';
import { reviewAndFix } from './vision/review.js';
import { moodboard, pickVariant } from './vision/moodboard.js';
import { runBusinessGates } from './verifier/business.js';
import { runLighthouseBudgets } from './verifier/lighthouse.js';
import { runLaunchGates } from './verifier/gates.js';

const exec = promisify(execFile);

function parseCliArgs(rawArgv) {
  const args = rawArgv.slice(2);
  const flags = {
    store: null,
    spec: null,
    fresh: false,
    debug: false,
    out: null,
    status: false,
    help: false
  };
  const positionals = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') {
      flags.help = true;
    } else if (a === '--debug') {
      flags.debug = true;
    } else if (a === '--fresh') {
      flags.fresh = true;
    } else if (a === '--fast') {
      flags.fast = true;
    } else if (a === '--status') {
      flags.status = true;
    } else if (a === '--store') {
      flags.store = args[++i] ?? null;
    } else if (a.startsWith('--store=')) {
      flags.store = a.slice('--store='.length);
    } else if (a === '--spec') {
      flags.spec = args[++i] ?? null;
    } else if (a.startsWith('--spec=')) {
      flags.spec = a.slice('--spec='.length);
    } else if (a === '--out') {
      flags.out = args[++i] ?? null;
    } else if (a.startsWith('--out=')) {
      flags.out = a.slice('--out='.length);
    } else if (a === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    } else if (a.startsWith('--')) {
      // ignore other unknown flags
    } else {
      positionals.push(a);
    }
  }

  const [command, ...cmdArgs] = positionals;
  return { command, cmdArgs, flags };
}

const { command, cmdArgs, flags } = parseCliArgs(process.argv);

if (flags.debug) {
  setLevel('debug');
}

async function main() {
  if (flags.help || command === 'help' || command === '--help' || command === '-h' || !command) {
    printHelp();
    return;
  }

  switch (command) {
    case 'doctor':
      return doctor();
    case 'plan':
      return cmdPlan(cmdArgs[0] ?? join(ROOT, 'samples', 'brief.sample.json'));
    case 'build':
      return cmdBuild(cmdArgs[0] ?? join(ROOT, 'samples', 'brief.sample.json'), flags);
    case 'down':
      return cmdDown(cmdArgs[0] || flags.store);
    case 'verify':
      return cmdVerify(cmdArgs[0] || flags.store, flags);
    case 'gates':
      return cmdGates(cmdArgs[0] || flags.store, flags);
    case 'screenshot':
      return cmdScreenshot(cmdArgs[0], flags.out ?? cmdArgs[1]);
    case 'review':
      return cmdReview(cmdArgs[0] || flags.store);
    case 'moodboard':
      return cmdMoodboard(cmdArgs[0] || flags.store);
    case 'pick':
      return cmdPick(cmdArgs[0], cmdArgs[1] || flags.store);
    case 'drill':
      return cmdDrill(cmdArgs[0] || flags.store);
    default:
      printHelp();
  }
}

async function doctor() {
  console.log('StoreForge doctor\n-----------------');
  let ok = true;

  const env = loadEnv();
  const brainMode = (env.STOREFORGE_BRAIN || 'auto').toLowerCase().trim();
  const ollamaCfg = getOllamaConfig();
  const ollamaProbe = await probeOllama({ timeoutMs: 2000 });
  const gemini = geminiStatus();

  console.log(`[info] Brain mode: STOREFORGE_BRAIN=${brainMode}`);

  // 1. Ollama status
  if (ollamaProbe.ok) {
    console.log(`[ok] Ollama: daemon running at ${ollamaProbe.url}`);

    const hasPlanner = ollamaProbe.models.some(
      (m) => m === ollamaCfg.plannerModel || m.startsWith(ollamaCfg.plannerModel.split(':')[0])
    );
    if (hasPlanner) {
      console.log(`[ok] Ollama planner model: ${ollamaCfg.plannerModel}`);
    } else {
      if (brainMode === 'ollama') ok = false;
      console.log(
        `[${brainMode === 'ollama' ? 'FAIL' : 'WARN'}] Ollama planner model "${ollamaCfg.plannerModel}" not found. Run: ollama pull ${ollamaCfg.plannerModel}`
      );
    }

    const hasVision = ollamaProbe.models.some(
      (m) => m === ollamaCfg.visionModel || m.startsWith(ollamaCfg.visionModel.split(':')[0])
    );
    if (hasVision) {
      console.log(`[ok] Ollama vision model: ${ollamaCfg.visionModel}`);
    } else {
      console.log(`[WARN] Ollama vision model "${ollamaCfg.visionModel}" not found. Run: ollama pull ${ollamaCfg.visionModel}`);
    }

    const totalRamGb = Math.round(os.totalmem() / (1024 ** 3));
    if (totalRamGb < 16) {
      console.log(`[advisory] Host has ${totalRamGb}GB RAM (16GB+ recommended for 14B models; use qwen2.5:7b if planning is slow)`);
    } else {
      console.log(`[ok] Host RAM: ${totalRamGb}GB`);
    }
  } else {
    if (brainMode === 'ollama') {
      ok = false;
      console.log(
        `[FAIL] Ollama daemon not reachable at ${ollamaCfg.url}. Start Ollama ('ollama serve') or set STOREFORGE_BRAIN=gemini.`
      );
    } else {
      console.log(`[info] Ollama daemon not detected at ${ollamaCfg.url} (will use cloud Gemini)`);
    }
  }

  // 2. Gemini status
  if (gemini.ok) {
    console.log(`[ok] Gemini API key found (model: ${gemini.model})`);
  } else {
    if (brainMode === 'gemini' || (brainMode === 'auto' && !ollamaProbe.ok)) {
      ok = false;
      console.log(
        '[FAIL] Gemini API key: ' +
          (gemini.reason === 'missing'
            ? '.env not found. Copy .env.example -> .env'
            : '.env still contains the placeholder. Paste your real key.') +
          '\n       Get a free key at https://aistudio.google.com/apikey'
      );
    } else {
      console.log('[info] Gemini API key not configured (Ollama active)');
    }
  }

  try {
    const { stdout } = await exec('docker', ['--version']);
    console.log(`[ok] Docker: ${stdout.trim()}`);
    await exec('docker', ['info'], { timeout: 15000 });
    console.log('[ok] Docker daemon is running');
  } catch {
    ok = false;
    console.log('[FAIL] Docker not available or daemon not running. Start Docker Desktop.');
  }

  const nodeMajor = parseInt(process.versions.node.split('.')[0], 10);
  if (nodeMajor >= 20) {
    console.log(`[ok] Node ${process.version}`);
  } else {
    ok = false;
    console.log(`[FAIL] Node ${process.version} is not supported (need >= 20). Please upgrade Node.js.`);
  }

  try {
    await import('ajv');
    console.log('[ok] ajv installed');
  } catch {
    ok = false;
    console.log('[FAIL] dependencies missing. Run: npm install');
  }

  console.log(ok ? '\nAll systems go. Try: npm run plan' : '\nFix the [FAIL] items above.');
  process.exitCode = ok ? 0 : 1;
}

async function cmdPlan(briefPath) {
  const brief = readBrief(briefPath);
  const spec = await plan(brief);
  const storeId = slugify(spec.store.name);
  const { specPath } = saveSpec(storeId, spec, brief);
  console.log(`\nStoreSpec saved to ${specPath}`);
  console.log('Review it, then run: npm run build');
  console.log(JSON.stringify(spec, null, 2));
}

async function cmdBuild(briefPath, buildFlags = {}) {
  let spec = null;

  if (buildFlags.spec) {
    const specAbs = existsSync(buildFlags.spec) ? buildFlags.spec : join(ROOT, buildFlags.spec);
    if (!existsSync(specAbs)) {
      throw new Error(`Spec file not found: ${buildFlags.spec}`);
    }
    spec = JSON.parse(readFileSync(specAbs, 'utf8'));
    const check = validateSpec(spec);
    const semErrs = check.ok ? semanticErrors(spec) : [];
    if (!check.ok || semErrs.length) {
      throw new Error(`Provided spec "${buildFlags.spec}" is invalid: ${check.errors?.join('; ') || semErrs.join('; ')}`);
    }
    console.log(`Building directly from provided StoreSpec (${specAbs}) - zero LLM tokens.`);
    const storeId = buildFlags.store || slugify(spec.store.name);
    saveSpec(storeId, spec);
  } else {
    const brief = readBrief(briefPath);
    const guessId = buildFlags.store || slugify(brief.businessName || 'store');
    const existingSpecPath = join(RUNTIME, guessId, 'storespec.json');

    if (!buildFlags.fresh && existsSync(existingSpecPath)) {
      const meta = loadSpecMeta(guessId);
      if (meta?.briefHash) {
        const currentHash = getBriefHash(brief);
        if (currentHash !== meta.briefHash) {
          console.warn('\nâš ï¸  [WARN] Brief has changed since StoreSpec was generated!');
          console.warn(`         Brief hash: ${currentHash.slice(0, 12)}... vs cached spec: ${meta.briefHash.slice(0, 12)}...`);
          console.warn('         Continuing with cached StoreSpec. To replan from updated brief, run:');
          console.warn(`         node src/index.js plan ${briefPath} (or node src/index.js build --fresh)\n`);
        }
      }

      spec = JSON.parse(readFileSync(existingSpecPath, 'utf8'));
      const check = validateSpec(spec);
      const semErrs = check.ok ? semanticErrors(spec) : [];
      if (!check.ok || semErrs.length) {
        console.error('Existing StoreSpec is invalid, regenerating...');
        if (semErrs.length) console.error('Semantic errors:', semErrs.join('; '));
        spec = null;
      } else {
        console.log(`Reusing existing validated StoreSpec (${existingSpecPath}) - zero LLM tokens.`);
      }
    } else if (buildFlags.fresh) {
      console.log(`--fresh specified: bypassing cached spec for "${guessId}", generating fresh StoreSpec...`);
    }

    if (!spec) {
      const bStatus = await brainStatus();
      if (!bStatus.ok) {
        console.error('No valid brain available. Run `npm run doctor` for instructions.');
        process.exit(1);
      }
      spec = await plan(brief);
      const storeId = slugify(spec.store.name);
      saveSpec(storeId, spec, brief);
    }
  }

  const choicePath = join(RUNTIME, slugify(spec.store.name), 'design-choice.json');
  if (existsSync(choicePath)) {
    const choice = JSON.parse(readFileSync(choicePath, 'utf8'));
    const variants = paletteVariants(spec.brand.colors);
    if (variants[choice.variant]) {
      spec = { ...spec, brand: { ...spec.brand, colors: variants[choice.variant] } };
      console.log(`Applying saved design choice: "${choice.variant}"`);
    }
  }

  const storeId = slugify(spec.store.name);
  const dir = storeDir(storeId);
  console.log(`\nBuilding store "${spec.store.name}" (${storeId})...`);

  const { port } = await up(storeId);
  const url = `http://localhost:${port}`;
  console.log(`Staging site: ${url}`);

  try {
    const wp = makeWpCli(dir);
    await wp.waitForWp();
    const adminPass = 'sf-' + randomBytes(9).toString('base64url');
    const alreadyInstalled = await wp.tryRun(['core', 'is-installed']);
    if (!alreadyInstalled) {
      await wp.coreInstall({
        url,
        title: spec.store.name,
        adminUser: 'admin',
        adminPass,
        adminEmail: 'admin@' + storeId + '.local'
      });
    } else {
      console.log('WordPress already installed; skipping core install.');
    }

    const imagePack = JSON.parse(readFileSync(join(ROOT, 'config', 'image-packs.json'), 'utf8'));
    const woo = makeWooApi(wp, dir, imagePack);
    const snapshots = makeSnapshots(dir);

    const { completed } = await runPhases({ storeId, spec, wp, woo, snapshots, url, fast: !!flags.fast });
    await lockPins(wp);
    console.log(`\nBuild complete. Phases executed: ${completed.join(', ')}`);
    console.log(`Store URL: ${url}`);
    console.log(`wp-admin: ${url}/wp-admin`);
    if (!alreadyInstalled) {
      console.log(`wp-admin login -> user: admin  password: ${adminPass}  (save this)`);
    }
    console.log('\nNEXT (human launch gates): payments live keys, taxes review, legal pages review, DNS, visual approval.');
  } catch (err) {
    console.error('\nBUILD FAILED:', err.message);
    if (err.validationErrors) console.error(JSON.stringify(err.validationErrors, null, 2));
    console.error(`Journal + snapshots kept in runtime/${storeId}/. Stack is still up; tear down with:`);
    console.error(`  node src/index.js down ${storeId}`);
    process.exitCode = 1;
  }
}

async function cmdVerify(storeIdArg, flags = {}) {
  const { id, dir } = resolveStoreId(storeIdArg);
  const composePath = composeFile(id);
  if (!existsSync(composePath)) {
    throw new Error(`Store "${id}" has no docker-compose.yml in ${dir}. Run build first.`);
  }

  const { stdout } = await exec('docker', [
    'compose', '-f', composePath, 'port', 'wp', '80'
  ], { windowsHide: true });
  const port = stdout.trim().split(':').pop() || '8084';
  const url = `http://localhost:${port}`;

  console.log(`\nVerifying staging store "${id}" at ${url}...`);

  // 1. Business invariants
  await runBusinessGates({ url, storeDir: dir });

  // 2. Lighthouse budgets (skippable with --fast for iteration loops)
  if (flags.fast) {
    console.log('Skipping Lighthouse audits (--fast).');
  } else {
    await runLighthouseBudgets({ url, storeDir: dir });
  }

  console.log(`\nAll verification gates PASSED for "${id}".`);
}

async function cmdGates(storeIdArg, flags = {}) {
  const { id, dir } = resolveStoreId(storeIdArg);
  return runLaunchGates(id, dir, flags);
}

async function cmdDown(storeIdArg) {
  const { id } = resolveStoreId(storeIdArg);
  console.log(`Tearing down Docker WP stack for "${id}"...`);
  await down(id, { keepVolumes: false });
  console.log(`Stack for "${id}" torn down.`);
}

function readBrief(p) {
  const abs = existsSync(p) ? p : join(ROOT, p);
  if (!existsSync(abs)) {
    console.error(`Brief file not found: ${p}`);
    process.exit(1);
  }
  return JSON.parse(readFileSync(abs, 'utf8'));
}

function slugify(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'store';
}

async function cmdScreenshot(url, outPath) {
  if (!url) {
    console.error('Usage: node src/index.js screenshot <url> [outfile.png]');
    process.exit(1);
  }
  const out = await shoot(url, outPath ?? 'screenshot.png');
  console.log(`Saved ${out}`);
}

function resolveStoreId(explicit) {
  if (explicit) {
    const specPath = join(RUNTIME, explicit, 'storespec.json');
    if (!existsSync(specPath)) {
      console.error(`No built store found at runtime/${explicit}/storespec.json. Run a build first.`);
      process.exit(1);
    }
    return { id: explicit, specPath, dir: join(RUNTIME, explicit) };
  }

  const candidates = [];
  if (existsSync(RUNTIME)) {
    for (const ent of readdirSync(RUNTIME, { withFileTypes: true })) {
      if (ent.isDirectory() && existsSync(join(RUNTIME, ent.name, 'storespec.json'))) {
        candidates.push(ent.name);
      }
    }
  }

  if (candidates.length === 0) {
    console.error('No built store found in runtime/. Run a build first.');
    process.exit(1);
  }

  if (candidates.length === 1) {
    const id = candidates[0];
    return { id, specPath: join(RUNTIME, id, 'storespec.json'), dir: join(RUNTIME, id) };
  }

  console.error(`Multiple stores found in runtime/: ${candidates.join(', ')}`);
  console.error('Specify a store with --store <id> or positional storeId argument.');
  process.exit(1);
}

async function cmdReview(storeIdArg) {
  const { id } = resolveStoreId(storeIdArg);
  const port = requirePort(id);
  const result = await reviewAndFix({ storeId: id, url: `http://localhost:${port}` });
  console.log(`\nScore: ${result.score}/10`);
}

async function cmdMoodboard(storeIdArg) {
  const { id } = resolveStoreId(storeIdArg);
  const port = requirePort(id);
  await moodboard({ storeId: id, url: `http://localhost:${port}` });
  console.log('\nOpen runtime/<store>/moodboard/ and compare the PNGs, then:');
  console.log('  npm run pick -- original|noir|fresh');
  console.log('  npm run build');
}

async function cmdPick(variantArg, storeIdArg) {
  if (!variantArg) {
    console.error('Usage: node src/index.js pick <original|noir|fresh> [storeId]');
    process.exit(1);
  }
  const { id } = resolveStoreId(storeIdArg);
  pickVariant(id, variantArg);
}

function requirePort(storeId) {
  try {
    const compose = readFileSync(join(RUNTIME, storeId, 'docker-compose.yml'), 'utf8');
    const m = compose.match(/-\s*"(?:127\.0\.0\.1:)?(\d+):80"/);
    if (m) return m[1];
  } catch {}
  console.error('Stack not found. Run `npm run build` first.');
  process.exit(1);
}

async function cmdDrill(storeIdArg) {
  const { id } = resolveStoreId(storeIdArg);
  const dir = storeDir(id);
  const port = requirePort(id);
  const composeFile = join(dir, 'docker-compose.yml');
  const snapshots = makeSnapshots(dir);

  console.log('DRILL: pre-flight cleanup (self-heal from interrupted runs)...');
  await exec('docker', [
    'compose', '-f', composeFile, 'exec', '-T', 'wp', 'sh', '-c',
    'rm -f /var/www/html/wp-content/themes/storeforge-theme/drill-marker.txt'
  ], { windowsHide: true }).catch(() => {});
  const preName = (await exec('docker', [
    'compose', '-f', composeFile, 'exec', '-T', 'wpcli', 'wp', 'option', 'get', 'blogname'
  ], { windowsHide: true })).stdout.trim();
  if (preName === 'DRILL-MUTATED') {
    const specPath = join(dir, 'storespec.json');
    const storeName = existsSync(specPath)
      ? (JSON.parse(readFileSync(specPath, 'utf8').replace(/^\uFEFF/, '')).store?.name ?? 'Store')
      : 'Store';
    await exec('docker', [
      'compose', '-f', composeFile, 'exec', '-T', 'wpcli',
      'wp', 'option', 'update', 'blogname', storeName
    ], { windowsHide: true });
    console.log(`  healed blogname from interrupted drill -> "${storeName}"`);
  }

  console.log('DRILL: creating baseline snapshot...');
  await snapshots.create('drill-baseline');

  const { stdout: originalName } = await exec('docker', [
    'compose', '-f', composeFile, 'exec', '-T', 'wpcli', 'wp', 'option', 'get', 'blogname'
  ], { windowsHide: true });
  const origBlogname = originalName.trim();
  console.log(`  original blogname: "${origBlogname}"`);

  console.log('DRILL: mutating store...');
  await exec('docker', [
    'compose', '-f', composeFile, 'exec', '-T', 'wpcli', 'wp', 'option', 'update', 'blogname', 'DRILL-MUTATED'
  ], { windowsHide: true });
  await exec('docker', [
    'compose', '-f', composeFile, 'exec', '-T', 'wp', 'sh', '-c',
    'echo drill > /var/www/html/wp-content/themes/storeforge-theme/drill-marker.txt'
  ], { windowsHide: true });
  console.log('  blogname mutated to DRILL-MUTATED; marker file created.');

  console.log('DRILL: restoring baseline...');
  await snapshots.restore('drill-baseline');

  console.log('DRILL: verifying...');
  const { stdout: restoredName } = await exec('docker', [
    'compose', '-f', composeFile, 'exec', '-T', 'wpcli', 'wp', 'option', 'get', 'blogname'
  ], { windowsHide: true });
  if (restoredName.trim() !== origBlogname) {
    throw new Error(`DRILL FAILED: blogname is "${restoredName.trim()}", expected "${origBlogname}"`);
  }

  const markerCheck = await exec('docker', [
    'compose', '-f', composeFile, 'exec', '-T', 'wp', 'sh', '-c',
    'test -f /var/www/html/wp-content/themes/storeforge-theme/drill-marker.txt && echo EXISTS || echo ABSENT'
  ], { windowsHide: true });
  if (markerCheck.stdout.trim() === 'EXISTS') {
    throw new Error('DRILL FAILED: marker file still present after restore');
  }

  const res = await fetch(`http://localhost:${port}`);
  if (!res.ok) {
    throw new Error(`DRILL FAILED: homepage returned ${res.status}`);
  }

  console.log('\nDRILL PASSED');
}

function printHelp() {
  console.log(`StoreForge v0.2 â€” autonomous WooCommerce store builder

Commands:
  node src/index.js doctor                   check environment + API key
  node src/index.js plan [brief.json]        generate StoreSpec from a merchant brief
  node src/index.js build [brief.json]       plan + provision + execute all phases (--fresh, --store <id>)
  node src/index.js verify [storeId]         run business journeys + Lighthouse budgets
  node src/index.js gates [storeId]          interactive launch checklist (--status)
  node src/index.js down [storeId]           tear down Docker containers and volumes
  node src/index.js drill [storeId]          snapshot â†’ mutate â†’ restore â†’ assert (restore drill)
  node src/index.js screenshot <url> [out]   capture full-page screenshot (--out <path>)
  node src/index.js review [storeId]         vision critique + bounded auto-fixes (uses Gemini)
  node src/index.js moodboard [storeId]      render 3 design directions as PNGs (no LLM)
  node src/index.js pick <variant> [storeId] pick design choice (original|noir|fresh)

Flags:
  --store <id>    specify store ID
  --fresh         force regeneration of StoreSpec on build
  --status        check launch gate signature status (for "gates")
  --debug         enable verbose debug logging
  --out <path>    specify screenshot output path

npm shortcuts: npm run doctor | plan | build | verify | gates | down | drill | review | moodboard | pick -- noir`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
