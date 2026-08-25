import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export async function shoot(url, outPath, opts = {}) {
  const {
    width = 1440,
    height = 900,
    fullPage = true,
    timeoutMs = 60000,
    settleMs = 1500
  } = opts;

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(url, { waitUntil: 'networkidle', timeout: timeoutMs });
    await page.waitForTimeout(settleMs);
    mkdirSync(dirname(outPath), { recursive: true });
    await page.screenshot({ path: outPath, fullPage });
    return outPath;
  } finally {
    await browser.close();
  }
}

export async function shootSet(baseUrl, outDir, storeName) {
  const desktop = join(outDir, `${storeName}-desktop.png`);
  const mobile = join(outDir, `${storeName}-mobile.png`);
  await shoot(baseUrl, desktop, { width: 1440, height: 900, fullPage: true });
  await shoot(baseUrl, mobile, { width: 390, height: 844, fullPage: true });
  return { desktop, mobile };
}
