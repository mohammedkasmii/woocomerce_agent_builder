import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { loadEnv, ROOT, RUNTIME } from './utils/env.js';
import { brainStatus } from './brain/llm.js';
import { plan, validateSpec } from './planner.js';
import { up, down, storeDir } from './executor/docker.js';
import { makeWpCli } from './executor/wpcli.js';
import { makeWooApi } from './executor/woo-api.js';
import { makeSnapshots } from './executor/snapshots.js';
import { runPhases } from './executor/phases.js';
import { shoot } from './vision/screenshot.js';
import { reviewAndFix } from './vision/review.js';
import { moodboard, pickVariant } from './vision/moodboard.js';

const exec = promisify(execFile);

const [, , command, arg, arg2] = process.argv;

async function main() {
  switch (command) {
    case 'doctor':
      return doctor();
    case 'plan':
      return cmdPlan(arg ?? join(ROOT, 'samples', 'brief.sample.json'));
    case 'build':
      return cmdBuild(arg ?? join(ROOT, 'samples', 'brief.sample.json'));
    case 'screenshot':
      return cmdScreenshot(arg, arg2);
    case 'review':
      return cmdReview(arg);
    case 'moodboard':
      return cmdMoodboard(arg);
    case 'pick':
      return cmdPick(arg, arg2);
    default:
      printHelp();
  }
}

async function doctor() {
  console.log('StoreForge doctor\n-----------------');
  let ok = true;

  const env = loadEnv();
  const key = brainStatus();
  if (key.ok) {
    console.log(`[ok] Gemini API key found (model: ${key.model})`);
  } else {
    ok = false;
    console.log('[FAIL] Gemini API key: ' +
      (key.reason === 'missing'
        ? '.env not found. Copy .env.example -> .env'
        : '.env still contains the placeholder. Paste your real key.') +
      '\n       Get a free key at https://aistudio.google.com/apikey');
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

  try {
    const { stdout } = await exec('node', ['--version']);
    console.log(`[ok] Node ${stdout.trim()}`);
  } catch {
    ok = false;
    console.log('[FAIL] Node.js missing (need >= 18)');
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
  const outPath = join(RUNTIME, slugify(spec.store.name), 'storespec.json');
  const { writeFileSync, mkdirSync } = await import('node:fs');
  mkdirSync(join(outPath, '..'), { recursive: true });
  writeFileSync(outPath, JSON.stringify(spec, null, 2));
  console.log(`\nStoreSpec saved to ${outPath}`);
  console.log('Review it, then run: npm run build');
  console.log(JSON.stringify(spec, null, 2));
}

async function cmdBuild(briefPath) {
  const brief = readBrief(briefPath);

  const guessId = slugify(brief.businessName || 'store');
  const existingSpecPath = join(RUNTIME, guessId, 'storespec.json');
  let spec;

  if (existsSync(existingSpecPath)) {
    spec = JSON.parse(readFileSync(existingSpecPath, 'utf8'));
    const check = validateSpec(spec);
    if (!check.ok) {
      console.error('Existing StoreSpec is invalid, regenerating...');
      spec = null;
    } else {
      console.log(`Reusing existing validated StoreSpec (${existingSpecPath}) - zero LLM tokens.`);
    }
  }

  if (!spec) {
    if (!brainStatus().ok) {
      console.error('No valid GEMINI_API_KEY. Run `npm run doctor` for instructions.');
      process.exit(1);
    }
    spec = await plan(brief);
  }

  const choicePath = join(RUNTIME, slugify(spec.store.name), 'design-choice.json');
  if (existsSync(choicePath)) {
    const { paletteVariants } = await import('./utils/color.js');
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
    const adminPass = 'storeforge-' + Math.random().toString(36).slice(2, 10);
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

    const { completed } = await runPhases({ storeId, spec, wp, woo, snapshots });
    const { lockPins } = await import('./executor/pins.js');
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
    console.error(`  docker compose -f runtime/${storeId}/docker-compose.yml down`);
    process.exitCode = 1;
  }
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
  const id = explicit || 'velora-skincare';
  const specPath = join(RUNTIME, id, 'storespec.json');
  if (!existsSync(specPath)) {
    console.error(`No built store found at runtime/${id}/storespec.json. Run a build first.`);
    process.exit(1);
  }
  return { id, specPath };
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

async function cmdPick(storeIdArg, variant) {
  const { id } = resolveStoreId(storeIdArg);
  pickVariant(id, variant);
}

function requirePort(storeId) {
  try {
    const compose = readFileSync(join(RUNTIME, storeId, 'docker-compose.yml'), 'utf8');
    const m = compose.match(/-\s*"(\d+):80"/);
    if (m) return m[1];
  } catch {}
  console.error('Stack not found. Run `npm run build` first.');
  process.exit(1);
}

function printHelp() {
  console.log(`StoreForge v0.2 — autonomous WooCommerce store builder

Commands:
  node src/index.js doctor              check environment + API key
  node src/index.js plan [brief.json]   generate StoreSpec from a merchant brief
  node src/index.js build [brief.json]  plan + provision + execute all phases
  node src/index.js screenshot <url> [out.png]
  node src/index.js review [storeId]    vision critique + bounded auto-fixes (uses Gemini)
  node src/index.js moodboard [storeId] render 3 design directions as PNGs (no LLM)
  node src/index.js pick <original|noir|fresh> [storeId]

npm shortcuts: npm run doctor | plan | build | review | moodboard | pick -- noir`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
