# StoreForge

Autonomous WooCommerce store builder. Born from a 3-agent debate (ChatGPT + Gemini + OX), refined by real builds.

**Pipeline:**
```
Brief → Planner LLM → StoreSpec (schema-validated)
      → Deterministic phased executor (full-stack snapshots before every phase)
      → Staging store with HTTP-level checks (Docker)
      → Human launch gates → Deploy
```

**Honest claim:** autonomously produces a staging store with HTTP-level checks; business-invariant gates coming (see roadmap). Production launch passes human gates.

Full history: [`docs/JOURNAL.md`](docs/JOURNAL.md) · Roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md) · Repair plan: [`docs/REPAIR-PLAN.md`](docs/REPAIR-PLAN.md)

---

## Setup (once)

1. Node 20+, Docker Desktop running
2. `npm install` (+ `npx playwright install chromium` for screenshots)
3. **API key (optional but recommended):** copy `.env.example` → `.env`, paste free Gemini key from https://aistudio.google.com/apikey
   - Builds reuse existing specs with **zero tokens**; the key is needed only for *new* plans and vision review
4. `npm run doctor`

## Commands

| Command | What it does |
|---|---|
| `npm run doctor` | environment + key check (enforces Node >= 20) |
| `npm run plan` | brief → StoreSpec (uses `samples/brief.sample.json`; for custom: `node src/index.js plan <file>`) |
| `npm run build` | full build: Docker WP + all phases (including verification) → live staging URL + admin creds (`--fresh`, `--spec`) |
| `npm run verify` | runs Playwright business-invariant journeys + Lighthouse performance & a11y budgets |
| `npm run gates` | interactive human launch gate checklist (`--status` to check existing signature) |
| `npm run down` | tear down Docker containers and volumes for store stack |
| `npm run drill` | snapshot → mutate → restore → assert (restore integrity drill) |
| `npm run moodboard` | renders 3 design directions (original/noir/fresh) as PNGs — no LLM |
| `npm run pick -- noir` | save design choice (`original\|noir\|fresh`); next `build` applies it |
| `npm run review` | screenshot → vision critique → bounded auto-fixes → rebuild hint |

**Flags:**
- `--store <id>`: Target specific store ID when multiple stores exist in `runtime/`
- `--spec <path>`: Build directly from a provided StoreSpec JSON file (bypasses planner)
- `--fresh`: Force fresh StoreSpec generation on `build` (bypassing cached spec)
- `--status`: Check launch gate signature status without interactive prompts (for `gates`)
- `--debug`: Enable verbose debug logging
- `--out <path>`: Specify screenshot output path

Rebuilds are **deterministic**: same spec + same code = same store. LLM is only the translator.

## Architecture

```
spec/storespec.schema.json   contract between planner and executor
config/allowlist.json        curated plugins policy with enforced version pins
config/allowlist.lock.json   machine-generated lockfile recording tested versions and image digests
config/design-vocab.json     the ONLY actions the vision loop may take
config/image-packs.json      pluggable imagery provider
src/planner.js               brief → spec (validate → semantic check → repair ×2)
src/brain/                   LLM providers (Gemini today; Ollama next)
src/executor/                docker, wp-cli, commerce (CLI mode), snapshots, phases, pins
src/vision/                  screenshots, iterative review loop, mood board
runtime/<store>/             per-store spec, meta.json (brief hash), journal, snapshots, screenshots, moodboard
```

## Safety model (ratified non-negotiables)

1. Files + DB snapshotted together per phase; full-stack restore tested via `npm run drill`
2. No universal hosting claims — capability matrix in `config/hosts.json`
3. Deterministic idempotency: all phases use upsert semantics (same spec + same code = same store)
4. Human visual + launch gates are mandatory
5. Enforced plugin pinning: builds install exact pinned versions and generate `config/allowlist.lock.json`

## Commerce automation notes (hard-won)

WooCommerce ≥9 blocks REST key auth over plain HTTP → all commerce config runs through WP-CLI/PHP-eval ("CLI mode"). Details and 21 more gotchas in `docs/JOURNAL.md`.
