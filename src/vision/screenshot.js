import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

let browserPromise = null;

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = chromium.launch().catch((err) => {
      browserPromise = null;
      throw err;
    });
  }
  return browserPromise;
}

export async function closeBrowser() {
  if (browserPromise) {
    const b = await browserPromise.catch(() => null);
    if (b) await b.close().catch(() => {});
    browserPromise = null;
  }
}

export async function shoot(url, outPath, opts = {}) {
  const {
    width = 1440,
    height = 900,
    fullPage = true,
    timeoutMs = 60000,
    settleMs = 800
  } = opts;

  const browser = await getBrowser();
  const context = await browser.newContext({ viewport: { width, height } });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'networkidle', timeout: timeoutMs });
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    await page.waitForTimeout(settleMs);
    mkdirSync(dirname(outPath), { recursive: true });
    await page.screenshot({ path: outPath, fullPage });
    return outPath;
  } finally {
    await context.close().catch(() => {});
  }
}

export async function shootSet(baseUrl, outDir, storeName) {
  const desktop = join(outDir, `${storeName}-desktop.png`);
  const mobile = join(outDir, `${storeName}-mobile.png`);
  await shoot(baseUrl, desktop, { width: 1440, height: 900, fullPage: true });
  await shoot(baseUrl, mobile, { width: 390, height: 844, fullPage: true });
  return { desktop, mobile };
}
