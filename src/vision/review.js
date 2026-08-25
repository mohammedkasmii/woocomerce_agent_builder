import { readFileSync, copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../utils/env.js';
import { llm } from '../brain/llm.js';
import { shootSet } from './screenshot.js';
import { log } from '../utils/logger.js';

const HERO_SWAPS = {
  'hero-split': 'hero-centered',
  'hero-centered': 'hero-split'
};

export async function reviewAndFix({ storeId, url }) {
  const specPath = join(ROOT, 'runtime', storeId, 'storespec.json');
  const spec = JSON.parse(readFileSync(specPath, 'utf8'));
  const vocab = JSON.parse(readFileSync(join(ROOT, 'config', 'design-vocab.json'), 'utf8'));

  log.info('Capturing screenshots...');
  const shots = await shootSet(url, join(ROOT, 'runtime', storeId, 'screenshots'), 'home');

  const png = readFileSync(shots.desktop).toString('base64');
  log.info('Sending desktop screenshot to vision review...');

  const prompt = `You are a strict e-commerce design reviewer. This is the homepage of "${spec.store.name}" (${spec.brand.tone || 'brand'} storefront).

Brand colors: primary=${spec.brand.colors.primary}, background=${spec.brand.colors.background}, text=${spec.brand.colors.text}.

Review the screenshot and report up to 4 defects. Respond ONLY with JSON:
{
  "overallScore": 1-10,
  "verdict": "one sentence",
  "actions": [
    {"action": "adjust_token", "tokenPath": "brand.colors.primary|secondary|background|text", "newValue": "#rrggbb", "reason": "why"},
    {"action": "swap_pattern", "sectionIndex": 0, "newPattern": "hero-centered|hero-split", "reason": "why"},
    {"action": "reorder_sections", "order": [0,1,2,3], "reason": "why"}
  ]
}

RULES:
- Only use the three action types shown. Max 4 actions total.
- adjust_token only for brand.colors.* paths, valid #rrggbb values, keep >= 4.5 contrast between text and background.
- swap_pattern only swaps between hero-split and hero-centered on sectionIndex of the hero.
- If the design is already good, return an empty actions array.`;

  const out = await llm(prompt, { json: true, temperature: 0.2, images: [{ mimeType: 'image/png', data: png }] });
  const start = out.indexOf('{');
  const report = JSON.parse(out.slice(start, out.lastIndexOf('}') + 1));

  console.log(`\nVision verdict: ${report.overallScore}/10 - ${report.verdict}`);

  const applied = [];
  const sections = spec.pages?.[0]?.sections;

  for (const action of report.actions ?? []) {
    if (action.action === 'adjust_token' && /^#([0-9a-f]{6})$/i.test(action.newValue ?? '')) {
      const parts = String(action.tokenPath).split('.');
      let node = spec;
      for (const p of parts.slice(0, -1)) node = node?.[p];
      const leaf = parts.at(-1);
      if (node && leaf in node) {
        node[leaf] = action.newValue.toLowerCase();
        applied.push(`${action.tokenPath} -> ${action.newValue} (${action.reason})`);
      }
    } else if (action.action === 'swap_pattern' && sections && Array.isArray(sections)) {
      const i = Number(action.sectionIndex);
      if (sections[i] && HERO_SWAPS[sections[i].pattern] === action.newPattern) {
        sections[i].pattern = action.newPattern;
        applied.push(`section ${i} -> ${action.newPattern} (${action.reason})`);
      }
    } else if (
      action.action === 'reorder_sections' &&
      Array.isArray(action.order) &&
      Array.isArray(sections) &&
      action.order.length === sections.length &&
      [...action.order].sort().every((v, idx) => v === idx)
    ) {
      spec.pages[0].sections = action.order.map((idx) => sections[idx]);
      applied.push(`sections reordered to [${action.order.join(',')}]`);
    }
  }

  if (applied.length) {
    copyFileSync(specPath, specPath + '.pre-vision.bak');
    writeFileSync(specPath, JSON.stringify(spec, null, 2));
    console.log('Applied bounded fixes:');
    for (const a of applied) console.log(`  - ${a}`);
    console.log('\nRerun `npm run build` to recompile deterministically from the revised spec.');
  } else {
    console.log('No safe fixes to apply.');
  }

  return { score: report.overallScore, verdict: report.verdict, applied };
}
