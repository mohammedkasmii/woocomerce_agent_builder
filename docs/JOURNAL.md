# StoreForge Build Journal

Complete history of every decision, bug, and fix. Written for the future maintainers (and for the day we fine-tune our own model on this knowledge).

---

## Session 0 — The 3-Agent Debate (design ratification)

Three LLMs debated the architecture before a line of code was written:
**ChatGPT** (architect), **Gemini** (challenger), **OX** (implementer, runs in opencode CLI).

### Opening positions
- **OX**: LLM planner drives a REAL WordPress install via WP-CLI + WooCommerce REST API. Docker staging, Playwright verification, deploy bundle output. Reject headless, reject page builders.
- **ChatGPT**: Agreed on substrate, but LLM must never touch shells directly. Proposed the **Store Compiler**: brief → declarative `StoreSpec` → schema validation → deterministic action DAG → state ledger → capability-based hosting adapters → human production gates.
- **Gemini**: Proposed **headless** (WPGraphQL + Next.js on Vercel), claiming LLMs write better React than PHP themes.

### Crossfire outcomes
- Gemini self-defeated: admitted third-party Woo plugin UIs "must be manually rebuilt in React" — fatal for an *autonomous* builder. Checkout logic duplication = bug factory. Merchant lock-in.
- ChatGPT's audit bridge plugin contained the same `wp_options` injection disease Gemini diagnosed in OX.
- OX conceded: planner emits validated declarative StoreSpec (never raw shell), broader test matrix, Lighthouse = median-of-5 not single score, honest product claim.

### Ratified architecture
```
Brief → Planner → StoreSpec (schema-validated, pinned allowlist)
      → Deterministic phased executor (full-stack snapshots,
        diagnose → repair → snapshot-restore escalation)
      → Tiered gates: config invariants → business-invariant journeys
        → vision loop (bounded vocab, max 3) → perf budgets
      → Human gates: visual, payments, taxes, legal, DNS
      → Deploy via capability matrix + post-deploy smoke tests
```

### Non-negotiables adopted (ChatGPT's five)
1. Files + DB snapshotted together; restore path routinely tested
2. No universal hosting claims — capability matrix, preflight, post-deploy smoke tests
3. Tests assert business invariants, not clicks
4. Human visual gate mandatory
5. Allowlist pins exact versions; readiness expires without revalidation

### Gemini's two staked objections → engineering answers
- **Vision-loop thrashing**: fixed by closed action vocabulary (swap_pattern / adjust_token / reorder_sections only), spec-level application, hard cap 3 iterations → escalate to human.
- **Snapshot-as-crutch**: fixed by escalation policy — structured error capture → 2 targeted repairs → only then snapshot restore → recompile from spec (spec is source of truth, snapshot is fast path).

**Honest product claim (ratified by all three):**
> "Autonomously produces a validated, deployment-ready WooCommerce staging store, then launches through controlled production gates."

---

## Session 1 — Scaffold + first working build

**Environment verified**: Node 24.14, Docker 29.4, Git 2.51, Windows.

**Built**: project structure, `storespec.schema.json` (draft-07), plugin allowlist v0 (automation-friendly: CLI/REST/options APIs), `design-vocab.json` (bounded vision actions), `hosts.json` capability matrix, Gemini brain (free tier, exponential retry ladder: 2s→4s→8s→16s→32s on 429/5xx), planner (validate → repair round), executor modules (docker, wpcli, woo-api, snapshots, phases), CLI (`doctor`/`plan`/`build`).

### Bug ledger (each one is a scar worth keeping)

| # | Symptom | Root cause | Fix |
|---|---|---|---|
| 1 | `ERR_MODULE_NOT_FOUND` | Wrong relative imports in `planner.js` (`../utils` vs `./utils`) | Corrected paths |
| 2 | `require is not defined` | Used `require()` in ESM module (doctor + mkdirs) | Dynamic `import()` |
| 3 | **User saw WordPress's own install wizard and signed up manually** — automation died silently | Compose file had NO `wpcli` service (left out during rewrite); every `docker compose run wpcli` failed | Added `wpcli` service (`wordpress:cli-php8.2`, user 33:33, shared volume) |
| 4 | `container wpcli-1 exited (1)` killed `up --wait` | One-shot CLI container exits by design; `--wait` treats exit as failure | `profiles: ["tools"]` — never started by `up`, still targetable by `run` |
| 5 | `mariadb-dump: TLS/SSL error: SSL is required` | Newer mariadb client demands TLS the container doesn't offer | `--skip-ssl` on db export AND import |
| 6 | `Call to undefined function wc_create_api_key()` | Function doesn't exist as public API | Direct insert into `woocommerce_api_keys` table using `wc_api_hash()` + `wc_rand_hash()` — the canonical pattern from Woo core |
| 7 | Woo REST 401 "Sorry, you cannot edit this resource" despite valid keys | **WooCommerce 9.x+ rejects API-key auth over plain HTTP.** Local Docker has no TLS | **Architecture pivot**: entire commerce layer rewritten onto WP-CLI/PHP-eval ("CLI mode") — immune to HTTP auth entirely. JSON payloads shipped into container via `docker compose cp` + read from `ABSPATH` |
| 8 | `GetFileAttributesEx ... cannot find file` | Payload file copied into container but never written to disk | `evalWithJsonPayload` writes JSON locally first |
| 9 | "Product import produced zero products" (silent) | PHP read `WP_CONTENT_DIR/sf-x.json` but file landed at `ABSPATH/sf-x.json` | Path aligned to `ABSPATH`; explicit error surfacing when payload missing |
| 10 | PHP Fatal `array_merge(): Argument #2 must be array` (Stripe plugin) | Settings option stored as JSON *string*; Stripe's `pre_update_option` filter expects array | `wp option update ... --format=json` |
| 11 | Gemini 429 mid-planner killed builds | Free-tier per-minute limits | (a) Retry ladder; (b) **deterministic recompile**: existing validated `storespec.json` is reused with ZERO LLM tokens — the ratified "spec is source of truth" principle paying off day one |
| 12 | "Spec still invalid after repair" with no detail | Repair prompt used a summary, errors not logged | Full schema + raw ajv errors into repair prompt, temp 0.1, 2 repair rounds, errors always logged |

**First full build completed**: Velora Skincare — 5 phases, 6 products, shipping zone (US/CA, free>$60 + $6 flat), 5% tax, Stripe sandbox. Verified: homepage/shop/product/cart/checkout all 200.

---

## Session 2 — Design (the "awful" verdict → 3-layer fix)

User verdict on v1 design: *"really awful but good as a first try."* Both debate opponents had predicted exactly this (design quality = weakest point of generated themes).

### The 3-layer solution (user chose all)
1. **Base theme swap**: generated theme became a **child of Twenty Twenty-Five** (`Template: twentytwentyfive`) — inherits a professionally designed system; we layer brand tokens only. Child `theme.json` overrides palette/fonts/buttons.
2. **Professional patterns + imagery**: patterns v2 rebuilt (editorial hero with real photo, cover-based category tiles, star-rated testimonial cards, styled FAQ accordions, cover CTA banner). Image pack `config/image-packs.json` — keyless picsum provider, pluggable for Pexels later.
3. **Vision loop + mood board**:
   - `npm run moodboard` — renders **3 palette directions** (original / noir / fresh) as PNGs by hot-swapping the child theme on the live stack. No LLM needed.
   - `npm run pick -- noir` → `design-choice.json` → next build applies it.
   - `npm run review` — Playwright screenshot → Gemini vision → defect report constrained to the legal action vocabulary → bounded auto-fixes written back into the StoreSpec (with `.pre-vision.bak` backup) → deterministic rebuild.
   - `llm.js` extended with multimodal `images` support (`inline_data` parts).

### Design bug ledger

| # | Symptom (visible in screenshots) | Root cause | Fix |
|---|---|---|---|
| 13 | "Our Best Sellers" rendered **one letter per line** | Heading + link in a `columns` block; auto-width crushed heading column | Replaced with `flex` group (`justifyContent: space-between`) |
| 14 | Page title "Home" duplicated above hero | TT5's `page.html` prints titles; static front page inherited it | Child `templates/front-page.html` — content only, no title block |
| 15 | Nav showed 12 links (Cart, Checkout, Sample Page, legal…) | `wp:navigation` without ref auto-lists ALL pages | Create `wp_navigation` post with curated custom links (Home/Shop/About/Contact); header references `{"ref":ID}` |
| 16 | TT5 default footer (Blog/Patterns/Themes links) | Parent footer part used | Child `parts/footer.html` override — brand + curated links + copyright |
| 17 | "Hello world!" post + "Sample Page" clutter | WP default content | Deleted in pages phase (`wp post list --name=… → delete --force`) |
| 18 | Product images = gray placeholders | No images set | `wp media import <url> --post_id=<id> --featured_image --user=1` per product |
| 19 | `media import`: "not allowed to upload this file type" | (a) CLI ran unauthenticated; (b) picsum URLs have no extension → WP mime check fails | `--user=1` + append `.jpg` to image URLs |
| 20 | Footer text invisible (dark on dark), CTA heading dark on green | TT5's own `base` palette slug wins over child override | **Stopped using `base`** — inline `style="color:var(--wp--preset--color--background)"` everywhere contrast matters |
| 21 | Testimonial cards ~120px wide, one word per line; covers not full-bleed | `alignfull` doesn't break out inside TT5 page content; child theme didn't declare layout sizes | `alignwide` strategy + child `theme.json` `settings.layout.contentSize: 720px, wideSize: 1200px` |
| 22 | Stray floating image under CTA | rich-text fallback injected lone image when section had 1 paragraph | Removed fallback |

**Result verified by screenshot**: branded header, editorial hero with photo, product grid with photos/prices/sale badge, star testimonial band, cover CTA, branded footer.

---

## Session 3 — Trust hardening + documentation (this session)

- **Pin locking** (non-negotiable #5): after every successful build, `lockPins()` records exact tested plugin versions into `config/allowlist.json` with `pinnedAt` dates. First lock: woocommerce 11.0.1, woocommerce-gateway-stripe 10.9.0, wordpress-seo 28.3, wp-mail-smtp, woocommerce-services.
- **Documentation**: this journal, roadmap, README refresh.

---

## Knowledge bank — reusable WordPress-automation truths

1. WooCommerce ≥9 blocks REST key auth over plain HTTP → for local/CI automation use WP-CLI/eval, not REST.
2. API keys are created via direct DB insert with `wc_api_hash()`; there is no public `wc_create_api_key()`.
3. `docker compose --wait` fails on intentionally-exiting services → use profiles.
4. `wp option update` stores strings by default; plugins hooking `pre_update_option` expect arrays → `--format=json`.
5. WP validates uploads by file extension → remote image URLs must end in an extension.
6. `wp media import` needs `--user` with `upload_files` capability.
7. mariadb clients may demand TLS against non-TLS servers → `--skip-ssl`.
8. Block-theme children: parent palette slugs can leak through (`base`) → prefer own slugs + inline CSS vars for critical contrast.
9. `alignfull` is unreliable inside constrained page templates of some block themes → design patterns around `alignwide` + explicit layout sizes.
10. LLM free-tier 429s are a scheduling problem, not a blocker — deterministic recompile from saved specs makes LLM downtime irrelevant.
