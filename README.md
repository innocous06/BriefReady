<div align="center">

<img src="./public/brand/icon-512.png" alt="BriefReady" width="60" />

# BriefReady

**Team AXILLA - TryHackingMe Round 3**

*Scope redliner prototype for freelancers and small agencies*

**Core Invariant:** *The AI may suggest. Deterministic code checks grounding and safety. The human signs off.*

<p>
  <img src="./docs/badges/nextjs.svg" alt="Next.js 16.4" />
  <img src="./docs/badges/typescript.svg" alt="TypeScript 5" />
  <img src="./docs/badges/cloudflare.svg" alt="Cloudflare Workers" />
  <img src="./docs/badges/unit-tests.svg" alt="Unit Tests 116/116" />
  <img src="./docs/badges/guard-traps.svg" alt="Guard Traps 22/22" />
  <img src="./docs/badges/stateless.svg" alt="Zero-DB Stateless" />
</p>

**Live Deployment:** [`https://briefready.imocous.workers.dev`](https://briefready.imocous.workers.dev)

**Routes:** Editorial landing page at `/` -> interactive scope workspace at `/workspace`.

<br />

<img src="./docs/screenshots/02-workspace.png" alt="BriefReady Interactive Scope Redliner Workspace" width="100%" />

</div>

---

## Visual Walkthrough

| Editorial Landing & Instant-Start Composer (`/`) | Prioritized Client Questions & Export (`/workspace`) |
| :---: | :---: |
| <img src="./docs/screenshots/01-landing.png" alt="BriefReady Editorial Landing Page and Instant-Start Composer" width="100%" /> | <img src="./docs/screenshots/03-questions.png" alt="BriefReady Prioritized Client Questions and Export Controls" width="100%" /> |
| *Single-page `/` composer captures messy client requests or multi-turn threads + project type and hands off via `sessionStorage` (`briefready_pending_intake`) straight into `/workspace`.* | *`Client Email` tab with `Full Intake` vs. `This Message Only` toggle, `Focus (1-by-1)`, `"Got a reply? Merge client answers"`, and Plain/Markdown/`.json`/Print exports.* |

---

## Problem

Freelancers and small teams receive unstructured project requests across email, WhatsApp, and multi-speaker DMs that omit page counts, feature scope, content ownership, deadlines, or acceptance criteria. General-purpose chatbots silently invent missing details and present assumptions in the same confident tone as client facts. BriefReady keeps every original message visible and separates confirmed facts from implicit assumptions, non-client pitches, contradictions, and unresolved decisions before quoting.

---

## How It Works & Key Features

1. **Scope Redliner & Local PII Masking (`/`, `/workspace`):** Masks emails, phones, and URLs with surrogate-safe offsets (`maskPII`) locally across `<=5,000`-char briefs and `<=2,000`-char Prior Context, scores 27-point Readiness, supports `.txt`/`.md` uploads, `detectNonProjectInput()`, session-scoped `x-gemini-api-key` overrides, and a 100% local `runRuleOnlyFallback()` toggle (`20s` analyze / `15s` audit failover).
2. **Verbatim Grounding & Safety Guards (`verifier.ts`, `guards.ts`):** Normalizes smart formatting with character projection (`CHAR_MAP` + `map[i]`), rejects ungrounded/stopword claims, isolates `but`/`with`/comma clauses against false negation bleed, blocks prompt injections and competitor traps, and separates Confirmed Deliverables from Explicitly Out of Scope.
3. **Improvement 1 - Non-Blocking Auditor Pass & Decision Diff (`POST /api/audit`, `lib/ai/decision2.ts`, `auditor.ts`):** Uses `gemini-decision-2` (`apiVersion: "v1beta"`, `6,000 ms` timeout, zero output tokens) by default (with `AUDITOR_BACKEND=flash-lite|decision2` toggle and automatic deterministic `runLocalAuditorPass()` failover) to score surviving confirmed capability items across 7 named categories + `other_hidden_scope` (`live chat`, `AI chatbot/RAG`, `multi-tenant portals`, `HIPAA/SOC2`) with calibrated `% conf` confidence scores, Decision Diff drawer, and 1-click `"Override (Keep Confirmed)"` human lock.
4. **Improvement 2 - Multi-Message Thread Engine & Big-Chat Distiller (`threadParser.ts`, `threadDistiller.ts`):** Parses WhatsApp, Slack, email (oldest-first and top-posted forwarded threads), and `Name: message` transcripts while rejecting single-speaker headings, compresses `<=25,000`-char logs into `<=4,800` chars with exact raw offset mapping, excludes turn headers, blocks freelancer suggestions (`non_client_speaker`), promotes client-over-non-client sign-offs, resolves chronological overrides, and includes Sample 4 (`THREAD_R3`).
5. **Improvement 3 - Client Reply Merge (`replyMerge.ts`, `MergeReplyDrawer.tsx`):** Provides `"Add Client Reply"` + 1-click `"Load Sample Client Reply"`, reviewable Merge Diff with Readiness delta, auto-retired open questions, 100% `userEdited` / `auditorOverriddenByUser` / manual-N/A lock protection (with explicit override toggle), `M1`/`M2`/`M3` Redliner provenance tabs, `"Undo"`, and incremental Pass-2 audit over newly confirmed reply items.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the complete architecture, deterministic guarantees, and Round 3 specs.

---

## Verification & Recorded Results

| Suite / Mode | Result | Recorded Metrics & Scope |
| :--- | :--- | :--- |
| **Typecheck, Lint & Unit Tests (`npm test`)** | **`19` suites, `116/116` passing** | `npx tsc --noEmit` (`0` errors), `npm run lint` (`0` errors, `0` warnings), and Vitest suite covering PII masking/fuzz (`32` vectors), index-mapped verifier/Unicode/numeric-comma torture, API key redaction, guards (`E05`/`E13`/`E15`/`E17`), fallback, Decision-2 & local auditor, thread engine, client reply merge, reducer, exports, and `/api/analyze` + `/api/audit`. |
| **Core 12-Request Benchmark (`npm run eval`)** | **Fallback & Hybrid `0.0%` (`0/104`)** | Unconstrained baseline (Round 3 recorded): `22.1%` (`23/104`) false conf, `87.7%` (`71/81`) recall, `36.4%` (`8/22`) traps (`5616.80 ms`). Post-Path-A `fallback`: `0.0%` (`0/104`) false conf, `97.5%` (`79/81`) recall, `100.0%` (`22/22`) traps (`15.16 ms`). Post-Path-A `hybrid` (`gemini-3.5-flash-lite`, `minimal`): `0.0%` (`0/104`) false conf, `100.0%` (`81/81`) recall, `100.0%` (`22/22`) traps (`2576.04 ms`). |
| **Auditor Stress Benchmark (`npm run eval:auditor`)** | **Local `100.0%` / Decision-2 `100.0%`** | Across `12` cases (`10` implicit traps, `15` explicit controls): `local_auditor` caught `10/10` (`100.0%`) traps with `15/15` (`100.0%`) retention (`0.26 ms`); `decision2_auditor` caught `10/10` (`100.0%`) traps with `15/15` (`100.0%`) retention (`548.16 ms` avg, `2018.95 ms` P95, `1014.8` avg input tokens, `1` timeout failover cleanly handled by local auditor). |
| **Edge & Chaos Suite (`npm run eval:edge`, `eval:edge:local`)** | **`E01-E20` `0` misses (`0` false confirms)** | Post-Path-A `eval:edge:local`: `31/31` Bucket A, `5/5` traps + `5/5` controls Bucket B, `27/27` (`72/72` offsets) Bucket C, `19/19` Bucket D, Chaos `E20` `3.23 ms` (`278.7 ms` total). Live `eval:edge`: `31/31` Bucket A, Decision-2 `5/5` traps + `5/5` controls (`406 ms` avg, `427 ms` P95, `1296.2` avg tokens, `0` D2Failovers), `27/27` (`42/42` offsets) Bucket C, `19/19` Bucket D, Chaos `E20` `5.49 ms` (`1` Pass-1 extraction failover recovered cleanly locally). |
| **Thread Engine Benchmark (`npm run eval:threads`)** | **Freelancer Confirms `0` (`0/25`, `0/8`)** | Round 3 baseline (`10` threads + `13` single-speaker controls): `fallback_threads` scored `100% (2/2)` `<=5k` compression, `100.0% (61/61)` raw offsets, `100.0% (14/14)` overrides, `100.0% (18/18)` guards, `0.0% (0/13)` false threads (`19.01 ms`). `hybrid_threads` scored `100% (2/2)` `<=5k`, `100.0% (30/30)` offsets, `100.0% (14/14)` overrides, `94.4% (17/18)` guards, `0.0% (0/13)` false threads (`8357.97 ms`, `1` timeout failover). |
| **Reply Merge Benchmark (`npm run eval:merge`)** | **Locks `100.0%` / Retirement `100.0%`** | Round 3 baseline (`8` incremental merge scenarios, `19/19` checks): both `fallback_merge` (`18.66 ms`) and `hybrid_merge` (`11300.71 ms`) scored `0.0% (0/6)` false confirms, `100.0% (3/3)` edit-lock retention, `100.0% (11/11)` question retirement, and `100.0%` M2/M3 offset integrity (`28/28` fallback, `22/22` hybrid). |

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

- **Zero Database & No-Log Policy:** BriefReady uses no backend database, user table, or server-side request logging. Client drafts live strictly in browser `localStorage`, optional temporary BYOK keys stay in `sessionStorage`, PII is masked locally (`maskPII`) before `/api/analyze` or `/api/audit`, and `/api/analyze` calls `ai.interactions.create()` with `store: false`, while `/api/audit` defaults to `gemini-decision-2` via `ai.decisions.create()` (with optional `flash-lite` fallback calling `ai.interactions.create()`).

</details>

<details>
<summary>Known Limitations (Round 3)</summary>

- English-only input parsing and lexicon rules.
- Text upload limited to `.txt` / `.md` files (no PDF, DOCX, or OCR extraction).
- Free-tier Gemini API latency/quota variance triggers deterministic local fallback on `20s` analyze timeouts or `6s` Decision-2 (`15s` Flash-Lite) audit timeouts.
- Rate limiter (`checkRateLimit`, `20` req / `60s`) runs in-memory per Worker isolate rather than using shared KV/Durable Objects.
- Browser-only persistence (`localStorage` draft only, no multi-user sync or external PM/email/invoice integrations).
- Relative dates resolved via `chrono-node` depend on browser/eval reference date semantics.
- Does not estimate project pricing or technical feasibility.

</details>

<details>
<summary>Bug Log, User Testing &amp; Documentation</summary>

- **Bug Log & Verification:** Round 2 issues (`BUG-01` to `BUG-10`), closed Round 3 bugs (`BUG-11` to `BUG-19`), `5` Round 2 user testing walkthroughs, `5` practitioner consultations, and automated Round 3 verification are recorded in [docs/USER_TESTING.md](docs/USER_TESTING.md).
- **Documentation:**
  - [Architecture & Round 3 Specifications](docs/ARCHITECTURE.md)
  - [AI, Library & Tool Disclosures](docs/DISCLOSURES.md)
  - [User Testing & Bug Closure Log](docs/USER_TESTING.md)

</details>

---

## Quick Start (Local)

1. Install dependencies:

```bash
npm install
```

2. Configure environment variables for local development:
   - `npm run dev` reads `GEMINI_API_KEY` and `GEMINI_MODEL` from `.env.local`.
   - Evaluation scripts and `npm run preview:cf` read from `.dev.vars`.

```bash
cp .dev.vars.example .dev.vars
cp .dev.vars .env.local
# Set GEMINI_API_KEY in both .dev.vars and .env.local (both are gitignored)
```

3. Run the development server, unit tests, and evaluation suites:

```bash
npm run dev
npm test
npm run eval
npm run eval:auditor
npm run eval:edge:local
npm run eval:edge
npm run eval:threads
npm run eval:merge
```

---

## License

All rights reserved. Copyright (c) 2026 `innocous06` (Team AXILLA).
Source code is shared publicly solely for hackathon evaluation; explicit prior written permission is required for any reuse, modification, or distribution. See [LICENSE](LICENSE).
