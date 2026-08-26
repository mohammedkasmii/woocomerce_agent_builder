import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { makeEvalPayload } from './php-eval.js';

const exec = promisify(execFile);

const THEME_SLUG = 'storeforge-theme';
export const PARENT_THEME = 'twentytwentyfive';

const GOOGLE_FONTS = {
  Inter: 'Inter:wght@400;500;600;700',
  'Playfair Display': 'Playfair+Display:wght@500;600;700',
  Poppins: 'Poppins:wght@400;500;600;700',
  Lora: 'Lora:wght@400;500;600'
};

export function makeTheme(wp, storeDirPath) {
  const composeFile = join(storeDirPath, 'docker-compose.yml');

  const fontImport = (heading, body) => {
    const fams = [heading, body]
      .filter((f) => f && f !== 'System UI' && GOOGLE_FONTS[f])
      .map((f) => `family=${GOOGLE_FONTS[f]}`);
    return fams.length
      ? `@import url('https://fonts.googleapis.com/css2?${fams.join('&')}&display=swap');\n`
      : '';
  };

  function themeJson(spec) {
    const c = spec.brand.colors;
    const headingFont =
      spec.brand.fontHeading && spec.brand.fontHeading !== 'System UI'
        ? `"${spec.brand.fontHeading}", serif`
        : 'system-ui, sans-serif';
    const bodyFont =
      spec.brand.fontBody && spec.brand.fontBody !== 'System UI'
        ? `"${spec.brand.fontBody}", sans-serif`
        : 'system-ui, sans-serif';

    return JSON.stringify(
      {
        $schema: 'https://schemas.wp.org/trunk/theme.json',
        version: 3,
        settings: {
          layout: { contentSize: '720px', wideSize: '1200px' },
          color: {
            defaultPalette: false,
            palette: [
              { slug: 'base', color: c.background, name: 'Base' },
              { slug: 'contrast', color: c.text, name: 'Contrast' },
              { slug: 'accent-1', color: c.primary, name: 'Accent' },
              { slug: 'accent-2', color: c.secondary, name: 'Accent Soft' },
              { slug: 'primary', color: c.primary, name: 'Primary' },
              { slug: 'secondary', color: c.secondary, name: 'Secondary' },
              { slug: 'background', color: c.background, name: 'Background' },
              { slug: 'text', color: c.text, name: 'Text' }
            ]
          },
          typography: {
            fluid: true,
            fontFamilies: [
              {
                slug: 'heading',
                name: 'Heading',
                fontFamily: headingFont
              },
              {
                slug: 'body',
                name: 'Body',
                fontFamily: bodyFont
              }
            ]
          }
        },
        styles: {
          color: { background: 'var(--wp--preset--color--background)', text: 'var(--wp--preset--color--text)' },
          typography: { fontFamily: 'var(--wp--preset--font-family--body)' },
          elements: {
            heading: {
              typography: {
                fontFamily: 'var(--wp--preset--font-family--heading)',
                fontWeight: '600',
                lineHeight: '1.15'
              }
            },
            h1: { typography: { fontSize: 'clamp(2.4rem, 5vw, 3.6rem)', fontWeight: '600' } },
            h2: { typography: { fontSize: 'clamp(1.7rem, 3vw, 2.3rem)' } },
            button: {
              borderRadius: '999px',
              spacing: { padding: { top: '14px', bottom: '14px', left: '32px', right: '32px' } },
              typography: { fontFamily: 'var(--wp--preset--font-family--body)', fontWeight: '600', fontSize: '0.95rem' },
              color: { background: 'var(--wp--preset--color--primary)', text: 'var(--wp--preset--color--background)' },
              ':hover': {
                color: { background: 'var(--wp--preset--color--text)', text: 'var(--wp--preset--color--background)' }
              }
            },
            link: { color: { text: 'var(--wp--preset--color--primary)' }, typography: { textDecoration: 'none' } }
          }
        },
        templateParts: {},
        customTemplates: {}
      },
      null,
      2
    );
  }

  function styleCss(spec) {
    return `${fontImport(spec.brand.fontHeading, spec.brand.fontBody)}/*
Theme Name: StoreForge Store
Template: ${PARENT_THEME}
Description: Generated storefront child theme by StoreForge for ${spec.store.name}
Version: 2.0
Text Domain: storeforge
*/

/* ---------- StoreForge refinements ---------- */

.sf-hero-media img {
  aspect-ratio: 4 / 5;
  object-fit: cover;
  width: 100%;
  border-radius: 24px;
}

.sf-tile img {
  aspect-ratio: 4 / 3;
  object-fit: cover;
  width: 100%;
  border-radius: 16px;
  transition: transform .35s ease;
}
.sf-tile:hover img { transform: scale(1.03); }

.sf-section-pad { padding-top: clamp(48px, 7vw, 96px); padding-bottom: clamp(48px, 7vw, 96px); }

.sf-faq details {
  border-bottom: 1px solid color-mix(in srgb, var(--wp--preset--color--text) 12%, transparent);
  padding: 18px 6px;
}
.sf-faq summary {
  cursor: pointer;
  font-weight: 600;
  font-family: var(--wp--preset--font-family--heading);
  font-size: 1.05rem;
  list-style: none;
  position: relative;
  padding-right: 28px;
}
.sf-faq summary::after {
  content: "+";
  position: absolute;
  right: 4px;
  color: var(--wp--preset--color--primary);
  font-size: 1.3rem;
  line-height: 1;
}
.sf-faq details[open] summary::after { content: "\\2013"; }

.sf-quote-card {
  background: color-mix(in srgb, var(--wp--preset--color--secondary) 55%, transparent);
  border-radius: 20px;
  padding: 36px 30px !important;
  height: 100%;
}

.wp-block-navigation { font-weight: 500; }
`;
  }

  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  async function ensureNavigation(spec) {
    const { evalWithJsonPayload } = makeEvalPayload(storeDirPath, wp);
    const links = [
      { label: 'Home', url: '/' },
      { label: 'Shop', url: '/shop/' },
      ...(spec.pages ?? [])
        .filter((pg) => !/home/i.test(pg.title))
        .map((pg) => ({
          label: pg.title.replace(/^About\s+/i, 'About '),
          url: '/' + (pg.slug || pg.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')) + '/'
        }))
    ];
    const phpBody = `
      $blocks = '';
      foreach ($payload['links'] as $l) {
        $label = esc_attr((string) $l['label']);
        $url   = esc_url((string) $l['url']);
        $blocks .= '<!-- wp:navigation-link {"label":"' . $label . '","url":"' . $url . '","kind":"custom"} /-->' . "\\n";
      }
      $nav = get_posts(['post_type' => 'wp_navigation', 'title' => 'StoreForge Primary', 'numberposts' => 1]);
      if ($nav) {
        $id = $nav[0]->ID;
        wp_update_post(['ID' => $id, 'post_content' => $blocks]);
      } else {
        $id = wp_insert_post([
          'post_type' => 'wp_navigation',
          'post_title' => 'StoreForge Primary',
          'post_status' => 'publish',
          'post_content' => $blocks
        ]);
      }
      echo (int) $id;
    `;
    const out = await evalWithJsonPayload('nav', { links }, phpBody);
    const id = Number(out.trim().split('\n').pop());
    if (!id) throw new Error('Failed to create navigation menu.');
    return id;
  }

  function headerHtml(navRef) {
    return `<!-- wp:group {"style":{"spacing":{"padding":{"top":"20px","bottom":"20px"}}},"layout":{"type":"flex","justifyContent":"space-between","flexWrap":"wrap"}} -->
<div class="wp-block-group" style="padding-top:20px;padding-bottom:20px">
<!-- wp:site-title {"level":0,"style":{"typography":{"fontWeight":"700","fontSize":"1.25rem"}}} -->
<div class="wp-block-site-title"><a href="/"></a></div>
<!-- /wp:site-title -->
<!-- wp:navigation {"ref":${navRef},"icon":"menu","layout":{"type":"flex","justifyContent":"right","flexWrap":"wrap"}} /-->
</div>
<!-- /wp:group -->`;
  }

  function footerHtml(spec) {
    const year = new Date().getFullYear();
    const light = 'color:var(--wp--preset--color--background)';
    return `<!-- wp:group {"align":"wide","style":{"spacing":{"padding":{"top":"56px","bottom":"40px"}},"color":{"background":"var:preset|color--text"}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group alignwide has-text-background-color has-background" style="padding-top:56px;padding-bottom:40px">
<!-- wp:columns {"style":{"spacing":{"blockGap":"48px"}}} -->
<div class="wp-block-columns">
<!-- wp:column {"width":"45%"} -->
<div class="wp-block-column" style="flex-basis:45%">
<!-- wp:site-title {"level":0,"style":{"typography":{"fontWeight":"700","fontSize":"1.2rem"},"color":{}}} -->
<div class="wp-block-site-title" style="${light}"><a href="/" style="${light}"></a></div>
<!-- /wp:site-title -->
<!-- wp:paragraph {"style":{"typography":{"fontSize":"0.95rem"},"color":{"text":"var:preset|color--background"}}} -->
<p style="font-size:0.95rem;${light}">${esc(spec.store.tagline || '')}</p>
<!-- /wp:paragraph -->
</div>
<!-- /wp:column -->
<!-- wp:column {"width":"55%"} -->
<div class="wp-block-column" style="flex-basis:55%">
<!-- wp:paragraph {"style":{"typography":{"fontSize":"0.95rem"}}} -->
<p style="font-size:0.95rem;${light}"><a href="/shop/" style="${light}">Shop</a> \u00b7 <a href="/about-us/" style="${light}">About</a> \u00b7 <a href="/contact/" style="${light}">Contact</a> \u00b7 <a href="/privacy-policy/" style="${light}">Privacy</a></p>
<!-- /wp:paragraph -->
<!-- wp:paragraph {"style":{"typography":{"fontSize":"0.85rem"}}} -->
<p style="font-size:0.85rem;${light}">\u00a9 ${year} ${esc(spec.store.name)}. All rights reserved.</p>
<!-- /wp:paragraph -->
</div>
<!-- /wp:column -->
</div>
<!-- /wp:columns -->
</div>
<!-- /wp:group -->`;
  }

  function indexTemplate() {
    return `<!-- wp:template-part {"slug":"header"} /-->
<!-- wp:group {"tagName":"main","style":{"spacing":{"padding":{"top":"32px","bottom":"64px"}}},"layout":{"type":"constrained"}} -->
<main class="wp-block-group" style="padding-top:32px;padding-bottom:64px">
<!-- wp:post-content /-->
</main>
<!-- /wp:group -->
<!-- wp:template-part {"slug":"footer"} /-->`;
  }

  function frontPageTemplate() {
    return `<!-- wp:template-part {"slug":"header"} /-->
<!-- wp:group {"tagName":"main","layout":{"type":"constrained"}} -->
<main class="wp-block-group">
<!-- wp:post-content /-->
</main>
<!-- /wp:group -->
<!-- wp:template-part {"slug":"footer"} /-->`;
  }

  async function generateAndInstall(spec) {
    const navRef = await ensureNavigation(spec);
    const buildDir = join(storeDirPath, 'theme-build');
    if (existsSync(buildDir)) rmSync(buildDir, { recursive: true, force: true });
    const t = join(buildDir, 'templates');
    const p = join(buildDir, 'parts');
    mkdirSync(t, { recursive: true });
    mkdirSync(p, { recursive: true });

    writeFileSync(join(buildDir, 'style.css'), styleCss(spec));
    writeFileSync(join(buildDir, 'theme.json'), themeJson(spec));
    writeFileSync(join(t, 'index.html'), indexTemplate());
    writeFileSync(join(t, 'front-page.html'), frontPageTemplate());
    writeFileSync(join(p, 'header.html'), headerHtml(navRef));
    writeFileSync(join(p, 'footer.html'), footerHtml(spec));

    const tarPath = join(storeDirPath, 'sf-theme.tar');
    await exec('tar', ['-cf', tarPath, '-C', buildDir, '.'], { windowsHide: true });
    await exec('docker', ['compose', '-f', composeFile, 'cp', tarPath, 'wp:/tmp/sf-theme.tar'], { windowsHide: true });

    await exec('docker', [
      'compose', '-f', composeFile, 'exec', '-T', 'wp',
      'sh', '-c',
      `mkdir -p /var/www/html/wp-content/themes/${THEME_SLUG} && tar -xf /tmp/sf-theme.tar -C /var/www/html/wp-content/themes/${THEME_SLUG} && rm -f /tmp/sf-theme.tar && chown -R 33:33 /var/www/html/wp-content/themes/${THEME_SLUG}`
    ], { windowsHide: true });

    await wp.run(['theme', 'activate', THEME_SLUG]);
    if (spec.store.name) await wp.optionUpdate('blogname', spec.store.name);
    if (spec.store.tagline) await wp.optionUpdate('blogdescription', spec.store.tagline);

    return THEME_SLUG;
  }

  return { generateAndInstall };
}

