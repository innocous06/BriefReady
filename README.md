<div align="center">

<img src="./public/brand/icon-512.png" alt="BriefReady" width="60" />

# BriefReady

**Team AXILLA · TryHackingMe Round 2**

*Scope redliner prototype for freelancers and small agencies — **Core Invariant:** The AI may suggest. Deterministic code checks grounding and safety. The human signs off.*

<p>
  <img src="./docs/badges/nextjs.svg" alt="Next.js 16.4" />
  <img src="./docs/badges/typescript.svg" alt="TypeScript 5" />
  <img src="./docs/badges/cloudflare.svg" alt="Cloudflare Workers" />
  <img src="./docs/badges/unit-tests.svg" alt="Unit Tests 72/72" />
  <img src="./docs/badges/guard-traps.svg" alt="Guard Traps 22/22" />
  <img src="./docs/badges/stateless.svg" alt="Zero-DB Stateless" />
</p>

**Live Deployment:** [`https://briefready.imocous.workers.dev`](https://briefready.imocous.workers.dev)

**Routes:** Editorial landing page at `/` ([`IntroLoader`](components/IntroLoader.tsx), scroll-parallax [`ParallaxRidges`](components/ParallaxRidges.tsx) hero, Instant-Start Composer handing off via `sessionStorage`) -> interactive scope workspace at `/workspace`.

<br />

<img src="./docs/screenshots/02-workspace.png" alt="BriefReady Interactive Scope Redliner Workspace" width="100%" />

</div>

---

## Visual Walkthrough

| Editorial Landing & Instant-Start Composer (`/`) | Prioritized Client Questions & Export (`/workspace`) |
| :---: | :---: |
| <img src="./docs/screenshots/01-landing.png" alt="BriefReady Editorial Landing Page and Instant-Start Composer" width="100%" /> | <img src="./docs/screenshots/03-questions.png" alt="BriefReady Prioritized Client Questions and Export Controls" width="100%" /> |
| *Single-page `/` composer captures messy client text + project type and hands off via `sessionStorage` (`briefready_pending_intake`) straight into `/workspace`.* | *`Client Email` tab with `Full Intake` vs. `This Message Only` toggle, `Focus (1-by-1)`, and `.json` + Print/PDF exports alongside the anchored `slice[start..end]` inspector.* |

---

## Problem

Freelancers and small teams often receive unstructured project requests over email, WhatsApp, or DMs that omit page counts, feature scope, content ownership, deadlines, or acceptance criteria. General-purpose chatbots silently invent missing details and present assumptions in the same confident tone as client-stated facts. BriefReady keeps the client's original wording visible and separates confirmed facts from vague wording, exclusions, contradictions, and unresolved decisions before quoting.

---

## Architecture — Pipeline Overview

```mermaid
flowchart LR
    A["Landing Intake (/)<br/>5,000-char request + 2,000-char Prior Context<br/>detectNonProjectInput()"] --> B["Reversible PII Masking<br/>maskPII (emails, phones, URLs)<br/>splitsSurrogate"]
    B --> C["Browser Rule Scan<br/>scanMaskedText<br/>regex + chrono-node hints"]
    C -->|"Cloud Path (POST /api/analyze)"| D["Structured Extraction<br/>gemini-3.5-flash-lite<br/>store: false · thinking_level: minimal"]
    C -->|"Local Fallback Path"| E["Rule-Only Fallback<br/>runRuleOnlyFallback<br/>100% local"]
    D --> F["Deterministic Guards<br/>evaluateSafetyGuards<br/>quote, negation, conflict & injection checks"]
    E --> F
    F --> G["Interactive Scope Redliner (/workspace)<br/>slice[start..end] proof · Risk/Decide · gapChips<br/>Client Email · .json & Print/PDF export"]
```

---

## How It Works & Key Features

1. **Landing Intake & Workspace (`/`, `/workspace`):** Single-page `/` composer captures messy client text + project type and hands off (`briefready_pending_intake`) straight into `/workspace` with auto-analysis, `.txt`/`.md` file drag-and-drop (explicitly flagging >5,000-char inputs without silent truncation), and upfront `detectNonProjectInput()` rejection.
2. **Reversible PII Masking (`maskPII`):** Masks emails, phones, and URLs with surrogate-safe offsets (`splitsSurrogate`) in the browser across the 5,000-char request and optional 2,000-char Prior Context box.
3. **Browser Rule Scan (`scanMaskedText`):** Runs regex and `chrono-node` hints before calling `POST /api/analyze`.
4. **Structured Extraction (`gemini-3.5-flash-lite`):** Uses `store: false`, `thinking_level: "minimal"` (Free API tier; Paid tier for production), `<think>`/truncated JSON repair + 50%-budget retry gate, an empty-extraction guard (`empty_ai_output` when `0` items are returned on `>= 2` concrete scan hints), and an optional session-only `x-gemini-api-key` header override.
5. **Deterministic Guards (`evaluateSafetyGuards`):** Index-mapped smart-quote normalization (`CHAR_MAP` + `map[i]`), verbatim quote verification in primary `maskedText`, clause-local directional negation split, weak-citation blocking, broad `pages_sections` guard, causal asset-vs-launch schedule conflict checks, prompt-injection stripping, and single-cardinality contradiction checks.
6. **Interactive Scope Redliner:** Single anchored bottom inspector bar with `slice[start..end]` proof and plain-English `Risk:` / `Decide:` callouts (`flagCallouts`), responsive 2-column desktop dock (`>= 1280px`), `Show unmapped` sentence scanner, opt-in `Usually Needed` `gapChips`, clickable Readiness filters, Light/Dark modes, Out of Scope separation, `Full Intake` vs. `This Message Only` toggle, `Focus (1-by-1)` + email tone/opening/closing controls, `.json` + Print/PDF exports, and clipboard fallback modal.
7. **Rule-Only Fallback (`runRuleOnlyFallback`):** Runs 100% locally through `evaluateSafetyGuards()`; confirms only strictly anchored zero-flag facts (`budget`, launch `deadline`, `revisions`, `post_launch_support`) while keeping other hits `"detected_needs_review"` with 1-click `"Confirm All Clean Hits"`.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the 9-step pipeline, offset mapping, and Free-tier privacy mitigations.

---

## Verification & Recorded Results

| Suite / Mode | Result | Recorded Metrics & Scope |
| :--- | :--- | :--- |
| **Unit test suite (`npm test`)** | **`13` test files, `72` tests passing** | Vitest suite covering PII masking/unmasking + UTF-16 surrogate checks, index-mapped smart quotes + weak citations, `detectNonProjectInput()`, `chrono-node` + regex scanning, newline isolation, prompt-injection & safety guards (`pages_sections` concept guard, capability conflicts, causal asset-vs-launch checks), uncovered sentence scanning, `flagCallouts` Risk/Decide map, opt-in `gapChips`, contradiction resolution, strict fallback anchoring & batch confirm, reducer state transitions (`RESTORE_ITEM_VALUE`, unmapped promotion, email tones), question scope filtering, highlight segmenting, and `/api/analyze` route validation/JSON repair/50%-budget retry/`empty_ai_output` fallback/custom-key header/rate-limiting. |
| **12-request synthetic evaluation — `fallback` (`runRuleOnlyFallback`)** | **False Confirmation `0.0%` (`0/104`)** | Missing-Field Recall **`97.5%` (`79/81`)**, Guard Trap Block Rate **`100.0%` (`22/22`)**, Avg Latency **`14.37 ms`** (`npm run eval -- --verbose`). |
| **12-request synthetic evaluation — `hybrid` (`gemini-3.5-flash-lite`, `thinking_level: "minimal"`)** | **False Confirmation `0.0%` (`0/104`)** | Missing-Field Recall **`100.0%` (`81/81`)**, Guard Trap Block Rate **`100.0%` (`22/22`)**, Avg Latency **`1426.60 ms - 4237.24 ms`** across clean runs (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for Free-tier omission variance). |
| **12-request synthetic evaluation — `baseline` (`gemini-3.5-flash-lite`, unconstrained generic prompt, no guards)** | **False Confirmation `22.1%` (`23/104`)** | Missing-Field Recall **`87.7%` (`71/81`)**, Guard Trap Block Rate **`36.4%` (`8/22`)**, Avg Latency **`5616.80 ms`** (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)). |

---

## Reference Details

<details>
<summary>Cloudflare Workers Deployment</summary>

Recommended path on Windows: connect the GitHub repository in **Cloudflare Dashboard -> Workers & Pages -> Create -> Import a repository** (`npx opennextjs-cloudflare build` / `npx opennextjs-cloudflare deploy`) and add `GEMINI_API_KEY` as an encrypted Secret in Worker Settings.

Or deploy via CLI on Linux/WSL:

```bash
npx wrangler secret put GEMINI_API_KEY
npm run deploy:cf
```

Preview locally inside the Cloudflare Workers runtime:

```bash
npm run preview:cf
```

</details>

<details>
<summary>Privacy &amp; Stateless Design (By Architecture)</summary>

- **Zero Database & No-Log Policy:** BriefReady intentionally uses no database, account table, or server-side request logging so sensitive client conversations never persist outside your browser (`localStorage` for workspace drafts and `sessionStorage` for temporary custom API keys; `store: false` on Gemini calls after local `maskPII()`).

</details>

<details>
<summary>Known Limitations (Round 2 MVP)</summary>

- English-only and single-speaker client messages only (`Multi-Message Thread Engine` is scheduled for Round 3).
- Does not estimate project pricing or technical feasibility.

</details>

<details>
<summary>Bug Log, User Testing &amp; Documentation</summary>

- **Bug Log & User Testing:** Tracked issues (`BUG-01` to `BUG-10`), `5` Round 2 user testing walkthroughs, and `5` practitioner consultations are logged in [docs/USER_TESTING.md](docs/USER_TESTING.md).
- **Documentation:**
  - [Architecture & Round 3 Improvement Specs](docs/ARCHITECTURE.md)
  - [AI, Library & Tool Disclosures](docs/DISCLOSURES.md)
  - [User Testing & Research Log](docs/USER_TESTING.md)

</details>

---

## Quick Start (Local)

1. Install dependencies:

```bash
npm install
```

2. Configure environment variables for local development:
   - `npm run dev` reads `GEMINI_API_KEY` and `GEMINI_MODEL` from `.env.local`.
   - `npm run eval` and `npm run preview:cf` read from `.dev.vars`.

```bash
cp .dev.vars.example .dev.vars
cp .dev.vars .env.local
# Set GEMINI_API_KEY in both .dev.vars and .env.local (both are gitignored)
```

3. Run the development server, unit tests, and 12-request evaluation:

```bash
npm run dev
npm test
npm run eval
```

---

## License

All rights reserved. Copyright (c) 2026 `innocous06` (Team AXILLA).
Source code is shared publicly solely for hackathon evaluation; explicit prior written permission is required for any reuse, modification, or distribution. See [LICENSE](LICENSE).
