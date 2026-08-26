import { createInterface } from 'node:readline/promises';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { getBriefHash } from '../utils/spec-io.js';
import { log } from '../utils/logger.js';
import { ROOT } from '../utils/env.js';

const GATE_QUESTIONS = [
  { key: 'payments', question: '1. Are live payment gateway keys (e.g. Stripe) configured and tested in production mode?' },
  { key: 'taxes', question: '2. Have tax rates and calculations been reviewed by the store owner / tax professional?' },
  { key: 'legal', question: '3. Have all legal policy pages (Privacy, Terms, Refund, Shipping) been reviewed and customized?' },
  { key: 'dns', question: '4. Is the custom production domain and DNS SSL configuration ready?' },
  { key: 'visual', question: '5. Has the visual layout and branding received final merchant sign-off?' }
];

export async function runLaunchGates(storeId, storeDir, options = {}) {
  const gateFile = join(storeDir, 'launch-gate.json');
  const specFile = join(storeDir, 'storespec.json');
  const pkgFile = join(ROOT, 'package.json');
  const pkg = existsSync(pkgFile) ? JSON.parse(readFileSync(pkgFile, 'utf8')) : { version: '0.2.0' };

  // Status check mode
  if (options.status) {
    if (!existsSync(gateFile)) {
      log.info(`[PENDING] Launch gates have NOT been signed for "${storeId}".`);
      log.info(`Run "npm run gates" (or "node src/index.js gates ${storeId}") to complete the launch checklist.`);
      return { ok: false, signed: false };
    }

    const gateData = JSON.parse(readFileSync(gateFile, 'utf8'));
    log.info(`[SIGNED] Launch gates for "${storeId}" are SIGNED.`);
    log.info(`  Signed at:          ${gateData.signedAt}`);
    log.info(`  Spec Hash:          ${gateData.specHash}`);
    log.info(`  StoreForge Version: ${gateData.storeforgeVersion}`);
    log.info('  Gate checklist:');
    for (const [k, v] of Object.entries(gateData.answers || {})) {
      log.info(`    [x] ${k}: ${v ? 'yes' : 'no'}`);
    }
    return { ok: true, signed: true, gateData };
  }

  log.info(`=== StoreForge Launch Gate Checklist for "${storeId}" ===`);
  log.info('All 5 gates must be confirmed (y) to sign off for production launch.\n');

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout
  });

  const answers = {};
  const failedGates = [];

  try {
    for (const item of GATE_QUESTIONS) {
      let answer = null;
      while (answer === null) {
        const input = (await rl.question(`${item.question} (y/n): `)).trim().toLowerCase();
        if (input === 'y' || input === 'yes') {
          answer = true;
        } else if (input === 'n' || input === 'no') {
          answer = false;
        } else {
          console.log('  Please enter "y" for yes or "n" for no.');
        }
      }

      answers[item.key] = answer;
      if (!answer) {
        failedGates.push(item);
      }
    }
  } finally {
    rl.close();
  }

  if (failedGates.length > 0) {
    console.error(`\n[LAUNCH GATE REJECTED] ${failedGates.length} gate(s) not confirmed:`);
    for (const g of failedGates) {
      console.error(`  - ${g.question}`);
    }
    console.error('\nProduction launch blocked until all gates pass.');
    process.exitCode = 1;
    return { ok: false, signed: false, failedGates };
  }

  const spec = existsSync(specFile) ? JSON.parse(readFileSync(specFile, 'utf8')) : {};
  const specHash = getBriefHash(spec);

  const gateData = {
    storeId,
    signedAt: new Date().toISOString(),
    answers,
    specHash,
    storeforgeVersion: pkg.version || '0.2.0'
  };

  writeFileSync(gateFile, JSON.stringify(gateData, null, 2) + '\n', 'utf8');
  log.info(`\n[LAUNCH GATE SIGNED] All gates confirmed for "${storeId}".`);
  log.info(`Saved signature to ${gateFile}`);
  return { ok: true, signed: true, gateData };
}
