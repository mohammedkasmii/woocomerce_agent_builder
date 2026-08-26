import { readFileSync, copyFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, RUNTIME } from '../utils/env.js';
import { llm } from '../brain/llm.js';
import { shootSet } from './screenshot.js';
import { log } from '../utils/logger.js';
import { contrastRatio } from '../utils/color.js';
import { safeParse } from '../planner.js';
import { makeWpCli } from '../executor/wpcli.js';
import { makeTheme } from '../executor/theme.js';
import { makeSectionRenderer } from '../executor/patterns.js';

const HERO_SWAPS = {
  'hero-split': 'hero-centered',
  'hero-centered': 'hero-split'
};

function loadImagePack() {
  const p = join(ROOT, 'config', 'image-packs.json');
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
}

export async function reviewAndFix({ storeId, url }) {
  const specPath = join(RUNTIME, storeId, 'storespec.json');
  if (!existsSync(specPath)) {
    throw new Error(`StoreSpec not found at ${specPath}`);
  }
  const spec = JSON.parse(readFileSync(specPath, 'utf8'));
  const vocabPath = join(ROOT, 'config', 'design-vocab.json');
  const vocab = JSON.parse(readFileSync(vocabPath, 'utf8'));

  const maxIterations = vocab.visionLoop?.maxIterations ?? 3;
  const legalActionNames = new Set((vocab.visionLoop?.legalActions ?? []).map((a) => a.action));
  const tokenBounds = vocab.tokenBounds ?? { contrastRatioMin: 4.5 };
  const minContrast = tokenBounds.contrastRatioMin ?? 4.5;

  const storeDirPath = join(RUNTIME, storeId);
  const wp = makeWpCli(storeDirPath);
  const theme = makeTheme(wp, storeDirPath);
  const renderSection = makeSectionRenderer(loadImagePack());

  const allApplied = [];
  let finalScore = 0;
  let finalVerdict = 'Review complete';

  log.info(`Starting vision review loop for "${storeId}" (max ${maxIterations} iterations)...`);

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    log.info(`Vision iteration ${iteration}/${maxIterations}: capturing screenshots...`);
    const shots = await shootSet(url, join(RUNTIME, storeId, 'screenshots'), `home-iter-${iteration}`);

    const png = readFileSync(shots.desktop).toString('base64');
    log.info(`Vision iteration ${iteration}: sending desktop screenshot for review...`);

    const legalActionsSummary = (vocab.visionLoop?.legalActions ?? [])
      .map((a) => `- ${a.action} (${a.params.join(', ')})`)
      .join('\n');

    const prompt = `You are a strict e-commerce design reviewer. This is the homepage of "${spec.store.name}" (${spec.brand.tone || 'brand'} storefront).

Brand colors: primary=${spec.brand.colors.primary}, secondary=${spec.brand.colors.secondary}, background=${spec.brand.colors.background}, text=${spec.brand.colors.text}.

Review the screenshot and report defects. Respond ONLY with JSON:
{
  "overallScore": 1-10,
  "verdict": "one sentence summary",
  "actions": [
    {"action": "adjust_token", "tokenPath": "brand.colors.primary|secondary|background|text", "newValue": "#rrggbb", "reason": "why"},
    {"action": "swap_pattern", "sectionIndex": 0, "newPattern": "hero-centered|hero-split", "reason": "why"},
    {"action": "reorder_sections", "order": [0,1,2,3], "reason": "why"}
  ]
}

RULES (enforced strictly from design-vocab.json):
- ONLY use the legal actions:
${legalActionsSummary}
- adjust_token: only for brand.colors.* paths with valid #rrggbb hex colors. Must maintain contrast ratio >= ${minContrast} between text and background.
- swap_pattern: only swaps between hero-split and hero-centered on sectionIndex of hero.
- reorder_sections: must provide full permutation array of section indexes [0, 1, ..., N-1].
- If the design is already good, return an empty actions array.`;

    let out;
    try {
      out = await llm(prompt, { json: true, temperature: 0.2, images: [{ mimeType: 'image/png', data: png }] });
    } catch (err) {
      log.warn(`Vision iteration ${iteration} LLM call failed: ${err.message}`);
      break;
    }

    const report = safeParse(out);
    if (!report || typeof report !== 'object') {
      log.warn(`Vision iteration ${iteration}: unparseable report from model.`);
      break;
    }

    finalScore = report.overallScore ?? finalScore;
    finalVerdict = report.verdict || finalVerdict;
    console.log(`\nIteration ${iteration} verdict: ${report.overallScore ?? '?'}/10 - ${report.verdict || 'No verdict'}`);

    const iterationApplied = [];
    const sections = spec.pages?.[0]?.sections;
    let specModified = false;
    let themeModified = false;
    let pagesModified = false;

    for (const action of report.actions ?? []) {
      if (!action || typeof action !== 'object' || !legalActionNames.has(action.action)) {
        log.warn(`Rejecting illegal or unlisted action: ${JSON.stringify(action?.action)}`);
        continue;
      }

      if (action.action === 'adjust_token' && /^#([0-9a-f]{6})$/i.test(action.newValue ?? '')) {
        const tokenPath = String(action.tokenPath ?? '');
        const newColor = action.newValue.toLowerCase();

        // FIX-018: WCAG contrast check
        if (tokenPath === 'brand.colors.text') {
          const bg = spec.brand.colors.background;
          const ratio = contrastRatio(newColor, bg);
          if (ratio < minContrast) {
            log.warn(`Rejecting adjust_token (${tokenPath}): contrast ratio ${ratio.toFixed(2)} with background ${bg} is below min ${minContrast}`);
            continue;
          }
        } else if (tokenPath === 'brand.colors.background') {
          const fg = spec.brand.colors.text;
          const ratio = contrastRatio(fg, newColor);
          if (ratio < minContrast) {
            log.warn(`Rejecting adjust_token (${tokenPath}): contrast ratio ${ratio.toFixed(2)} with text ${fg} is below min ${minContrast}`);
            continue;
          }
        }

        const parts = tokenPath.split('.');
        let node = spec;
        for (const p of parts.slice(0, -1)) node = node?.[p];
        const leaf = parts.at(-1);
        if (node && leaf in node) {
          node[leaf] = newColor;
          iterationApplied.push(`${tokenPath} -> ${newColor} (${action.reason || 'tuned'})`);
          specModified = true;
          themeModified = true;
        }
      } else if (action.action === 'swap_pattern' && sections && Array.isArray(sections)) {
        const i = Number(action.sectionIndex);
        if (sections[i] && HERO_SWAPS[sections[i].pattern] === action.newPattern) {
          sections[i].pattern = action.newPattern;
          iterationApplied.push(`section ${i} pattern -> ${action.newPattern} (${action.reason || 'swapped'})`);
          specModified = true;
          pagesModified = true;
        }
      } else if (
        action.action === 'reorder_sections' &&
        Array.isArray(action.order) &&
        Array.isArray(sections) &&
        action.order.length === sections.length &&
        // FIX-019: Numeric sort for arbitrary array lengths
        [...action.order].sort((a, b) => a - b).every((v, idx) => v === idx)
      ) {
        spec.pages[0].sections = action.order.map((idx) => sections[idx]);
        iterationApplied.push(`sections reordered to [${action.order.join(',')}]`);
        specModified = true;
        pagesModified = true;
      }
    }

    if (!iterationApplied.length) {
      log.info(`Vision iteration ${iteration}: zero actions applied — loop converged.`);
      break;
    }

    allApplied.push(...iterationApplied);

    // Redeploy changes to live stack so next iteration evaluates updated store
    try {
      if (themeModified) {
        await theme.generateAndInstall(spec);
      }
      if (pagesModified && spec.pages?.[0]) {
        const content = (spec.pages[0].sections ?? []).map((s) => renderSection(s)).filter(Boolean).join('\n\n');
        const homeSlug = spec.pages[0].slug || '';
        const homeId = (await wp.run(['post', 'list', '--post_type=page', ...(homeSlug ? ['--name=' + homeSlug] : []), '--field=ID']).catch(() => '')).trim().split('\n')[0];
        if (homeId) {
          await wp.run(['post', 'update', homeId, '--post_content=' + content]);
        }
      }
    } catch (deployErr) {
      log.warn(`Could not live-redeploy iteration changes: ${deployErr.message}`);
    }

    log.info(`Vision iteration ${iteration} applied ${iterationApplied.length} fix(es).`);
  }

  if (allApplied.length) {
    copyFileSync(specPath, specPath + '.pre-vision.bak');
    writeFileSync(specPath, JSON.stringify(spec, null, 2));
    console.log('\nApplied bounded fixes:');
    for (const a of allApplied) console.log(`  - ${a}`);
    console.log('\nRerun `npm run build` to recompile deterministically from the revised spec.');
  } else {
    console.log('No safe fixes to apply.');
  }

  return { score: finalScore, verdict: finalVerdict, applied: allApplied };
}
