import lighthouse from 'lighthouse';
import * as chromeLauncher from 'chrome-launcher';
import { chromium } from 'playwright';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { log } from '../utils/logger.js';
import { ROOT } from '../utils/env.js';

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export async function runLighthouseBudgets({ url, storeDir }) {
  const budgetConfigPath = join(ROOT, 'config', 'verify-budgets.json');
  const budgetConfig = existsSync(budgetConfigPath)
    ? JSON.parse(readFileSync(budgetConfigPath, 'utf8'))
    : {
        pages: {
          home: { performance: 65, accessibility: 90 },
          product: { performance: 70, accessibility: 90 }
        }
      };

  const runsPerTarget = budgetConfig.runsPerTarget || 3;
  const chromePath = chromium.executablePath();

  const targets = [
    { key: 'home', name: 'Homepage', path: '/' },
    { key: 'product', name: 'Product Page', path: '/product/ceramide-repair-cream/' }
  ];

  log.info(`Running Lighthouse audits (${runsPerTarget} runs per page, taking medians)...`);

  const results = {};

  for (const target of targets) {
    const targetUrl = new URL(target.path, url).toString();
    const perfScores = [];
    const a11yScores = [];

    for (let i = 1; i <= runsPerTarget; i++) {
      const chrome = await chromeLauncher.launch({
        chromePath,
        chromeFlags: ['--headless', '--disable-gpu', '--no-sandbox']
      });

      try {
        const res = await lighthouse(targetUrl, {
          port: chrome.port,
          output: 'json',
          logLevel: 'error',
          onlyCategories: ['performance', 'accessibility']
        });

        const perf = Math.round((res.lhr.categories.performance?.score || 0) * 100);
        const a11y = Math.round((res.lhr.categories.accessibility?.score || 0) * 100);
        perfScores.push(perf);
        a11yScores.push(a11y);
      } finally {
        try { await chrome.kill(); } catch {}
      }
    }

    const perfMedian = median(perfScores);
    const a11yMedian = median(a11yScores);
    const perfBudget = budgetConfig.pages?.[target.key]?.performance ?? 65;
    const a11yBudget = budgetConfig.pages?.[target.key]?.accessibility ?? 90;

    results[target.key] = {
      name: target.name,
      url: targetUrl,
      performance: { median: perfMedian, samples: perfScores, budget: perfBudget },
      accessibility: { median: a11yMedian, samples: a11yScores, budget: a11yBudget }
    };
  }

  // Print budget summary table
  log.info('------------------------------------------------------------');
  log.info('Lighthouse Budget Summary (Medians vs Budget):');
  for (const [key, res] of Object.entries(results)) {
    const pStatus = res.performance.median >= res.performance.budget ? 'PASS' : 'FAIL';
    const aStatus = res.accessibility.median >= res.accessibility.budget ? 'PASS' : 'FAIL';
    log.info(`  ${res.name.padEnd(16)} Performance: ${String(res.performance.median).padStart(3)} (budget >= ${res.performance.budget}) [${pStatus}]`);
    log.info(`  ${''.padEnd(16)} Accessibility: ${String(res.accessibility.median).padStart(3)} (budget >= ${res.accessibility.budget}) [${aStatus}]`);
  }
  log.info('------------------------------------------------------------');

  // Enforce gates
  for (const [key, res] of Object.entries(results)) {
    assert.ok(
      res.performance.median >= res.performance.budget,
      `Lighthouse performance budget failed on ${res.name}: median ${res.performance.median} < budget ${res.performance.budget}`
    );
    assert.ok(
      res.accessibility.median >= res.accessibility.budget,
      `Lighthouse accessibility budget failed on ${res.name}: median ${res.accessibility.median} < budget ${res.accessibility.budget}`
    );
  }

  return { ok: true, results };
}
