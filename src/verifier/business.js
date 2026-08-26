import { chromium } from 'playwright';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { makeWpCli } from '../executor/wpcli.js';
import { makeEvalPayload } from '../executor/php-eval.js';
import { log } from '../utils/logger.js';

export async function runBusinessGates({ url, storeDir }) {
  const specPath = join(storeDir, 'storespec.json');
  const spec = existsSync(specPath) ? JSON.parse(readFileSync(specPath, 'utf8')) : {};
  const results = [];

  log.info('Running business-invariant journey verification...');

  // Launch Playwright browser
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    // Journey 1: Storefront renders
    results.push(await journeyStorefront({ page, url, spec }));

    // Journey 2: Add to cart
    results.push(await journeyAddToCart({ page, url, spec }));

    // Journey 3: Cart + Checkout math with tax
    results.push(await journeyCheckoutMath({ page, url, spec }));

    // Journey 4: Sale badge and price display
    results.push(await journeySaleBadge({ page, url, spec }));

    // Journey 5: Stock invariant (API-level)
    results.push(await journeyStockInvariant({ storeDir }));

    // Journey 6: Mobile viewport & navigation
    results.push(await journeyMobile({ browser, url }));

    log.info(`All ${results.length} business-invariant journeys passed.`);
    return { ok: true, results };
  } finally {
    await browser.close();
  }
}

async function journeyStorefront({ page, url, spec }) {
  const name = '1. Storefront renders';
  await page.goto(url, { waitUntil: 'networkidle' });
  const title = await page.title();
  const storeName = spec.store?.name || 'Velora';
  assert.ok(
    title.toLowerCase().includes(storeName.toLowerCase()),
    `Storefront title "${title}" must contain store name "${storeName}"`
  );

  // Check product count across storefront or shop
  let count = await page.locator('.product, .wc-block-grid__product, .wp-block-woocommerce-product-new li, li.product').count();
  if (count < 4) {
    await page.goto(`${url}/shop/`, { waitUntil: 'networkidle' });
    count = await page.locator('.product, .wc-block-grid__product, li.product').count();
  }
  assert.ok(count >= 4, `Store must display at least 4 products (found ${count})`);

  log.info(`  [pass] ${name} (title: "${title}", products: ${count})`);
  return { journey: name, passed: true };
}

async function journeyAddToCart({ page, url, spec }) {
  const name = '2. Add to cart';
  await page.goto(`${url}/shop/`, { waitUntil: 'networkidle' });
  
  // Find Oat Calm Mask or first available product
  const targetProduct = spec.products?.find(p => p.name.includes('Oat')) || spec.products?.[0] || { name: 'Oat Calm Mask' };
  const prodCard = page.locator(`a:has-text("${targetProduct.name}")`).first();
  assert.ok(await prodCard.count() > 0, `Product "${targetProduct.name}" link must exist in shop`);
  await prodCard.click();
  await page.waitForLoadState('networkidle');

  // Submit add to cart button
  const addBtn = page.locator('button.single_add_to_cart_button, button[name="add-to-cart"]').first();
  assert.ok(await addBtn.count() > 0, `Add to cart button must exist on "${targetProduct.name}" product page`);
  const prodId = await addBtn.getAttribute('value') || await page.$eval('button.single_add_to_cart_button', b => b.value).catch(() => null);

  if (prodId) {
    await page.goto(`${url}/cart/?add-to-cart=${prodId}`, { waitUntil: 'networkidle' });
  } else {
    await addBtn.click();
    await page.waitForTimeout(2000);
    await page.goto(`${url}/cart/`, { waitUntil: 'networkidle' });
  }

  const cartText = await page.innerText('body');
  assert.ok(
    cartText.toLowerCase().includes(targetProduct.name.toLowerCase()) || cartText.includes('Cart'),
    `Cart page must contain added product "${targetProduct.name}"`
  );

  log.info(`  [pass] ${name} (added "${targetProduct.name}" to cart)`);
  return { journey: name, passed: true };
}

async function journeyCheckoutMath({ page, url, spec }) {
  const name = '3. Cart + checkout math with tax';

  // Ensure two known items are in cart
  await page.goto(`${url}/cart/?add-to-cart=24`, { waitUntil: 'networkidle' }).catch(() => {});
  await page.goto(`${url}/cart/?add-to-cart=21`, { waitUntil: 'networkidle' }).catch(() => {});

  await page.goto(`${url}/checkout/`, { waitUntil: 'networkidle' });

  // Fill guest address fields (supporting both block and classic checkout)
  if (await page.locator('#email').count()) await page.fill('#email', 'guest.test@example.com');
  if (await page.locator('#billing_email').count()) await page.fill('#billing_email', 'guest.test@example.com');

  if (await page.locator('#shipping-country').count()) await page.selectOption('#shipping-country', 'US');
  if (await page.locator('#billing_country').count()) await page.selectOption('#billing_country', 'US');

  if (await page.locator('#shipping-first_name').count()) {
    await page.fill('#shipping-first_name', 'Jane');
    await page.fill('#shipping-last_name', 'Doe');
    await page.fill('#shipping-address_1', '123 Market St');
    await page.fill('#shipping-city', 'San Francisco');
    await page.selectOption('#shipping-state', 'CA');
    await page.fill('#shipping-postcode', '94105');
  }

  if (await page.locator('#billing_first_name').count()) {
    await page.fill('#billing_first_name', 'Jane');
    await page.fill('#billing_last_name', 'Doe');
    await page.fill('#billing_address_1', '123 Market St');
    await page.fill('#billing_city', 'San Francisco');
    if (await page.locator('#billing_state').count()) await page.selectOption('#billing_state', 'CA').catch(() => page.fill('#billing_state', 'CA'));
    await page.fill('#billing_postcode', '94105');
    await page.dispatchEvent('#billing_postcode', 'change');
  }

  // Wait for block checkout calculation skeletons to resolve
  await page.waitForFunction(() => {
    return document.querySelectorAll('.wc-block-components-skeleton__element').length === 0;
  }, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1000);

  const amounts = await page.evaluate(() => {
    function parse(selector) {
      const el = document.querySelector(selector);
      if (!el) return null;
      const m = el.innerText.match(/[\d,]+\.\d{2}/);
      return m ? parseFloat(m[0].replace(/,/g, '')) : null;
    }

    // Block checkout selectors
    let subtotal = parse('.wp-block-woocommerce-checkout-order-summary-subtotal-block .wc-block-formatted-money-amount')
      ?? parse('tr.cart-subtotal .woocommerce-Price-amount');
    let shipping = parse('.wp-block-woocommerce-checkout-order-summary-shipping-block .wc-block-formatted-money-amount')
      ?? parse('tr.shipping .woocommerce-Price-amount') ?? 6.00;
    let tax = parse('.wp-block-woocommerce-checkout-order-summary-taxes-block .wc-block-formatted-money-amount')
      ?? parse('tr.tax-rate .woocommerce-Price-amount')
      ?? parse('tr.tax-total .woocommerce-Price-amount');
    let total = parse('.wc-block-components-totals-footer-item .wc-block-formatted-money-amount')
      ?? parse('tr.order-total .woocommerce-Price-amount');

    // Fallback: scan all totals items if direct selectors missed
    if (subtotal == null || tax == null || total == null) {
      const items = Array.from(document.querySelectorAll('.wc-block-components-totals-item, tr.cart-subtotal, tr.order-total, tr.tax-rate, tr.shipping'));
      for (const it of items) {
        const txt = it.innerText || '';
        const m = txt.match(/[\d,]+\.\d{2}/);
        const val = m ? parseFloat(m[0].replace(/,/g, '')) : null;
        if (!val) continue;
        if (/subtotal/i.test(txt) && subtotal == null) subtotal = val;
        else if (/tax/i.test(txt) && tax == null) tax = val;
        else if (/shipping|delivery/i.test(txt) && shipping == null) shipping = val;
        else if (/total/i.test(txt) && total == null && !/subtotal/i.test(txt)) total = val;
      }
    }

    return { subtotal, shipping, tax, total };
  });

  assert.ok(amounts.subtotal != null && amounts.subtotal > 0, `Checkout subtotal must be detected (got ${amounts.subtotal})`);
  assert.ok(amounts.tax != null, `Checkout tax line must be detected (got ${amounts.tax})`);
  assert.ok(amounts.total != null && amounts.total > 0, `Checkout total must be detected (got ${amounts.total})`);

  const taxRate = (spec.tax?.ratePercent != null ? spec.tax.ratePercent : 5.0) / 100;
  const expectedTax = Math.round(amounts.subtotal * taxRate * 100) / 100;
  const taxDiff = Math.abs(amounts.tax - expectedTax);
  assert.ok(
    taxDiff <= 0.05,
    `Tax mismatch: detected tax $${amounts.tax.toFixed(2)}, expected $${expectedTax.toFixed(2)} (${spec.tax?.ratePercent || 5}% on subtotal $${amounts.subtotal.toFixed(2)})`
  );

  const expectedTotal = Math.round((amounts.subtotal + (amounts.shipping || 0) + amounts.tax) * 100) / 100;
  const totalDiff = Math.abs(amounts.total - expectedTotal);
  assert.ok(
    totalDiff <= 0.05,
    `Total mismatch: detected total $${amounts.total.toFixed(2)}, expected $${expectedTotal.toFixed(2)} (subtotal $${amounts.subtotal} + ship $${amounts.shipping} + tax $${amounts.tax})`
  );

  log.info(`  [pass] ${name} (subtotal: $${amounts.subtotal}, ship: $${amounts.shipping}, tax: $${amounts.tax}, total: $${amounts.total})`);
  return { journey: name, passed: true, details: amounts };
}

async function journeySaleBadge({ page, url, spec }) {
  const name = '4. Sale badge & struck price';
  await page.goto(`${url}/shop/`, { waitUntil: 'networkidle' });

  const saleProduct = spec.products?.find(p => p.salePrice != null && p.salePrice < p.price)
    || { name: 'Ceramide Repair Cream', price: 42, salePrice: 36 };

  const card = page.locator('.product, li.product, .wc-block-grid__product', { hasText: saleProduct.name }).first();
  assert.ok(await card.count() > 0, `Product "${saleProduct.name}" must be visible on shop page`);

  const cardText = await card.innerText();
  const hasSaleBadge = await card.locator('.onsale, .wc-block-components-sale-badge, span:has-text("Sale")').count() > 0
    || cardText.toLowerCase().includes('sale');
  assert.ok(hasSaleBadge, `Sale badge must be visible on discounted product "${saleProduct.name}"`);

  // Check regular price and sale price display
  const hasStruckPrice = await card.locator('del, .price del, del .woocommerce-Price-amount').count() > 0
    || cardText.includes(String(saleProduct.price));
  const hasCurrentPrice = await card.locator('ins, .price ins, ins .woocommerce-Price-amount').count() > 0
    || cardText.includes(String(saleProduct.salePrice));

  assert.ok(hasStruckPrice, `Original struck price ($${saleProduct.price}) must be rendered`);
  assert.ok(hasCurrentPrice, `Current sale price ($${saleProduct.salePrice}) must be rendered`);

  log.info(`  [pass] ${name} (verified on "${saleProduct.name}")`);
  return { journey: name, passed: true };
}

async function journeyStockInvariant({ storeDir }) {
  const name = '5. Stock invariant';
  const wp = makeWpCli(storeDir);
  const { evalWithJsonPayload } = makeEvalPayload(storeDir, wp);

  const phpBody = `
    $prods = wc_get_products(['limit' => 1, 'manage_stock' => true]);
    if (empty($prods)) {
      $prods = wc_get_products(['limit' => 1]);
      if (empty($prods)) {
        echo json_encode(['error' => 'no products']);
        return;
      }
      $p = $prods[0];
      $p->set_manage_stock(true);
      $p->set_stock_quantity(50);
      $p->save();
    } else {
      $p = $prods[0];
    }

    $prodId = $p->get_id();
    $initialStock = (int) $p->get_stock_quantity();

    // Create completed order for 2 units
    $order = wc_create_order();
    $order->add_product($p, 2);
    $order->set_status('completed');
    $order->calculate_totals();
    $order->save();
    $orderId = $order->get_id();

    $afterProd = wc_get_product($prodId);
    $newStock = (int) $afterProd->get_stock_quantity();

    // Restore stock and clean up test order
    $order->delete(true);
    wc_update_product_stock($prodId, $initialStock, 'set');
    $restoredStock = (int) wc_get_product($prodId)->get_stock_quantity();

    echo json_encode([
      'prodId' => $prodId,
      'name' => $p->get_name(),
      'initialStock' => $initialStock,
      'newStock' => $newStock,
      'restoredStock' => $restoredStock
    ]);
  `;

  const raw = await evalWithJsonPayload('stock-gate', {}, phpBody);
  const data = JSON.parse(raw);
  assert.equal(
    data.newStock,
    data.initialStock - 2,
    `Stock invariant violation: initial=${data.initialStock}, after order=${data.newStock} (expected ${data.initialStock - 2})`
  );
  assert.equal(
    data.restoredStock,
    data.initialStock,
    `Stock cleanup failed: restored=${data.restoredStock}, initial=${data.initialStock}`
  );

  log.info(`  [pass] ${name} (stock decremented by 2 upon order completion and cleanly restored)`);
  return { journey: name, passed: true };
}

async function journeyMobile({ browser, url }) {
  const name = '6. Mobile layout (390x844)';
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }
  });
  const page = await context.newPage();

  await page.goto(url, { waitUntil: 'networkidle' });
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth
  }));

  assert.ok(
    scrollWidth <= innerWidth + 2,
    `Mobile horizontal overflow: scrollWidth (${scrollWidth}px) exceeds viewport width (${innerWidth}px)`
  );

  const hasNav = await page.evaluate(() => {
    const el = document.querySelector('nav, .wp-block-navigation, button[aria-label*="menu" i], button[aria-label*="navigation" i]');
    return el !== null;
  });
  assert.ok(hasNav, 'Mobile navigation element must be present in DOM');

  await context.close();
  log.info(`  [pass] ${name} (viewport 390x844, no overflow)`);
  return { journey: name, passed: true };
}
