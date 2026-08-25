# StoreForge

Autonomous WooCommerce store builder. Born from a 3-agent debate (ChatGPT + Gemini + OX), refined by real builds.

**Pipeline:**
```
Brief → Planner LLM → StoreSpec (schema-validated)
      → Deterministic phased executor (snapshots before every phase)
      → Verified staging store (Docker)
      → Human launch gates → Deploy
```

**Honest claim:** autonomously produces a validated staging store; production launch passes human gates.

Full history: [`docs/JOURNAL.md`](docs/JOURNAL.md) · Roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md)

---

## Setup (once)

1. Node 18+, Docker Desktop running
2. `npm install` (+ `npx playwright install chromium` for screenshots)
3. **API key (optional but recommended):** copy `.env.example` → `.env`, paste free Gemini key from https://aistudio.google.com/apikey
   - Builds reuse existing specs with **zero tokens**; the key is needed only for *new* plans and vision review
4. `npm run doctor`

## Commands

| Command | What it does |
|---|---|
| `npm run doctor` | environment + key check |
| `npm run plan` | brief → StoreSpec (`samples/brief.sample.json` or pass your own) |
| `npm run build` | full build: Docker WP + all phases → live staging URL + admin creds |
| `npm run moodboard` | renders 3 design directions (original/noir/fresh) as PNGs — no LLM |
| `npm run pick -- noir` | save design choice; next `build` applies it |
| `npm run review` | screenshot → vision critique → bounded auto-fixes → rebuild hint |

Rebuilds are **deterministic**: same spec + same code = same store. LLM is only the translator.

## Architecture

```
spec/storespec.schema.json   contract between planner and executor
config/allowlist.json        curated plugins, versions auto-locked after builds
config/design-vocab.json     the ONLY actions the vision loop may take
config/image-packs.json      pluggable imagery provider
src/planner.js               brief → spec (validate → repair ×2)
src/brain/                   LLM providers (Gemini today; Ollama next)
src/executor/                docker, wp-cli, commerce (CLI mode), snapshots, phases, pins
src/vision/                  screenshots, review loop, mood board
runtime/<store>/             per-store spec, journal, snapshots, screenshots, moodboard
```

## Safety model (ratified non-negotiables)

1. Files + DB snapshotted together per phase; escalation = diagnose → 2 repairs → restore
2. No universal hosting claims — capability matrix in `config/hosts.json`
3. Tests must assert business invariants (in progress — see roadmap)
4. Human visual + launch gates are mandatory
5. Allowlist pins tested versions (auto-locked on every successful build)

## Commerce automation notes (hard-won)

WooCommerce ≥9 blocks REST key auth over plain HTTP → all commerce config runs through WP-CLI/PHP-eval ("CLI mode"). Details and 21 more gotchas in `docs/JOURNAL.md`.
