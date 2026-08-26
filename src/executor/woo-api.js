import { log } from '../utils/logger.js';
import { makeEvalPayload } from './php-eval.js';

const GATEWAY_OPTION_KEYS = {
  cod: 'woocommerce_cod_settings',
  stripe: 'woocommerce_stripe_settings'
};

export function makeWooApi(wp, storeDirPath, imagePack) {
  const { evalWithJsonPayload } = makeEvalPayload(storeDirPath, wp);

  const productImage = (index) => {
    const c = imagePack?.collections?.product ?? { seedPrefix: 'sf-prod', defaultSize: [800, 800] };
    return (imagePack?.baseUrl ?? 'https://picsum.photos/seed/{seed}/{w}/{h}')
      .replace('{seed}', `${c.seedPrefix}-${index}`)
      .replace('{w}', c.defaultSize[0])
      .replace('{h}', c.defaultSize[1]);
  };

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

  // FIX-011: Idempotent tax configuration (update if country+name exists, insert if new)
  async function configureTax({ enabled, pricesIncludeTax, ratePercent, rateName, country }) {
    await wp.optionUpdate('woocommerce_calc_taxes', enabled ? 'yes' : 'no');
    if (!enabled || !ratePercent) return;
    if (pricesIncludeTax != null) {
      await wp.optionUpdate('woocommerce_prices_include_tax', pricesIncludeTax ? 'yes' : 'no');
    }
    const phpBody = `
      global $wpdb;
      $countryCode = substr(strtoupper((string) ($payload['country'] ?? '')), 0, 2);
      $name = (string) ($payload['name'] ?? 'Tax');
      $rateVal = (float) ($payload['rate'] ?? 0);

      $table = $wpdb->prefix . 'woocommerce_tax_rates';
      $existingId = $wpdb->get_var($wpdb->prepare(
        "SELECT tax_rate_id FROM {$table} WHERE tax_rate_country = %s AND tax_rate_name = %s LIMIT 1",
        $countryCode,
        $name
      ));

      $rate = [
        'tax_rate_country' => $countryCode,
        'tax_rate_state' => '',
        'tax_rate' => (string) $rateVal,
        'tax_rate_name' => $name,
        'tax_rate_priority' => 1,
        'tax_rate_compound' => 0,
        'tax_rate_shipping' => 0,
        'tax_rate_order' => 0,
        'tax_rate_class' => ''
      ];

      if ($existingId) {
        WC_Tax::_update_tax_rate((int) $existingId, $rate);
        echo 'tax-reconciled:updated:' . $existingId;
      } else {
        $inserted = WC_Tax::_insert_tax_rate($rate);
        echo 'tax-reconciled:inserted:' . $inserted;
      }
    `;
    const out = await evalWithJsonPayload(
      'tax',
      { country, rate: ratePercent, name: rateName || 'Tax' },
      phpBody
    );
    if (!out.includes('tax-reconciled:')) throw new Error(`Tax rate insertion/update failed: ${out.slice(0, 200)}`);
    log.info(`Tax configured at ${ratePercent}% (${out.includes('updated') ? 'updated existing' : 'created'}).`);
  }

  async function configurePayments({ gateway, mode }) {
    const optKey = GATEWAY_OPTION_KEYS[gateway];
    if (!optKey) throw new Error(`No automation profile for gateway "${gateway}" yet.`);
    const currentRaw = await wp.run(['option', 'get', optKey, '--format=json']).catch(() => '');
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

  // FIX-011: Idempotent product import (create or update, conditional image sideload)
  async function importProducts(products) {
    const phpBody = `
      $created = 0;
      $updated = 0;
      $catCache = [];
      $items = [];

      foreach ($payload as $p) {
        $sku = !empty($p['sku']) ? (string) $p['sku'] : sanitize_title($p['name']);
        $existingId = $sku ? wc_get_product_id_by_sku($sku) : 0;
        if (!$existingId) {
          $found = get_page_by_path(sanitize_title($p['name']), OBJECT, 'product');
          if ($found) $existingId = $found->ID;
        }
        if ($existingId) {
          $prod = wc_get_product($existingId);
          if (!$prod) { $prod = new WC_Product_Simple(); $created++; }
          else { $updated++; }
        } else {
          $prod = new WC_Product_Simple();
          $created++;
        }

        $prod->set_name((string) $p['name']);
        $prod->set_sku($sku);
        $prod->set_regular_price((string) (float) $p['price']);
        if (isset($p['salePrice']) && $p['salePrice'] !== null) {
          $prod->set_sale_price((string) (float) $p['salePrice']);
        } else {
          $prod->set_sale_price('');
        }
        $prod->set_description((string) ($p['description'] ?? ''));
        $prod->set_short_description((string) ($p['shortDescription'] ?? ''));
        $prod->set_status('publish');
        $prod->set_catalog_visibility('visible');
        if (isset($p['stock']) && $p['stock'] !== null) {
          $prod->set_manage_stock(true);
          $prod->set_stock_quantity((int) $p['stock']);
          $prod->set_stock_status('instock');
        }
        $catIds = [];
        foreach (($p['categories'] ?? []) as $c) {
          $c = (string) $c;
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
        $savedId = $prod->save();
        $hasImage = (bool) $prod->get_image_id();

        $items[] = [
          'id' => (int) $savedId,
          'needsImage' => !$hasImage
        ];
      }
      echo json_encode(['created' => $created, 'updated' => $updated, 'items' => $items]);
    `;
    const out = await evalWithJsonPayload('products', products, phpBody);
    const start = out.indexOf('{');
    const result = JSON.parse(out.slice(start, out.lastIndexOf('}') + 1));
    if (result.error) throw new Error(`Product import failed: ${result.error}`);
    if (!result.items?.length) throw new Error('Product import produced zero products.');

    log.info(`Products reconciled: ${result.created} created, ${result.updated} updated (${result.items.length} total).`);

    for (const [i, item] of result.items.entries()) {
      if (item.needsImage) {
        const url = productImage(i + 1);
        try {
          await wp.run([
            'media', 'import', url,
            '--post_id=' + item.id,
            '--featured_image',
            '--user=1',
            '--title=' + (products[i]?.name ?? 'product')
          ]);
        } catch (err) {
          log.warn(`Featured image failed for product #${item.id} (${url}): ${err.message.slice(0, 120)}`);
        }
      }
    }

    return result.items.map((it) => it.id);
  }

  // FIX-011: Idempotent shipping zone configuration (re-use zone by name, reset methods/locations)
  async function configureShipping(zones) {
    if (!zones?.length) return;
    const phpBody = `
      $count = 0;
      $existingZones = WC_Shipping_Zones::get_zones();
      $zoneMap = [];
      foreach ($existingZones as $ez) {
        $zoneMap[$ez['zone_name']] = (int) $ez['zone_id'];
      }

      foreach ($payload as $z) {
        $zoneName = (string) $z['name'];
        if (isset($zoneMap[$zoneName])) {
          $zoneId = $zoneMap[$zoneName];
          $zone = new WC_Shipping_Zone($zoneId);
          $zone->set_locations([]);
          foreach ($zone->get_shipping_methods() as $m) {
            $zone->delete_shipping_method($m->instance_id);
          }
        } else {
          $zone = new WC_Shipping_Zone();
          $zone->set_zone_name($zoneName);
          $zoneId = $zone->save();
          $zone = new WC_Shipping_Zone($zoneId);
        }

        foreach (($z['countries'] ?? []) as $cc) {
          $zone->add_location(strtoupper((string) $cc), 'country');
        }
        foreach (($z['methods'] ?? []) as $m) {
          $methodId = str_replace('-', '_', (string) $m['type']);
          $instanceId = $zone->add_shipping_method($methodId);
          if (!$instanceId) continue;
          $settings = [];
          if ($m['type'] === 'flat-rate') {
            $settings['title'] = (string) ($m['title'] ?? 'Flat rate');
            $settings['tax_status'] = 'none';
            $settings['cost'] = (string) (float) ($m['cost'] ?? 0);
          } elseif ($m['type'] === 'free-shipping') {
            $settings['title'] = (string) ($m['title'] ?? 'Free shipping');
            if (isset($m['minOrderForFree']) && $m['minOrderForFree'] !== null) {
              $settings['requires'] = 'min_amount';
              $settings['min_amount'] = (string) (float) $m['minOrderForFree'];
            }
          } elseif ($m['type'] === 'local-pickup') {
            $settings['title'] = (string) ($m['title'] ?? 'Local pickup');
          }
          update_option('woocommerce_' . $methodId . '_' . $instanceId . '_settings', $settings);
          $count++;
        }
        $zone->save();
      }
      echo 'shipping-zones-ok:' . $count;
    `;
    const out = await evalWithJsonPayload('shipping', zones, phpBody);
    if (!out.includes('shipping-zones-ok')) throw new Error(`Shipping configuration failed: ${out.slice(0, 200)}`);
    const methodCount = Number(out.split(':').pop());
    log.info(`Shipping configured: ${zones.length} zone(s), ${methodCount} method(s).`);
  }

  return {
    init,
    configureGeneral,
    configureTax,
    configurePayments,
    importProducts,
    configureShipping
  };
}
