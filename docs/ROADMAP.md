# StoreForge Roadmap

> **Execution now follows [`docs/REPAIR-PLAN.md`](REPAIR-PLAN.md)** — the consolidated fix list from three independent audits.

Status: **v0.2** — full pipeline works end-to-end; design system v3 shipped; trust-hardening in progress.

---

## ✅ Shipped (what exists today)

- 3-agent-debated architecture, ratified with 5 non-negotiables
- Planner: brief → StoreSpec, schema-validated, 2 repair rounds, few-shot ready
- Gemini brain (free tier) with 429/5xx retry ladder + multimodal vision support
- Deterministic recompile: existing spec = zero-token rebuilds
- Executor: Docker WP staging, 7 phases (plugins → theme → pages → store-config → products → shipping-tax → payments)
- Full-stack snapshots (DB + wp-content) before every phase; diagnose → repair(2) → restore escalation
- Commerce via WP-CLI/PHP-eval (immune to HTTP-auth blocks), SKU-idempotent imports
- Child-of-TwentyTwentyFive theme generator: brand tokens, fonts, curated nav, branded footer, front-page template
- Pattern library v2: editorial hero, product grid, category tiles, testimonials, FAQ, CTA — with imagery
- Product featured images (sideloaded)
- Mood board (3 palette directions, zero LLM) + pick-to-apply
- Vision review loop (bounded vocabulary, spec-level fixes, backup + rebuild) — Gemini quota permitting
- Pin locking: allowlist auto-records tested versions
- Verified output: homepage/shop/product/cart/checkout 200, business config live

---

## 🔜 Next up

### Tomorrow — Local brain (Ollama) — *decided, design agreed*
- [ ] Install Ollama + `qwen2.5:14b` (planner) + `llama3.2-vision:11b` (review)
- [ ] `src/brain/ollama.js` provider (~50 lines, OpenAI-compatible endpoint)
- [ ] Router in `llm.js`: `STOREFORGE_BRAIN=auto|ollama|gemini` (auto = Ollama first, Gemini fallback)
- [ ] **Schema-constrained decoding**: pass `storespec.schema.json` as Ollama `format` → schema-valid specs by construction
- [ ] Few-shot golden example (Velora spec) embedded in planner prompt
- [ ] Vision review via local multimodal model

### Verification hardening — *ratified non-negotiables not yet built*
- [ ] **Playwright business-invariant gates**: add-to-cart, cart math includes tax, coupon application, checkout reaches payment method, guest vs registered, stock decrements after order, sale price display, mobile layout
- [ ] **Snapshot restore drill**: snapshot → destructive change → restore → assert store identical + functional (scripted, repeatable)
- [ ] Lighthouse budgets: median of 5 samples, gate on thresholds (perf ≥ 80 target)
- [ ] Accessibility pass (axe-core): contrast, landmarks, alt text

### Imagery quality
- [ ] Curated skincare-relevant image pack (hand-picked Unsplash URLs, license-safe) — replaces random picsum
- [ ] Pexels provider (free key) for keyword-matched photos: "skincare serum bottle" per product
- [ ] Optional: brief-level `imageUrls` so clients supply real product shots

### Delivery path (first real client)
- [ ] **Export bundle adapter** (`hosts.json` profile `export-only`): zip = DB dump + wp-content + setup script + README
- [ ] **SSH + WP-CLI deploy adapter** with preflight checks (ssh, wp-cli, php version, db creds) + post-deploy smoke tests
- [ ] Launch-gate checklist command: interactive human gates (payments live, taxes, legal, DNS, visual)

---

## 🧭 Later (future development)

- **Fine-tuned model**: every successful build produces a (brief → validated spec) training pair. At ~50 pairs, QLoRA fine-tune on rented GPU → custom Ollama Modelfile → StoreForge-branded specialist planner
- **Multi-store workspace**: `storeforge store list|switch|archive`, shared image packs, per-client cost tracking
- **Client wizard**: local web UI (served by the CLI) where a non-technical merchant writes the brief, watches phases stream, picks mood board, signs launch gates
- **Update revalidation job** (non-negotiable #5 completion): scheduled check — new plugin versions vs pins, security advisories, compat re-run
- **Managed-host adapters**: Kinsta/WPEngine APIs behind preflight capability checks
- **Order-flow verification**: sandbox Stripe test transaction end-to-end (test cards), refund flow, webhook receipt
- **Headless tier** (optional premium): the debated Next.js storefront as an opt-in add-on for clients needing bespoke frontends — built ON the same StoreSpec, not instead of it
- **SaaS-ification**: if client work proves demand — hosted control plane, per-store billing, template marketplace

---

## 💰 External dependencies (need human/money — blocked by design, gated)

| Item | Gate |
|---|---|
| Production hosting per store | Client pays; SSH adapter targets it |
| Live Stripe/PayPal keys | Human launch gate |
| Legal policy text review | Human launch gate |
| Domain/DNS | Human launch gate |
| Gemini paid tier (optional quality boost) | Only if free tier + Ollama prove insufficient |

---

## Known debts (small, honest)

- Testimonial cards could use 2-column layout on narrow content
- `snapshots.restore()` fallback path has an unused legacy branch — clean up
- `doctor` doesn't check Ollama yet (added with the Ollama session)
- README screenshots section: add before/after PNGs
- No CI yet (GitHub Actions: syntax check + build smoke on push)
