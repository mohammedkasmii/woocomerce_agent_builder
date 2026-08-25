import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { log } from '../utils/logger.js';

const exec = promisify(execFile);

export function makeWooApi(wp, storeDirPath, imagePack) {
  const composeFile = join(storeDirPath, 'docker-compose.yml');

  const productImage = (index) => {
    const c = imagePack?.collections?.product ?? { seedPrefix: 'sf-prod', defaultSize: [800, 800] };
    return (imagePack?.baseUrl ?? 'https://picsum.photos/seed/{seed}/{w}/{h}')
      .replace('{seed}', `${c.seedPrefix}-${index}`)
      .replace('{w}', c.defaultSize[0])
      .replace('{h}', c.defaultSize[1]);
  };

  async function copyToVolume(localFile, remoteName) {
    await exec(
      'docker',
      ['compose', '-f', composeFile, 'cp', localFile, 'wp:/var/www/html/' + remoteName],
      { windowsHide: true }
    );
  }

  async function evalWithJsonPayload(name, payload, phpBody) {
    const localFile = join(storeDirPath, `${name}.json`);
    writeFileSync(localFile, JSON.stringify(payload));
    await copyToVolume(localFile, `sf-${name}.json`);
    const php = `
      $payload = json_decode(file_get_contents(ABSPATH . 'sf-${name}.json'), true);
      if ($payload === null) { echo json_encode(['error' => 'unparseable or missing payload ${name}']); return; }
      ${phpBody}
    `;
    try {
      return await wp.run(['eval', php]);
    } finally {
      await exec('docker', [
        'compose', '-f', composeFile, 'run', '--rm', 'wpcli',
        'sh', '-c', 'rm -f /var/www/html/sf-' + name + '.json'
      ], { windowsHide: true }).catch(() => {});
    }
  }

  async function init() {
    await wp.run(['rewrite', 'structure', '/%postname%/']);
    await wp.run(['rewrite', 'flush']);
    const active = (
      await wp.run(['plugin', 'list', '--status=active', '--field=name'])
    ).includes('woocommerce');
    if (!active) throw new Error('WooCommerce is not active; plugins phase must run first.');
    log.info('WooCommerce ready (CLI mode, no HTTP auth needed).');
  }

  async function configureGeneral({ currency, country }) {
    if (currency) await wp.optionUpdate('woocommerce_currency', String(currency));
    if (country) await wp.optionUpdate('woocommerce_default_country', String(country).toUpperCase());
    log.info(`Store config: currency=${currency}, country=${country}`);
  }

  async function configureTax({ enabled, pricesIncludeTax, ratePercent, rateName, country }) {
    await wp.optionUpdate('woocommerce_calc_taxes', enabled ? 'yes' : 'no');
    if (!enabled || !ratePercent) return;
    if (pricesIncludeTax != null) {
      await wp.optionUpdate('woocommerce_prices_include_tax', pricesIncludeTax ? 'yes' : 'no');
    }
    const php = `
      $rate = [
        'country' => '${String(country || '').toUpperCase()}',
        'state' => '',
        'rate' => '${Number(ratePercent)}',
        'name' => '${String(rateName || 'Tax').replace(/'/g, "\\'")}',
        'shipping' => 'no',
        'compound' => 'no'
      ];
      WC_Tax::_insert_tax_rate($rate);
      echo 'tax-inserted';
    `;
    const out = await wp.run(['eval', php]);
    if (!out.includes('tax-inserted')) throw new Error('Tax rate insertion failed.');
    log.info(`Tax configured at ${ratePercent}%.`);
  }

  async function configurePayments({ gateway, mode }) {
    const optionKeys = {
      cod: 'woocommerce_cod_settings',
      stripe: 'woocommerce_stripe_settings'
    };
    const optKey = optionKeys[gateway];
    if (!optKey) throw new Error(`No automation profile for gateway "${gateway}" yet.`);
    const currentRaw = await wp.run(['option', 'get', optKey, '--format=json'], ).catch(() => '');
    let settings = {};
    try {
      settings = JSON.parse(currentRaw.trim() || '{}');
      if (typeof settings !== 'object' || Array.isArray(settings)) settings = {};
    } catch {
      settings = {};
    }
    settings.enabled = 'yes';
    if (gateway !== 'cod') settings.testmode = mode === 'sandbox' ? 'yes' : 'no';
    if (gateway === 'cod') settings.title = settings.title || 'Cash on delivery';
    await wp.optionUpdate(optKey, settings, { format: 'json' });
    log.warn(`Gateway "${gateway}" set to ${mode}. Live keys happen at the human launch gate.`);
  }

  async function importProducts(products) {
    const phpBody = `
      $created = [];
      $catCache = [];
      foreach ($payload as $p) {
        if (!empty($p['sku'])) {
          $existing = wc_get_product_id_by_sku($p['sku']);
          if ($existing) { $created[] = (int) $existing; continue; }
        }
        $prod = new WC_Product_Simple();
        $prod->set_name($p['name']);
        if (!empty($p['sku'])) $prod->set_sku($p['sku']);
        $prod->set_regular_price((string) $p['price']);
        if (isset($p['salePrice']) && $p['salePrice'] !== null) $prod->set_sale_price((string) $p['salePrice']);
        $prod->set_description($p['description'] ?? '');
        $prod->set_short_description($p['shortDescription'] ?? '');
        $prod->set_status('publish');
        $prod->set_catalog_visibility('visible');
        if (isset($p['stock']) && $p['stock'] !== null) {
          $prod->set_manage_stock(true);
          $prod->set_stock_quantity((int) $p['stock']);
          $prod->set_stock_status('instock');
        }
        $catIds = [];
        foreach (($p['categories'] ?? []) as $c) {
          if (!isset($catCache[$c])) {
            $term = term_exists($c, 'product_cat');
            if (!$term || is_wp_error($term)) {
              $term = wp_insert_term($c, 'product_cat');
            }
            if (is_wp_error($term)) { $catCache[$c] = null; }
            else { $catCache[$c] = is_array($term) ? (int) $term['term_id'] : (int) $term; }
          }
          if ($catCache[$c]) $catIds[] = $catCache[$c];
        }
        if ($catIds) $prod->set_category_ids($catIds);
        $created[] = $prod->save();
      }
      echo json_encode(['created' => $created]);
    `;
    const out = await evalWithJsonPayload('products', products, phpBody);
    const start = out.indexOf('{');
    const result = JSON.parse(out.slice(start, out.lastIndexOf('}') + 1));
    if (result.error) throw new Error(`Product import failed: ${result.error}`);
    if (!result.created?.length) throw new Error('Product import produced zero products.');
    log.info(`Imported ${result.created.length} products.`);

    for (const [i, productId] of result.created.entries()) {
      const url = productImage(i + 1);
      try {
        await wp.run(['media', 'import', url, '--post_id=' + productId, '--featured_image', '--title=' + (products[i]?.name ?? 'product')]);
      } catch (err) {
        log.warn(`Featured image failed for product #${productId} (${url}): ${err.message.slice(0, 120)}`);
      }
    }

    return result.created;
  }

  async function configureShipping(zones) {
    if (!zones?.length) return;
    const phpBody = `
      $count = 0;
      foreach ($payload as $z) {
        $zone = new WC_Shipping_Zone();
        $zone->set_zone_name($z['name']);
        $zoneId = $zone->save();
        $zone = new WC_Shipping_Zone($zoneId);
        foreach (($z['countries'] ?? []) as $cc) {
          $zone->add_location(strtoupper($cc), 'country');
        }
        foreach (($z['methods'] ?? []) as $m) {
          $methodId = str_replace('-', '_', $m['type']);
          $instanceId = $zone->add_shipping_method($methodId);
          if (!$instanceId) continue;
          $settings = [];
          if ($m['type'] === 'flat-rate') {
            $settings['title'] = $m['title'] ?? 'Flat rate';
            $settings['tax_status'] = 'none';
            $settings['cost'] = (string) ($m['cost'] ?? 0);
          } elseif ($m['type'] === 'free-shipping') {
            $settings['title'] = $m['title'] ?? 'Free shipping';
            if (isset($m['minOrderForFree']) && $m['minOrderForFree'] !== null) {
              $settings['requires'] = 'min_amount';
              $settings['min_amount'] = (string) $m['minOrderForFree'];
            }
          } elseif ($m['type'] === 'local-pickup') {
            $settings['title'] = $m['title'] ?? 'Local pickup';
          }
          update_option('woocommerce_' . $methodId . '_' . $instanceId . '_settings', $settings);
          $count++;
        }
      }
      echo 'shipping-zones-ok:' . $count;
    `;
    const out = await evalWithJsonPayload('shipping', zones, phpBody);
    if (!out.includes('shipping-zones-ok')) throw new Error(`Shipping configuration failed: ${out.slice(0, 200)}`);
    const methodCount = Number(out.split(':').pop());
    log.info(`Shipping configured: ${zones.length} zone(s), ${methodCount} method(s).`);
  }

  return { init, configureGeneral, configureTax, configurePayments, importProducts, configureShipping };
}

