import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { log } from '../utils/logger.js';
import { ROOT } from '../utils/env.js';
import { storeDir } from './docker.js';
import { makeTheme } from './theme.js';
import { makeSectionRenderer } from './patterns.js';
import { assertSlug } from '../utils/slug.js';
import { runBusinessGates } from '../verifier/business.js';
import { runLighthouseBudgets } from '../verifier/lighthouse.js';

function loadImagePack() {
  return JSON.parse(readFileSync(join(ROOT, 'config', 'image-packs.json'), 'utf8'));
}

const MAX_REPAIR_ATTEMPTS = 2;

export async function runPhases({ storeId, spec, wp, woo, snapshots, url, fast = false }) {
  const journalPath = join(storeDir(storeId), 'journal.jsonl');
  const journal = (event) => {
    log.info(event.phase ? `[${event.phase}] ${event.message}` : event.message);
    try {
      writeFileSync(journalPath, JSON.stringify({ ...event, at: new Date().toISOString() }) + '\n', { flag: 'a' });
    } catch {
      /* never break build on journal failure */
    }
  };

  const siteUrl = url || 'http://localhost:8084';

  const phases = [
    { name: 'plugins', run: () => phasePlugins(spec, wp, journal) },
    { name: 'theme', run: () => phaseTheme(spec, wp, storeDir(storeId), journal) },
    { name: 'pages', run: () => phasePages(spec, wp, journal) },
    { name: 'store-config', run: () => phaseStoreConfig(spec, woo, journal) },
    { name: 'products', run: () => phaseProducts(spec, woo, journal) },
    { name: 'shipping-tax', run: () => phaseShippingTax(spec, woo, journal) },
    { name: 'payments', run: () => phasePayments(spec, woo, journal) },
    { name: 'verify', run: () => phaseVerify(storeId, spec, url, journal, fast) }
  ];

  const completed = [];
  let snapshotName = null;

  for (const phase of phases) {
    snapshotName = `before-${phase.name}`;
    await snapshots.create(snapshotName);
    journal({ phase: phase.name, message: 'snapshot created', snapshot: snapshotName });

    let attempts = 0;
    let lastError = null;

    for (;;) {
      try {
        await phase.run();
        completed.push(phase.name);
        journal({ phase: phase.name, message: 'completed' });
        break;
      } catch (err) {
        attempts++;
        const currentError = String(err.message || '').slice(0, 500);
        journal({
          phase: phase.name,
          level: 'error',
          message: `failed (attempt ${attempts}/${MAX_REPAIR_ATTEMPTS + 1})`,
          step: err.step,
          error: currentError
        });

        // FIX-012: Fail-fast if retry encounters an identical error message (deterministic failure)
        if (attempts >= 2 && lastError && currentError === lastError) {
          journal({ phase: phase.name, message: 'identical error on retry (deterministic failure) — aborting repairs early' });
          await snapshots.restore(snapshotName);
          err.completedPhases = completed;
          throw err;
        }
        lastError = currentError;

        if (attempts > MAX_REPAIR_ATTEMPTS) {
          journal({ phase: phase.name, message: 'repair budget exhausted, restoring snapshot and rethrowing' });
          await snapshots.restore(snapshotName);
          err.completedPhases = completed;
          throw err;
        }
        console.log(`  ${phase.name} failed (${err.message.slice(0, 120)}), safe repair attempt ${attempts}...`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  return { completed };
}

async function phasePlugins(spec, wp, journal) {
  const allowlistPath = join(ROOT, 'config', 'allowlist.json');
  const allowlist = JSON.parse(readFileSync(allowlistPath, 'utf8'));
  const pinMap = Object.fromEntries((allowlist.plugins ?? []).map((p) => [p.slug, p.pin]));

  for (const slug of spec.plugins) {
    const pin = pinMap[slug];
    const version = await wp.pluginInstall(slug, { version: pin, activate: true });
    journal({ phase: 'plugins', message: `installed ${slug}`, version, pin });
  }
}

async function phaseTheme(spec, wp, dirPath, journal) {
  // FIX-016: verify parent theme is installed before child theme activation
  const parentInstalled = await wp.tryRun(['theme', 'is-installed', 'twentytwentyfive']);
  if (!parentInstalled) {
    log.info('Installing parent theme "twentytwentyfive"...');
    await wp.run(['theme', 'install', 'twentytwentyfive']);
  }

  const theme = makeTheme(wp, dirPath);
  const slug = await theme.generateAndInstall(spec);
  journal({ phase: 'theme', message: `theme "${slug}" generated and activated` });
}

function titleFromSlug(slug) {
  return slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

// FIX-011: Idempotent page upsert by slug
async function upsertPage(wp, { title, slug, content }) {
  const effectiveSlug = slug || title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'page';
  assertSlug(effectiveSlug, 'page slug');

  const out = (await wp.run([
    'eval',
    `$p = get_page_by_path('${effectiveSlug}', OBJECT, 'page'); echo $p ? $p->ID : 0;`
  ]).catch(() => '0')).trim();
  const existingId = Number(out.split('\n').pop());

  if (existingId > 0) {
    const args = ['post', 'update', String(existingId), '--post_title=' + title, '--post_status=publish'];
    if (content != null) args.push('--post_content=' + content);
    await wp.run(args);
    return { id: existingId, isUpdate: true };
  } else {
    const args = ['post', 'create', '--post_type=page', '--post_status=publish', '--porcelain', '--post_title=' + title, '--post_name=' + effectiveSlug];
    if (content != null) args.push('--post_content=' + content);
    const newId = Number((await wp.run(args)).trim().split('\n').pop());
    return { id: newId, isUpdate: false };
  }
}

async function phasePages(spec, wp, journal) {
  const renderSection = makeSectionRenderer(loadImagePack());

  for (const junkSlug of ['hello-world', 'sample-page']) {
    const out = (await wp.run([
      'eval',
      `$p = get_posts(['post_type' => ['post', 'page'], 'name' => '${junkSlug}', 'post_status' => 'any', 'numberposts' => 1]); echo $p ? $p[0]->ID : 0;`
    ]).catch(() => '0')).trim();
    const id = Number(out.split('\n').pop());
    if (id > 0) {
      await wp.run(['post', 'delete', String(id), '--force']);
      journal({ phase: 'pages', message: `removed default content "${junkSlug}"`, id });
    }
  }

  let frontPageId = null;
  const homeIndex = (spec.pages ?? []).findIndex((p) => p.home === true);

  for (const [i, page] of (spec.pages ?? []).entries()) {
    const content = (page.sections ?? []).map((s) => renderSection(s)).filter(Boolean).join('\n\n');
    const { id, isUpdate } = await upsertPage(wp, {
      title: page.title,
      slug: page.slug || undefined,
      content
    });
    if (homeIndex >= 0 ? i === homeIndex : i === 0) frontPageId = id;
    journal({ phase: 'pages', message: `${isUpdate ? 'updated' : 'created'} page "${page.title}"`, id });
  }

  if (frontPageId) {
    await wp.optionUpdate('show_on_front', 'page');
    await wp.optionUpdate('page_on_front', String(frontPageId));
    journal({ phase: 'pages', message: `static front page set`, id: frontPageId });
  }

  for (const policy of spec.legal?.policyPages ?? []) {
    const { id, isUpdate } = await upsertPage(wp, {
      title: titleFromSlug(policy),
      slug: policy,
      content:
        '<!-- wp:paragraph --><p>This policy template was auto-generated by StoreForge and MUST be reviewed and completed by a human before production launch.</p><!-- /wp:paragraph -->'
    });
    journal({ phase: 'pages', message: `legal page ${isUpdate ? 'updated' : 'created'} (needs human review)`, id, policy });
  }
}

async function phaseStoreConfig(spec, woo, journal) {
  await woo.init();
  await woo.configureGeneral({ currency: spec.store.currency, country: spec.store.country });
  journal({ phase: 'store-config', message: 'currency + country set' });
}

async function phaseProducts(spec, woo, journal) {
  if (!spec.products?.length) return;
  await woo.importProducts(spec.products);
}

async function phaseShippingTax(spec, woo, journal) {
  if (spec.shippingZones?.length) {
    await woo.configureShipping(spec.shippingZones);
    journal({ phase: 'shipping-tax', message: `${spec.shippingZones.length} shipping zone(s) configured` });
  }
  if (spec.tax) {
    await woo.configureTax({ ...spec.tax, country: spec.store.country });
  }
}

async function phasePayments(spec, woo, journal) {
  await woo.configurePayments({ gateway: spec.payments.gateway, mode: spec.payments.mode });
}

async function phaseVerify(storeId, spec, url, journal, fast = false) {
  const dir = storeDir(storeId);
  journal({ phase: 'verify', message: 'running business-invariant journeys' });
  await runBusinessGates({ url, storeDir: dir });
  journal({ phase: 'verify', message: 'business journeys passed' });

  if (fast) {
    journal({ phase: 'verify', message: 'skipping lighthouse audits (--fast)' });
    return;
  }
  journal({ phase: 'verify', message: 'running lighthouse performance and accessibility audits' });
  await runLighthouseBudgets({ url, storeDir: dir });
  journal({ phase: 'verify', message: 'lighthouse budgets passed' });
}
