import Ajv from 'ajv';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './utils/env.js';
import { llm } from './brain/llm.js';
import { plannerPrompt, repairPrompt } from './brain/prompts.js';
import { log } from './utils/logger.js';

const SCHEMA_PATH = join(ROOT, 'spec', 'storespec.schema.json');
const ALLOWLIST_PATH = join(ROOT, 'config', 'allowlist.json');
const MAX_REPAIR_ROUNDS = 2;

function loadSchema() {
  return JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
}

export function loadAllowlistSlugs() {
  const raw = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8'));
  return raw.plugins.map((p) => p.slug);
}

export function validateSpec(spec) {
  const ajv = new Ajv({ allErrors: true });
  const validate = ajv.compile(loadSchema());
  const ok = validate(spec);
  return { ok, errors: ok ? [] : ajv.errorsText(validate.errors, { separator: '; ' }), raw: ok ? [] : validate.errors };
}

export function schemaSummary() {
  const patterns = [
    'hero-split', 'hero-centered', 'product-grid-3', 'category-tiles',
    'testimonial-row', 'faq-accordion', 'rich-text', 'cta-banner', 'footer-rich'
  ];
  return JSON.stringify(
    {
      required: ['store', 'brand', 'pages', 'products', 'plugins', 'payments'],
      store: '{name, tagline?, currency(ISO3 like "USD"), locale, country(ISO2 UPPERCASE like "US")}',
      brand: '{colors:{primary,secondary,background,text all "#rrggbb"}, fontHeading?, fontBody?, tone?}',
      pages: '[{title, sections:[{pattern(' + patterns.join('|') + '), heading?, body?, ctaLabel?, data?}]}]',
      products: '[{name, price(number), salePrice?(number), stock?(int), categories?[string], description?, shortDescription?}]',
      shippingZones: '[{name, countries[ISO2 UPPERCASE], methods:[{type(flat-rate|free-shipping|local-pickup), title?, cost?, minOrderForFree?}]}]',
      tax: '{enabled?, pricesIncludeTax?, ratePercent?, rateName?}',
      payments: '{gateway(stripe|paypal|cod), mode("sandbox")}',
      plugins: 'array whose every item is one of [' + loadAllowlistSlugs().join(', ') + ']',
      seo: '{metaTitle?, metaDescription?}',
      legal: '{policyPages[]}'
    },
    null,
    2
  );
}

export async function plan(brief) {
  log.info('Planner: generating StoreSpec from brief...');
  const allowlist = loadAllowlistSlugs();

  let specText = await llm(plannerPrompt(brief, allowlist, schemaSummary()), { json: true, temperature: 0.4 });
  let spec = safeParse(specText);
  if (!spec) throw new Error('Planner returned unparseable JSON.');

  let check = validateSpec(spec);

  for (let round = 1; !check.ok && round <= MAX_REPAIR_ROUNDS; round++) {
    log.warn(`Spec invalid (round ${round}): ${check.errors}`);
    specText = await llm(
      repairPrompt(JSON.stringify(spec, null, 2), check.raw, loadSchema()),
      { json: true, temperature: 0.1 }
    );
    spec = safeParse(specText);
    if (!spec) {
      log.warn(`Repair round ${round} returned unparseable JSON.`);
      continue;
    }
    check = validateSpec(spec);
  }

  if (!check.ok) {
    log.error(`StoreSpec still invalid after ${MAX_REPAIR_ROUNDS} repair rounds:`);
    log.error(check.errors);
    const err = new Error(`StoreSpec still invalid after repair rounds. Errors: ${check.errors}`);
    err.validationErrors = check.raw;
    err.lastSpec = spec;
    throw err;
  }

  log.info('StoreSpec valid.');
  return spec;
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
}
