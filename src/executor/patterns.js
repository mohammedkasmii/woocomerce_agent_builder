const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

function eyebrow(text) {
  return text
    ? `<!-- wp:paragraph {"style":{"typography":{"fontSize":"0.8rem","fontWeight":"600","letterSpacing":"0.14em","textTransform":"uppercase"},"color":{"text":"var:preset|color|primary"}}} -->
<p class="has-primary-color has-text-color" style="font-size:0.8rem;font-weight:600;letter-spacing:0.14em;text-transform:uppercase">${esc(text)}</p>
<!-- /wp:paragraph -->`
    : '';
}

function heroSplit(sec, img) {
  return `<!-- wp:group {"tagName":"section","align":"wide","style":{"spacing":{"padding":{"top":"clamp(40px,6vw,88px)","bottom":"clamp(40px,6vw,88px)"}}},"layout":{"type":"constrained"}} -->
<section class="wp-block-group alignwide sf-section-pad">
<!-- wp:columns {"verticalAlignment":"center","style":{"spacing":{"blockGap":{"left":"56px"}}}} -->
<div class="wp-block-columns are-vertically-aligned-center">
<!-- wp:column {"verticalAlignment":"center","width":"52%"} -->
<div class="wp-block-column is-vertically-aligned-center" style="flex-basis:52%">
${eyebrow(sec.data?.eyebrow)}
<!-- wp:heading {"level":1} -->
<h1 class="wp-block-heading">${esc(sec.heading || 'Welcome')}</h1>
<!-- /wp:heading -->
<!-- wp:paragraph {"style":{"typography":{"fontSize":"1.15rem","lineHeight":"1.7"}}} -->
<p style="font-size:1.15rem;line-height:1.7;color:var(--wp--preset--color--text)">${esc(sec.body || '')}</p>
<!-- /wp:paragraph -->
<!-- wp:buttons {"style":{"spacing":{"margin":{"top":"28px"}}}} -->
<div class="wp-block-buttons" style="margin-top:28px">
<!-- wp:button -->
<div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="/shop/">${esc(sec.ctaLabel || 'Shop now')}</a></div>
<!-- /wp:button -->
<!-- wp:button {"className":"is-style-outline"} -->
<div class="wp-block-button is-style-outline"><a class="wp-block-button__link wp-element-button" href="/about-us/">Our story</a></div>
<!-- /wp:button -->
</div>
<!-- /wp:buttons -->
</div>
<!-- /wp:column -->
<!-- wp:column {"verticalAlignment":"center","width":"48%"} -->
<div class="wp-block-column is-vertically-aligned-center sf-hero-media">
<!-- wp:image {"aspectRatio":"4/5","scale":"cover","style":{"border":{"radius":"24px"}}} -->
<figure class="wp-block-image has-custom-border"><img src="${img('hero', 1)}" alt="${esc(sec.data?.imageAlt || sec.heading || 'Featured product')}" style="border-radius:24px;aspect-ratio:4/5;object-fit:cover"/></figure>
<!-- /wp:image -->
</div>
<!-- /wp:column -->
</div>
<!-- /wp:columns -->
</section>
<!-- /wp:group -->`;
}

function heroCentered(sec, img) {
  return `<!-- wp:cover {"url":"${img('banner', 2)}","dimRatio":50,"overlayColor":"text","minHeight":520,"minHeightUnit":"px","align":"wide","style":{"spacing":{"padding":{"top":"96px","bottom":"96px"}}},"layout":{"type":"constrained"}} -->
<div class="wp-block-cover alignwide" style="padding-top:96px;padding-bottom:96px;min-height:520px"><span aria-hidden="true" class="wp-block-cover__background has-text-background-color has-background-dim"></span><img class="wp-block-cover__image-background" alt="" src="${img('banner', 2)}" data-object-fit="cover"/>
<div class="wp-block-cover__inner-container">
<!-- wp:heading {"textAlign":"center","level":1,"textColor":"background"} -->
<h1 class="wp-block-heading has-text-align-center" style=\"color:var(--wp--preset--color--background)\">${esc(sec.heading || 'Welcome')}</h1>
<!-- /wp:heading -->
<!-- wp:paragraph {"align":"center","textColor":"background","fontSize":"medium"} -->
<p class=\"has-text-align-center has-medium-font-size\" style=\"color:var(--wp--preset--color--background)\">${esc(sec.body || '')}</p>
<!-- /wp:paragraph -->
<!-- wp:buttons {"layout":{"type":"flex","justifyContent":"center"}} -->
<div class="wp-block-buttons">
<!-- wp:button {"backgroundColor":"background","textColor":"contrast"} -->
<div class="wp-block-button"><a class="wp-block-button__link has-contrast-color has-base-background-color has-text-color has-background wp-element-button" href="/shop/">${esc(sec.ctaLabel || 'Shop now')}</a></div>
<!-- /wp:button -->
</div>
<!-- /wp:buttons -->
</div></div>
<!-- /wp:cover -->`;
}

function productGrid(sec, _img, shopTitle) {
  const cat = Array.isArray(sec.data?.category) ? esc(sec.data.category[0]) : '';
  const link = cat ? `/product-category/${cat.toLowerCase().replace(/[^a-z0-9]+/g, '-')}/` : '/shop/';
  return `<!-- wp:group {"tagName":"section","align":"wide","style":{"spacing":{"padding":{"bottom":"clamp(40px,6vw,72px)"}}},"layout":{"type":"constrained"}} -->
<section class="wp-block-group alignwide" style="padding-bottom:clamp(40px,6vw,72px)">
<!-- wp:group {"layout":{"type":"flex","justifyContent":"space-between","flexWrap":"wrap"},"style":{"spacing":{"margin":{"bottom":"36px"}}}} -->
<div class="wp-block-group" style="margin-bottom:36px">
<!-- wp:heading {"level":2} -->
<h2 class="wp-block-heading">${esc(sec.heading || shopTitle)}</h2>
<!-- /wp:heading -->
<!-- wp:paragraph -->
<p><a href="${link}"><strong>View all \u2192</strong></a></p>
<!-- /wp:paragraph -->
</div>
<!-- /wp:group -->
<!-- wp:woocommerce/product-new {"columns":3,"rows":2,"align":"wide"} /-->
</section>
<!-- /wp:group -->`;
}

function categoryTiles(sec, img) {
  const cats = Array.isArray(sec.data?.categories) ? sec.data.categories : [];
  if (!cats.length) return '';
  const cols = cats
    .map(
      (c, i) => `<!-- wp:column -->
<div class="wp-block-column sf-tile">
<!-- wp:image {"aspectRatio":"4/3","scale":"cover","style":{"border":{"radius":"16px"}}} -->
<figure class="wp-block-image has-custom-border"><a href="/shop/"><img src="${img('category', i + 3)}" alt="${esc(c)}" style="border-radius:16px;aspect-ratio:4/3;object-fit:cover"/></a></figure>
<!-- /wp:image -->
<!-- wp:heading {"textAlign":"center","level":3,"style":{"spacing":{"margin":{"top":"18px"}}}} -->
<h3 class="wp-block-heading has-text-align-center" style="margin-top:18px">${esc(c)}</h3>
<!-- /wp:heading -->
</div>
<!-- /wp:column -->`
    )
    .join('\n');
  return `<!-- wp:group {"tagName":"section","align":"wide","style":{"spacing":{"padding":{"bottom":"clamp(40px,6vw,72px)"}}},"layout":{"type":"constrained"}} -->
<section class="wp-block-group alignwide" style="padding-bottom:clamp(40px,6vw,72px)">
<!-- wp:heading {"textAlign":"center","level":2,"style":{"spacing":{"margin":{"bottom":"40px"}}}} -->
<h2 class="wp-block-heading has-text-align-center" style="margin-bottom:40px">${esc(sec.heading || 'Browse categories')}</h2>
<!-- /wp:heading -->
<!-- wp:columns {"style":{"spacing":{"blockGap":"28px"}}} -->
<div class="wp-block-columns">
${cols}
</div>
<!-- /wp:columns -->
</section>
<!-- /wp:group -->`;
}

function testimonials(sec) {
  const isCustom = Array.isArray(sec.data?.testimonials) && sec.data.testimonials.length > 0;
  const items = isCustom
    ? sec.data.testimonials.slice(0, 3)
    : [
        { quote: 'Absolutely love these products. My skin has never felt better.', author: 'Amelia R.' },
        { quote: 'Fast shipping, beautiful packaging, gorgeous textures.', author: 'Sofia L.' },
        { quote: 'Clean ingredients and visible results within weeks.', author: 'Dana K.' }
      ];
  const sampleLabel = !isCustom
    ? `\n<!-- wp:paragraph {"align":"center","style":{"typography":{"fontSize":"0.8rem"}}} -->
<p class="has-text-align-center" style="font-size:0.8rem;opacity:0.7;margin-top:28px"><em>Sample reviews — replace with real customer reviews before launch</em></p>
<!-- /wp:paragraph -->`
    : '';
  const cols = items
    .map(
      (t) => `<!-- wp:column -->
<div class="wp-block-column">
<!-- wp:group {"style":{"color":{"background":"var:preset|color|secondary"},"spacing":{"padding":{"top":"34px","bottom":"34px","left":"30px","right":"30px"}},"border":{"radius":"20px"}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group sf-quote-card has-secondary-background-color has-background" style="border-radius:20px;padding-top:34px;padding-right:30px;padding-bottom:34px;padding-left:30px">
<!-- wp:paragraph {"textColor":"primary","style":{"typography":{"letterSpacing":"4px"}}} -->
<p class="has-primary-color has-text-color" style="letter-spacing:4px">\u2605\u2605\u2605\u2605\u2605</p>
<!-- /wp:paragraph -->
<!-- wp:quote {"style":{"typography":{"fontStyle":"normal"}}} -->
<blockquote class="wp-block-quote"><p>${esc(t.quote)}</p><cite>${esc(t.author)}</cite></blockquote>
<!-- /wp:quote -->
</div>
<!-- /wp:group -->
</div>
<!-- /wp:column -->`
    )
    .join('\n');
  return `<!-- wp:group {"tagName":"section","align":"wide","style":{"spacing":{"padding":{"top":"clamp(48px,7vw,88px)","bottom":"clamp(48px,7vw,88px)"}},"color":{"background":"var:preset|color|secondary"},"layout":{"type":"constrained"}} -->
<section class="wp-block-group alignwide has-secondary-background-color has-background" style="padding-top:clamp(48px,7vw,88px);padding-bottom:clamp(48px,7vw,88px)">
<!-- wp:heading {"textAlign":"center","level":2,"style":{"spacing":{"margin":{"bottom":"44px"}}}} -->
<h2 class="wp-block-heading has-text-align-center" style="margin-bottom:44px">${esc(sec.heading || 'What customers say')}</h2>
<!-- /wp:heading -->
<!-- wp:columns {"align":"wide","style":{"spacing":{"blockGap":"28px"}}} -->
<div class="wp-block-columns alignwide">
${cols}
</div>
<!-- /wp:columns -->${sampleLabel}
</section>
<!-- /wp:group -->`;
}

function faqAccordion(sec) {
  const items = Array.isArray(sec.data?.faq) ? sec.data.faq : [];
  if (!items.length) return '';
  const body = items
    .map(
      (f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`
    )
    .join('\n');
  return `<!-- wp:group {"tagName":"section","align":"wide","style":{"spacing":{"padding":{"bottom":"clamp(40px,6vw,72px)"}}},"layout":{"type":"constrained"}} -->
<section class="wp-block-group alignwide sf-section-pad">
<!-- wp:columns -->
<div class="wp-block-columns">
<!-- wp:column {"width":"38%"} -->
<div class="wp-block-column" style="flex-basis:38%">
<!-- wp:heading {"level":2} -->
<h2 class="wp-block-heading">${esc(sec.heading || 'Frequently asked questions')}</h2>
<!-- /wp:heading -->
</div>
<!-- /wp:column -->
<!-- wp:column -->
<div class="wp-block-column sf-faq">
<!-- wp:html -->
${body}
<!-- /wp:html -->
</div>
<!-- /wp:column -->
</div>
<!-- /wp:columns -->
</section>
<!-- /wp:group -->`;
}

function richText(sec, img) {
  const paras = String(sec.body || '')
    .split(/\n\s*\n/)
    .filter(Boolean);
  const col = (inner) => inner;
  const left = paras.slice(0, Math.ceil(paras.length / 2));
  const right = paras.slice(Math.ceil(paras.length / 2));
  const toParas = (arr) =>
    arr.map((p) => `<!-- wp:paragraph {"style":{"typography":{"lineHeight":"1.75","fontSize":"1.05rem"}}} -->\n<p style="line-height:1.75;font-size:1.05rem">${esc(p.trim())}</p>\n<!-- /wp:paragraph -->`).join('\n');
  return `<!-- wp:group {"tagName":"section","align":"wide","style":{"spacing":{"padding":{"bottom":"clamp(40px,6vw,72px)"}}},"layout":{"type":"constrained"}} -->
<section class="wp-block-group alignwide" style="padding-bottom:clamp(40px,6vw,72px)">
${sec.heading ? `<!-- wp:heading {"level":2,"style":{"spacing":{"margin":{"bottom":"32px"}}}} -->\n<h2 class="wp-block-heading" style="margin-bottom:32px">${esc(sec.heading)}</h2>\n<!-- /wp:heading -->` : ''}
<!-- wp:columns {"style":{"spacing":{"blockGap":"48px"}}} -->
<div class="wp-block-columns">
<!-- wp:column -->
<div class="wp-block-column">
${col(toParas(left))}
</div>
<!-- /wp:column -->
<!-- wp:column -->
<div class="wp-block-column">
${paras.length > 1 ? col(toParas(right)) : ''}
</div>
<!-- /wp:column -->
</div>
<!-- /wp:columns -->
</section>
<!-- /wp:group -->`;
}

function ctaBanner(sec, img) {
  return `<!-- wp:cover {"url":"${img('banner', 5)}","dimRatio":60,"overlayColor":"primary","minHeight":380,"minHeightUnit":"px","align":"wide","style":{"spacing":{"padding":{"top":"80px","bottom":"80px"}}},"layout":{"type":"constrained"}} -->
<div class="wp-block-cover alignwide" style="padding-top:80px;padding-bottom:80px;min-height:380px"><span aria-hidden="true" class="wp-block-cover__background has-primary-background-color has-background-dim"></span><img class="wp-block-cover__image-background" alt="" src="${img('banner', 5)}" data-object-fit="cover"/>
<div class="wp-block-cover__inner-container">
<!-- wp:heading {"textAlign":"center","level":2,"textColor":"background"} -->
<h2 class="wp-block-heading has-text-align-center" style=\"color:var(--wp--preset--color--background)\">${esc(sec.heading || 'Ready when you are')}</h2>
<!-- /wp:heading -->
<!-- wp:buttons {"layout":{"type":"flex","justifyContent":"center"}} -->
<div class="wp-block-buttons">
<!-- wp:button {"backgroundColor":"background","textColor":"contrast"} -->
<div class="wp-block-button"><a class="wp-block-button__link has-contrast-color has-base-background-color has-text-color has-background wp-element-button" href="/shop/">${esc(sec.ctaLabel || 'Start shopping')}</a></div>
<!-- /wp:button -->
</div>
<!-- /wp:buttons -->
</div></div>
<!-- /wp:cover -->`;
}

export function makeSectionRenderer(imagePack) {
  const img = (collection, seedNum) => {
    const c = imagePack.collections[collection] ?? { seedPrefix: 'sf', defaultSize: [800, 600] };
    return imagePack.baseUrl
      .replace('{seed}', `${c.seedPrefix}-${seedNum}`)
      .replace('{w}', c.defaultSize[0])
      .replace('{h}', c.defaultSize[1]);
  };

  const shopTitle = imagePack.shopGridTitle || 'Bestsellers';

  return function sectionMarkup(section) {
    switch (section.pattern) {
      case 'hero-split': return heroSplit(section, img);
      case 'hero-centered': return heroCentered(section, img);
      case 'product-grid-3': return productGrid(section, img, shopTitle);
      case 'category-tiles': return categoryTiles(section, img);
      case 'testimonial-row': return testimonials(section);
      case 'faq-accordion': return faqAccordion(section);
      case 'rich-text': return richText(section, img);
      case 'cta-banner': return ctaBanner(section, img);
      default: throw new Error(`Unknown section pattern "${section.pattern}"`);
    }
  };
}



