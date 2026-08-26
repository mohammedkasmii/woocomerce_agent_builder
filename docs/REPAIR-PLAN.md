# StoreForge Repair Plan — Tri-Review Consolidation

Consolidated from three independent audits (ChatGPT, Claude, Gemini) + OX verification pass.
Every item below was **verified against the actual code** before inclusion; overclaims from
reviewers are marked as such and excluded or downgraded.

**Source legend:** `[C]` ChatGPT · `[L]` Claude · `[G]` Gemini · `[OX]` self-found
**Convergence stat:** 9 findings appeared in all three audits independently — treated as ground truth.

**Ollama note:** items marked `⚡ollama` share infrastructure with the local-brain integration
planned next. Doing them first means the Ollama session is mostly plug-in, not rework.

---

## Phase A — Security & Critical Correctness (P0)

> Nothing else matters until arbitrary code execution and false safety claims are gone.

- [x] **FIX-001 — PHP injection in `configureTax`** `🔴` `[C][L][G]`
  `src/executor/woo-api.js` — `rateName` interpolated into single-quoted PHP; backslash not
  escaped → string break-out → code execution inside the container. Crafted StoreSpec = exploit.
  **Fix:** route tax rate through the existing `evalWithJsonPayload` JSON-drop pattern. No
  string-built PHP with spec data, anywhere.
  **Verify:** spec with `rateName: "x\\'; system('id'); //"` builds cleanly, tax row correct.

- [x] **FIX-002 — PHP interpolation in `ensureNavigation`** `🔴` `[L]`
  `src/executor/theme.js` — `JSON.stringify(content)` embedded into a *double-quoted* PHP
  string. PHP evaluates `$var` and `{$expr}` inside double quotes; a page title containing
  `$` or `{$` breaks or injects. `JSON.stringify` does not protect PHP context.
  **Fix:** same JSON-payload pattern as FIX-001.
  **Verify:** page titled `Save {$100} Now & More` builds; nav labels literal.

- [x] **FIX-003 — Payload/temp files served from public webroot** `🟠` `[G]`
  `sf-*.json`, `sf-theme.tar` land in `/var/www/html/` → publicly downloadable mid-build;
  linger forever if cleanup fails.
  **Fix:** drop payloads to `/tmp/` inside container; cleanup in `finally` without swallow;
  same for theme tar.
  **Verify:** during a build, `curl /tmp/sf-products.json` → 404; after build, no `sf-*` files.

- [x] **FIX-004 — `restore()` is DB-only; files never restored; failure swallowed** `🔴` `[C][L][G]`
  `snapshots.js` creates `wp-content.tar` but restore never extracts it; `phases.js` does
  `.catch(() => {})` on restore. Violates ratified non-negotiable #1.
  **Fix:** restore = db import + tar extract over `wp-content` + post-restore verification
  (wp core version + option read); propagate restore failure as build failure.
  **Verify:** scripted drill — snapshot → mutate (delete theme, change option) → restore →
  assert both DB and files match snapshot. Drill becomes a permanent script (`npm run drill`).

- [x] **FIX-005 — Docker publishes on 0.0.0.0** `🟠` `[C][L][G]`
  Staging stores reachable on all interfaces, predictable ports, known admin user.
  **Fix:** `"127.0.0.1:${port}:80"` in compose template.
  **Verify:** `docker ps` shows `127.0.0.1:8084->80`.

- [x] **FIX-006 — Weak admin credentials + secret leakage into logs** `🟠` `[C][G]`
  `Math.random()` password; WP-CLI errors echo full arg vectors (incl. passwords).
  **Fix:** `crypto.randomBytes` base64url password (16 chars); error sanitizer that redacts
  `--admin_password=…`, `--title=…` arg values in thrown messages.
  **Verify:** forced failure log contains `--admin_password=[REDACTED]`.

- [x] **FIX-007 — PayPal: schema-valid, prompt-suggested, unimplemented** `🟠` `[C][L]`
  Guaranteed failure at the last phase after everything else succeeded.
  **Fix:** remove `paypal` from schema enum + `schemaSummary` + planner prompt. Re-add when
  an automation profile exists.
  **Verify:** planner cannot emit paypal; schema test asserts rejection.

- [x] **FIX-008 — No semantic validation layer** `🟠` `[C]`
  Schema accepts `plugins: []` + any gateway + `mode: live`. Structural validity ≠ buildable spec.
  **Fix:** post-schema semantic pass in `planner.js`: woocommerce required; gateway stripe ⇒
  stripe plugin in list; `mode: live` rejected at plan time (live is a human launch gate, by
  ratified design); unique SKUs; sale ≤ regular; page slugs unique; front page explicitly
  marked (`"home": true` on one page — replaces `pages[0]` guess, see FIX-015).
  **Verify:** unit fixtures — each bad spec rejected with a named reason.

- [x] **FIX-009 — Latent shell injection via `sh -c` interpolation** `🟡` `[G]`
  `snapshots.js`/`theme.js` interpolate `name`/slugs into `sh -c` strings. Not attacker-
  controlled today; one refactor away from being so.
  **Fix:** strict slug validation helper (`/^[a-z0-9-]+$/`) applied at every `sh -c` boundary;
  or pass values via env vars into the shell command.
  **Verify:** unit test on the slug validator; audit all `sh -c` call sites.

- [x] **FIX-010 — Gemini API key in query string** `🟠` `[C][G]` `⚡ollama`
  Key leaks via proxy/CDN logs.
  **Fix:** `x-goog-api-key` header. (Do together with FIX-033 provider hardening.)
  **Verify:** request log shows header auth, no key in URL.

---

## Phase B — Determinism, State & Honesty of the Loop (P1)

> The product claim is "same spec + same code = same store." This phase makes it true.

- [x] **FIX-011 — Deterministic upserts everywhere** `🔴` `[C]`
  Today: pages/legal/shipping/tax always create (duplicates on retry); SKU products skip
  instead of update; images re-import. Repair reruns compound side effects.
  **Fix:** stable external IDs in spec (`sku`, `slug`) + upsert semantics per resource:
  pages by slug (update content), shipping zones by name, tax by country+rate lookup,
  products by SKU (create *or update*), featured image set only if missing.
  **Verify:** run `build` twice on same spec; second run = "reconciled, 0 created, N updated",
  DB row counts identical.

- [x] **FIX-012 — Real targeted repair (not blind 3s rerun)** `🟠` `[C]`
  Docs claim "diagnose → repair"; reality is identical retry. Half-failed phases compound.
  **Fix:** repair attempt N receives the captured structured error (phase, step, stderr) and
  calls a repair strategy per step type (e.g., `rest:` errors → re-run single resource;
  `wp:` errors → corrected command via planner only for LLM-owned steps). Depends on FIX-011
  making retries safe.
  **Verify:** injected failure (bad option value) recovers on attempt 2 without duplicates.

- [x] **FIX-013 — Pins must be inputs, not observations** `🔴` `[C][L][G]`
  `pluginInstall` installs latest; `lockPins` rewrites the source policy to match reality —
  inverted, and mutates a version-controlled file during builds.
  **Fix:** executor installs `wp plugin install <slug> --version=<pin>` (fails on drift);
  observed versions go to a *generated* `config/allowlist.lock.json` (git-committed, but
  machine-written); `allowlist.json` changes only via explicit human commit.
  **Verify:** fresh build with old pinned version installs exactly that version; mismatch
  with `--strict-pins` exits non-zero.

- [x] **FIX-014 — Stale-brief cache trap** `🟠` `[G]`
  Edit the brief → `build` silently reuses the old spec. Deterministic recompile with no
  invalidation signal.
  **Fix:** store `briefHash` beside `storespec.json`; on mismatch print loud warning +
  require `--fresh` to replan (or auto-replan with `--replan`). Also: **persist the spec
  generated during `build`** (today only `plan` saves — first-time builds break zero-token
  rebuilds).
  **Verify:** edit brief → build warns and names the flag; build → `storespec.json` exists
  without running `plan`.

- [x] **FIX-015 — Front page by marker, not array order** `🟡` `[L]`
  `pages[0]` silently becomes the front page even if the planner orders differently.
  **Fix:** schema: exactly one page may have `"home": true` (enforced in FIX-008 semantic
  pass); executor uses it.
  **Verify:** spec with home page second → correct front page; two homes → rejected.

- [x] **FIX-016 — Reproducible base images + parent theme pinning** `🟡` `[C][L]`
  Mutable `wordpress:php8.2-apache` / `mariadb:10.11` tags; TT5 presence assumed, never
  installed/pinned.
  **Fix:** pin digests (or dated tags) in compose template; `wp theme install
  twentytwentyfive --version=X` recorded in allowlist.lock alongside plugins.
  **Verify:** fresh build logs exact digests; TT5 version recorded.

- [x] **FIX-017 — Vision loop: single source of truth, real iteration cap** `🟠` `[C][L]`
  `design-vocab.json` loaded and ignored; rules hardcoded in prompt + code (drift risk);
  `cmdReview` is single-shot while docs say "loop, max 3".
  **Fix:** build prompt + action validation FROM `design-vocab.json` (legal actions, max
  iterations, defect schema); `reviewAndFix` runs the loop: screenshot → review → apply →
  re-screenshot → re-review, up to `maxIterations`, then human handoff.
  **Verify:** mutate vocab to forbid `adjust_token` → review rejects one; loop stops at cap.

- [x] **FIX-018 — Computed WCAG contrast gate for `adjust_token`** `🟠` `[C][L][G]`
  "Keep ≥ 4.5 contrast" exists only as an instruction to the model.
  **Fix:** relative-luminance contrast function in `utils/color.js`; reject token swaps that
  drop text/background contrast below bound from `tokenBounds`; unit tests for the math.
  **Verify:** `#ffffff` on `#ffffff` rejected with reason; known pairs pass/fail correctly.

- [x] **FIX-019 — Lexicographic sort in reorder validation** `🟡` `[G]`
  `[...order].sort()` is alphabetical → valid 11-section reorders rejected. (Gemini claimed
  "corruption" — actually fails safe; still wrong.)
  **Fix:** `.sort((a, b) => a - b)`.
  **Verify:** 11-section permutation accepted.

- [x] **FIX-020 — Crash-proof JSON parsing in review** `🟡` `[G]`
  `JSON.parse("")` when the model returns no object → ugly top-level failure.
  **Fix:** reuse planner's `safeParse`; return structured "review failed, no actions" state.
  **Verify:** mocked empty response → graceful message.

- [x] **FIX-021 — Compile Ajv once** `🟡` `[C][G]`
  Schema recompiled on every validation incl. inside repair loop.
  **Fix:** module-level compiled validator; export for reuse. `⚡ollama` reuses the same
  compiled schema for constrained decoding.
  **Verify:** validation still rejects fixtures; compile happens once (log or memo).

- [x] **FIX-022 — Repair loop stale-state bug** `🟡` `[G]`
  Unparseable repair → `continue` resends identical spec+errors, burning a round.
  **Fix:** on unparseable repair, retry parse variants once; if still bad, count the round
  and include the parse error in the next repair prompt.
  **Verify:** mocked unparseable-then-valid sequence converges.

---

## Phase C — CLI & API Surface (P1)

- [x] **FIX-023 — `pick` argument order broken** `🟠` `[C]`
  `cmdPick(storeId, variant)` vs documented `pick <variant> [storeId]` — reproduced failure.
  **Fix:** swap to `(variant, storeId?)`; store inferred when only one runtime store exists.
  **Verify:** `npm run pick -- noir` writes design-choice.json.

- [x] **FIX-024 — npm script arg shadowing** `🟠` `[C]`
  Hardcoded `samples/brief.sample.json` swallows `npm run plan -- my.json`.
  **Fix:** scripts pass no positional args; docs use `node src/index.js plan <brief>`; or a
  tiny `--` passthrough handler.
  **Verify:** custom brief flows through npm script.

- [x] **FIX-025 — Node engine mismatch** `🟡` `[C]`
  `engines: >=18` but Playwright 1.62 needs Node ≥20.
  **Fix:** `engines: ">=20"` + doctor check.
  **Verify:** doctor fails on Node 18.

- [x] **FIX-026 — Hardcoded `'velora-skincare'` fallback** `🟡` `[L][G]`
  Cloned repo + `npm run review` silently targets a demo store.
  **Fix:** no silent default — error listing available runtime stores; `--store` flag.
  **Verify:** bare `review` on multi-store runtime errors with store list.

- [x] **FIX-027 — Real argv/flag parsing** `🟡` `[G]`
  Positional-only parsing blocks `--store`, `--fresh`, `--strict-pins`, `--debug`.
  **Fix:** minimal flag parser (no new deps) supporting the flags this plan introduces.
  **Verify:** flags flow to commands.

- [x] **FIX-028 — Teardown + moodboard side-effects** `🟡` `[C][L][G]`
  `down` imported but no `down` command; moodboard leaves last variant live with no warning.
  **Fix:** `npm run down -- <store>`; moodboard prints "live theme currently shows: fresh —
  pick + build to apply your choice"; optionally restore pre-moodboard theme.
  **Verify:** down removes containers; moodboard output includes the notice.

- [x] **FIX-029 — package.json hygiene** `🟡` `[C]`
  Version 0.1 vs CLI 0.2; playwright runtime-imported but devDependency; no LICENSE.
  **Fix:** version 0.2.0; playwright → dependencies (or lazy-optional with clear error);
  add LICENSE (MIT), `bin` entry deferred.
  **Verify:** `npm ls` clean; license file present.

---

## Phase D — Performance & Robustness (P2)

- [ ] **FIX-030 — Container-per-command thrashing** `🟠` `[G]`
  ~50 container lifecycles per build = minutes of pure overhead.
  **Fix:** long-running `wpcli` service (`command: sleep infinity` under `tools` profile,
  started by `up`) + `docker compose exec -T wpcli wp …`; keep `run --rm` as fallback.
  **Verify:** build wall-time drops measurably (log phase durations before/after).

- [ ] **FIX-031 — Browser lifecycle + render waits** `🟡` `[G]`
  New Chromium per screenshot; fixed 1500ms sleep; fonts not awaited.
  **Fix:** singleton browser, per-shot contexts; wait `document.fonts.ready` + network idle
  + image decode; keep sleep as last resort.
  **Verify:** moodboard renders 3 variants on one browser; screenshots font-complete.

- [ ] **FIX-032 — Port allocation: hash-only, no availability check** `🟡` `[C][L][G]`
  50 slots, birthday collisions, confusing Docker errors.
  **Fix:** probe with `net.createServer` listen-check before compose up; increment on clash.
  **Verify:** two stores build concurrently on distinct ports.

- [ ] **FIX-033 — LLM client hardening** `🟠` `[C]` `⚡ollama`
  No timeout/abort, no Retry-After, no finish-reason/blocked-response handling.
  **Fix:** AbortController timeout, honor `Retry-After`, handle `finishReason: SAFETY`,
  max output tokens. Provider interface shaped so Ollama drops in (FIX-041).
  **Verify:** mocked hung socket aborts at timeout; safety block → clean error.

- [ ] **FIX-034 — Sequential blocking media imports** `🟡` `[G]`
  One hung image host stalls the phase.
  **Fix:** small concurrency pool (3) + per-image timeout; failures warn (already do).
  **Verify:** 6 images import with pool; simulated timeout doesn't exceed budget.

- [ ] **FIX-035 — Page content via argv (`ARG_MAX` risk)** `🟡` `[L]`
  **Fix:** write content to payload file (reuse FIX-003 `/tmp/` channel), `wp post create
  --post_content=-` via stdin or eval-file.
  **Verify:** 200KB page content builds.

- [ ] **FIX-036 — 32MB maxBuffer on db operations** `🟡` `[G]`
  **Fix:** snapshot export/import via container-side files (already) — drop host-side
  maxBuffer dependence for big outputs; stream where needed.
  **Verify:** large DB export round-trips.

- [ ] **FIX-037 — Logging: two systems, no redaction, dead `openJournal`** `🟡` `[C][G]`
  **Fix:** one journal writer (phases uses logger's), redact secrets (FIX-006), level from
  env.
  **Verify:** single journal file; redaction test.

- [ ] **FIX-038 — Google Fonts `@import` (privacy + render-blocking)** `🟡` `[G]`
  **Fix:** download fonts at build time into theme `assets/fonts/` + `theme.json`
  `fontFace` declarations; fallback to system stack offline.
  **Verify:** no external font requests in screenshot network log; offline build works.

- [ ] **FIX-039 — Prompt demarcation (injection defense-in-depth)** `🟡` `[G]` `⚡ollama`
  Brief interpolated without data boundary. Schema enums already blunt the worst; harden
  anyway.
  **Fix:** `<merchant_brief>…</merchant_brief>` wrapper + "data not instructions" rule +
  reiterate allowlist constraint post-brief. Shared with Ollama few-shot rework (FIX-044).
  **Verify:** injection-string brief still yields allowlisted spec.

- [x] **FIX-040 — Dead code & drift cleanup** `🟡` `[C][L][G]`
  `openJournal` dead; `down` unused import; `makeTheme` dead `imagePack` param;
  `snapshots.create` discarded 2nd arg; `contrast-70` ghost class; `footer-rich` silent
  fallthrough (render it or drop from vocab); `hosts.json` claims unsupported profiles
  (slim to `docker-local` + `export-only: planned`); `woocommerce-services` reason outdated;
  `.env.example` non-comment lines; scattered dynamic imports.
  **Fix:** one sweep, each with a one-line note in JOURNAL.
  **Verify:** grep audits clean; `node --check` all.

---

## Phase E — Ollama Integration (planned next session; unblocked by A–C)

- [ ] **FIX-041 — Brain router** `⚡`
  `STOREFORGE_BRAIN=auto|ollama|gemini` (auto: Ollama → Gemini fallback). Provider interface
  comes from FIX-033.
- [ ] **FIX-042 — Ollama provider + schema-constrained decoding** `⚡`
  `format: <storespec schema>` (compiled in FIX-021) → schema-valid specs by construction.
  16GB RAM target: `qwen2.5:14b` planner, `llama3.2-vision:11b` reviewer.
- [ ] **FIX-043 — Gemini `responseSchema`** `⚡` `[G]`
  Same compiled schema reused for Gemini native structured output — both brains constrained
  by the identical grammar.
- [ ] **FIX-044 — Few-shot golden example + hardened prompt** `⚡`
  Velora spec as in-prompt exemplar; merges with FIX-039 demarcation.
- [ ] **FIX-045 — Local vision review** `⚡`
  llama3.2-vision via same review loop (FIX-017); quality delta documented.
- [ ] **FIX-046 — Doctor: Ollama checks** `⚡`
  Detect install, running daemon, pulled models; recommend model by RAM.

> Synergy note: FIX-042/043 make invalid-JSON repair rounds (FIX-020/022) rare — but keep
> those fixes; Gemini free tier without responseSchema on old models, and Ollama fallbacks,
> still need graceful paths.

---

## Phase F — Verification Gates (the ratified promise)

- [x] **FIX-047 — Playwright business-invariant suite** `[C]`
  Journeys: add to cart → cart math includes 5% tax → checkout reaches payment
  method → guest → stock decrements → sale badge shows → mobile nav works.
  Gate: build not "complete" until green.
- [x] **FIX-048 — Restore drill as permanent script** `[C][L]`
  `npm run drill` (depends FIX-004): snapshot → destroy theme + mutate DB → restore → assert
  files + DB + functional page 200.
- [x] **FIX-049 — Lighthouse budgets** `[C]`
  Median of runs; gate perf and a11y medians on home + product page via `config/verify-budgets.json`.
- [x] **FIX-050 — Accessibility pass** `[C]`
  Lighthouse a11y ≥ 90 category gate on key pages; contrast, landmarks, alt text; results into build report.
- [x] **FIX-051 — Launch-gate command** `[C]`
  Interactive checklist (payments live keys, taxes reviewed, legal reviewed, DNS, visual
  sign-off) → writes signed `launch-gate.json`.
- [ ] **FIX-052 — Deploy adapters** `[C]`
  `export-only`: zip (DB dump + wp-content + setup script). `ssh-wpcli`: preflight (ssh,
  wp-cli, php, db) → rsync + remote import → post-deploy smoke tests. Update `hosts.json` to
  match reality (only what exists).
- [x] **FIX-053 — Repo infrastructure** `[C]`
  GitHub Actions CI (syntax check + doctor), LICENSE, golden StoreSpec fixture for tests (`samples/storespec.golden.json`, `build --spec`).
- [x] **FIX-054 — Content ethics** `[C]`
  Fabricated testimonials → clearly labeled sample content notice rendered at runtime.

---

## Phase G — Documentation honesty pass (do alongside A)

- [x] **FIX-055 — Align docs with reality** `[C][L]`
  README: soften "verified" until FIX-047; note restore limitation until FIX-004; pins
  described as log until FIX-013; custom-brief usage fixed (FIX-024); Node ≥20.
  JOURNAL: correct `--user=1` claim (code omits it; extension was the real fix); move
  "full-stack snapshots" from shipped → partial until FIX-004; add tri-review session.
  ROADMAP: move "restore drill", "vision loop", "pin enforcement" from future → P0/P1
  references into this plan.

---

## Execution order & sessions

| Session | Items | Outcome |
|---|---|---|
| **S1 (now)** | A1–A10 + G55 | No injection, honest docs, real restore path |
| **S2** | B11–B22 | Deterministic rebuilds proven by double-build test |
| **S3** | C23–C29 + D40 | Clean CLI, honest configs |
| **S4** | E41–E46 | **Ollama local brain** (unblocked, mostly plug-in) |
| **S5** | D30–D39 | Fast builds, robust vision |
| **S6+** | F47–F54 | Verification gates → "validated" claim becomes true |

**Definition of done (per fix):** code change + verification step executed + JOURNAL entry +
this file checkbox ticked.
