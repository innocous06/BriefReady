# BriefReady

Scope redliner prototype for freelancers and small agencies (Team AXILLA, TryHackingMe Round 2).

- **Live Deployment:** `[ADD CLOUDFLARE WORKERS URL]`
- **Core Invariant:** The AI may suggest. Deterministic code checks grounding and safety. The human signs off.

## Problem

Freelancers and small teams often receive unstructured project requests over email, WhatsApp, or DMs that omit page counts, feature scope, content ownership, deadlines, or acceptance criteria. General-purpose chatbots silently invent missing details and present assumptions in the same confident tone as client-stated facts. BriefReady keeps the client's original wording visible and separates confirmed facts from vague wording, exclusions, contradictions, and unresolved decisions before quoting.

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

## Cloudflare Workers Deployment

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

## How It Works & Key Features

1. **Reversible PII Masking (`maskPII`):** Masks emails, phones, and URLs in the browser across the 5,000-char request and optional 2,000-char Prior Context box.
2. **Browser Rule Scan (`scanMaskedText`):** Runs regex and `chrono-node` hints before calling `POST /api/analyze`.
3. **Structured Extraction (`gemini-3.5-flash-lite`):** Uses `store: false`, `thinking_level: "minimal"` (Free API tier; Paid tier for production), Zod validation, retries, and an optional session-only `x-gemini-api-key` header override.
4. **Deterministic Guards (`evaluateSafetyGuards`):** Verifies quotes verbatim in primary `maskedText` and enforces vague-term, negation, third-party, prompt-injection, and contradiction checks.
5. **Interactive Scope Redliner:** Sticky columns with window scroll, auto-collapsing input bar, Light/Dark modes, Out of Scope separation, `Full Intake` vs. `This Message Only` toggle, and `Already settled (N/A)`.
6. **Rule-Only Fallback (`runRuleOnlyFallback`):** Runs 100% locally through `evaluateSafetyGuards()`; confirms only strictly anchored zero-flag facts (`budget`, launch `deadline`, `revisions`, `post_launch_support`) while keeping other hits `"detected_needs_review"` with 1-click `"Confirm All Clean Hits"`.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the 9-step pipeline, offset mapping, and Free-tier privacy mitigations.

## Verification & Recorded Results

- **Unit test suite (`npm test`):** `9` test files, `47` tests passing via Vitest covering PII masking/unmasking, `chrono-node` + regex scanning, exact quote verification, newline isolation, prompt-injection & safety guards, contradiction resolution, strict fallback anchoring & batch confirm, reducer state transitions, question scope filtering, `maskedPriorContext`, highlight segmenting, and `/api/analyze` route validation/retry/custom-key header/rate-limiting.
- **12-request synthetic evaluation (`npm run eval -- --verbose`):**
  - `fallback` (`runRuleOnlyFallback`): False Confirmation Rate `0.0%` (`0/104`), Missing-Field Recall `97.5%` (`79/81`), Guard Trap Block Rate `100.0%` (`22/22`), Avg Latency `38.09 ms`.
  - `hybrid` (`gemini-3.5-flash-lite`, `thinking_level: "minimal"`): False Confirmation Rate `1.0%` (`1/104`), Missing-Field Recall `98.8%` (`80/81`), Guard Trap Block Rate `100.0%` (`22/22`), Avg Latency `16703.90 ms` (Free API tier variance).
  - General Chatbot Baseline row is pending manual execution (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)).

## Bug Log & User Testing

- Tracked issues, tester sessions, and field feedback are logged in [docs/USER_TESTING.md](docs/USER_TESTING.md).

## Known Limitations (Round 2 MVP)

- English-only and single-speaker client messages only (`Multi-Message Thread Engine` is scheduled for Round 3).
- Does not estimate project pricing or technical feasibility.
- No server-side persistence or database (`localStorage` draft recovery in browser only).

## Documentation

- [Architecture & Round 3 Improvement Specs](docs/ARCHITECTURE.md)
- [AI, Library & Tool Disclosures](docs/DISCLOSURES.md)
- [User Testing & Research Log](docs/USER_TESTING.md)

## License

All rights reserved. Copyright (c) 2026 `innocous06` (Team AXILLA).
Source code is shared publicly solely for hackathon evaluation; explicit prior written permission is required for any reuse, modification, or distribution. See [LICENSE](LICENSE).
