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

const ajv = new Ajv({ allErrors: true });
export const validateSpecFn = ajv.compile(loadSchema());

export function loadAllowlistSlugs() {
  const raw = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8'));
  return raw.plugins.map((p) => p.slug);
}

export function validateSpec(spec) {
  const ok = validateSpecFn(spec);
  return {
    ok,
    errors: ok ? [] : ajv.errorsText(validateSpecFn.errors, { separator: '; ' }),
    raw: ok ? [] : validateSpecFn.errors
  };
}

export function semanticErrors(spec) {
  const reasons = [];

  if (!spec.plugins?.includes('woocommerce')) {
    reasons.push('plugins must include "woocommerce"');
  }
  if (spec.payments?.gateway === 'stripe' && !spec.plugins?.includes('woocommerce-gateway-stripe')) {
    reasons.push('payments.gateway "stripe" requires "woocommerce-gateway-stripe" in plugins');
  }
  if (spec.payments?.mode === 'live') {
    reasons.push('payments.mode must be "sandbox" — live mode is a human launch gate');
  }

  const skus = (spec.products ?? []).map((p) => p.sku).filter(Boolean);
  const skuSet = new Set();
  for (const sku of skus) {
    if (skuSet.has(sku)) reasons.push(`duplicate product SKU: "${sku}"`);
    skuSet.add(sku);
  }

  for (const p of spec.products ?? []) {
    if (p.salePrice != null && p.price != null && p.salePrice > p.price) {
      reasons.push(`product "${p.name}": salePrice (${p.salePrice}) > price (${p.price})`);
    }
  }

  const slugs = (spec.pages ?? []).map((p) => p.slug).filter(Boolean);
  const slugSet = new Set();
  for (const slug of slugs) {
    if (slugSet.has(slug)) reasons.push(`duplicate page slug: "${slug}"`);
    slugSet.add(slug);
  }

  const homeCount = (spec.pages ?? []).filter((p) => p.home === true).length;
  if (homeCount > 1) reasons.push(`at most one page may have home: true (found ${homeCount})`);

  return reasons;
}

export function schemaSummary() {
  const patterns = [
    'hero-split', 'hero-centered', 'product-grid-3', 'category-tiles',
    'testimonial-row', 'faq-accordion', 'rich-text', 'cta-banner'
  ];
  return JSON.stringify(
    {
      required: ['store', 'brand', 'pages', 'products', 'plugins', 'payments'],
      store: '{name, tagline?, currency(ISO3 like "USD"), locale, country(ISO2 UPPERCASE like "US")}',
      brand: '{colors:{primary,secondary,background,text all "#rrggbb"}, fontHeading?, fontBody?, tone?}',
      pages: '[{title, slug?, home?(boolean — at most one true), sections:[{pattern(' + patterns.join('|') + '), heading?, body?, ctaLabel?, data?}]}]',
      products: '[{name, price(number), salePrice?(number), stock?(int), categories?[string], description?, shortDescription?}]',
      shippingZones: '[{name, countries[ISO2 UPPERCASE], methods:[{type(flat-rate|free-shipping|local-pickup), title?, cost?, minOrderForFree?}]}]',
      tax: '{enabled?, pricesIncludeTax?, ratePercent?, rateName?}',
      payments: '{gateway(stripe|cod), mode("sandbox")}',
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
  const schema = loadSchema();

  let specText = await llm(plannerPrompt(brief, allowlist, schemaSummary()), {
    json: true,
    schema,
    temperature: 0.4
  });
  let spec = safeParse(specText);
  if (!spec) throw new Error('Planner returned unparseable JSON.');

  let check = validateSpec(spec);
  let semErrs = check.ok ? semanticErrors(spec) : [];
  let lastParseError = null;
  let consecutiveUnparseable = 0;

  for (let round = 1; (!check.ok || semErrs.length || lastParseError) && round <= MAX_REPAIR_ROUNDS; round++) {
    const errorList = [];
    if (!check.ok && check.raw) errorList.push(...check.raw);
    if (semErrs.length) errorList.push(...semErrs.map((r) => ({ message: `[semantic] ${r}` })));
    if (lastParseError) errorList.push({ message: `[parse-error] ${lastParseError}` });

    const allErrors = [
      ...(check.ok ? [] : [check.errors]),
      ...semErrs.map((r) => `[semantic] ${r}`),
      ...(lastParseError ? [`[parse-error] ${lastParseError}`] : [])
    ].join('; ');

    log.warn(`Spec invalid (round ${round}): ${allErrors}`);
    specText = await llm(
      repairPrompt(JSON.stringify(spec, null, 2), errorList, schema),
      { json: true, schema, temperature: 0.1 }
    );
    const parsed = safeParse(specText);
    if (!parsed) {
      consecutiveUnparseable++;
      lastParseError = 'Previous repair returned unparseable JSON. You must return only valid JSON adhering to the schema.';
      log.warn(`Repair round ${round} returned unparseable JSON.`);
      if (consecutiveUnparseable >= 2) {
        log.error('Multiple consecutive unparseable repair responses — aborting repair loop.');
        break;
      }
      continue;
    }

    spec = parsed;
    lastParseError = null;
    consecutiveUnparseable = 0;
    check = validateSpec(spec);
    semErrs = check.ok ? semanticErrors(spec) : [];
  }

  if (!check.ok || semErrs.length || lastParseError) {
    const allErrors = [
      ...(check.ok ? [] : [check.errors]),
      ...semErrs,
      ...(lastParseError ? [lastParseError] : [])
    ].join('; ');
    log.error(`StoreSpec still invalid after ${MAX_REPAIR_ROUNDS} repair rounds:`);
    log.error(allErrors);
    const err = new Error(`StoreSpec still invalid after repair rounds. Errors: ${allErrors}`);
    err.validationErrors = check.raw;
    err.semanticErrors = semErrs;
    err.lastSpec = spec;
    throw err;
  }

  log.info('StoreSpec valid.');
  return spec;
}

export function safeParse(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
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
