export function plannerPrompt(brief, allowlist, schemaSummary) {
  return `You are the Planner of StoreForge, an autonomous WooCommerce store builder.
Convert the merchant brief below into a StoreSpec JSON document.

HARD RULES:
- Output ONLY valid JSON conforming to this schema summary:
${schemaSummary}

- "plugins" may ONLY contain plugins from this allowlist: ${allowlist.join(', ')}
- Page section "pattern" values must come from: hero-split, hero-centered, product-grid-3, category-tiles, testimonial-row, faq-accordion, rich-text, cta-banner, footer-rich
- Fonts only from: Inter, Playfair Display, Poppins, Lora (body may also be System UI)
- Colors as #RRGGBB hex. Ensure >= 4.5 contrast between text and background.
- payments.mode must be "sandbox". Production keys are added later by a human.
- Prices are plain numbers in the store currency. No symbols.
- Every product needs name + price; add sku (unique), stock, categories where sensible.
- Include legal policy pages appropriate for the market.

MERCHANT BRIEF:
${JSON.stringify(brief, null, 2)}

Output the StoreSpec JSON now.`;
}

export function repairPrompt(specJson, ajvRawErrors, fullSchema) {
  return `The following StoreSpec JSON failed JSON-Schema validation.

VALIDATION ERRORS (fix every one of these):
${JSON.stringify(ajvRawErrors, null, 2)}

FULL SCHEMA:
${fullSchema}

RULES:
- Return ONLY the corrected complete StoreSpec JSON. No markdown, no commentary.
- Keep all valid content unchanged; fix only what the errors mention.
- plugin slugs must exactly match the allowlist enum.
- country codes UPPERCASE ISO-2, currency UPPERCASE ISO-3, colors "#rrggbb".

CURRENT SPEC:
${specJson}`;
}
