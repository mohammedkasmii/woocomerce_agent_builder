import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../utils/env.js';
import { paletteVariants } from '../utils/color.js';
import { makeTheme } from '../executor/theme.js';
import { makeWpCli } from '../executor/wpcli.js';
import { shoot } from './screenshot.js';

export async function moodboard({ storeId, url }) {
  const dir = join(ROOT, 'runtime', storeId);
  const specPath = join(dir, 'storespec.json');
  const spec = JSON.parse(readFileSync(specPath, 'utf8'));

  const variants = paletteVariants(spec.brand.colors);
  const outDir = join(dir, 'moodboard');
  const wp = makeWpCli(dir);
  const theme = makeTheme(wp, dir);
  const results = [];
  let lastVariant = null;

  for (const [name, colors] of Object.entries(variants)) {
    process.stdout.write(`Rendering "${name}" direction...\n`);
    const variantSpec = { ...spec, brand: { ...spec.brand, colors } };
    await theme.generateAndInstall(variantSpec);
    lastVariant = name;

    const shotPath = join(outDir, `${name}.png`);
    await shoot(url, shotPath, { width: 1440, height: 900, fullPage: true });
    results.push({ name, shotPath, colors });
    console.log(`  saved ${shotPath}`);
  }

  writeFileSync(
    join(outDir, 'README.txt'),
    `Mood board for ${spec.store.name}\n${'='.repeat(40)}\n\n` +
      Object.entries(variants)
        .map(
          ([name, c]) =>
            `${name}\n  primary:    ${c.primary}\n  secondary:  ${c.secondary}\n  background: ${c.background}\n  text:       ${c.text}`
        )
        .join('\n\n') +
      `\n\nPick one:\n  npm run pick -- ${Object.keys(variants).join('|')}\nThen rerun: npm run build\n`
  );

  const choicePath = join(dir, 'design-choice.json');
  if (existsSync(choicePath)) {
    try {
      const choice = JSON.parse(readFileSync(choicePath, 'utf8'));
      if (choice.variant && variants[choice.variant]) {
        console.log(`\nRe-activating saved design choice "${choice.variant}"...`);
        const savedSpec = { ...spec, brand: { ...spec.brand, colors: variants[choice.variant] } };
        await theme.generateAndInstall(savedSpec);
        console.log(`Staging site restored to saved choice "${choice.variant}".`);
      }
    } catch {}
  } else {
    console.log(`\nNotice: Staging site currently displays the "${lastVariant}" variant.`);
    console.log(`To apply a choice permanently, run:\n  npm run pick -- ${Object.keys(variants).join('|')}\n  npm run build`);
  }

  return results;
}

export function pickVariant(storeId, variant) {
  const choicePath = join(ROOT, 'runtime', storeId, 'design-choice.json');
  const variants = ['original', 'noir', 'fresh'];
  if (!variants.includes(variant)) {
    throw new Error(`Unknown variant "${variant}". Choose: ${variants.join(', ')}`);
  }
  writeFileSync(choicePath, JSON.stringify({ variant, chosenAt: new Date().toISOString() }));
  console.log(`Design choice "${variant}" saved for store "${storeId}". Rerun \`npm run build\` to apply.`);
}
