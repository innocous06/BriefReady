# BriefReady Disclosures (Round 3)

Team: AXILLA

## 1. Frameworks, Libraries, and Runtime Dependencies

| Component | Package / Version | Purpose |
| :--- | :--- | :--- |
| Framework & Language | `next` (`16.4.6`), `react` (`19.3.1`), `react-dom` (`19.3.1`), `typescript` (`^5`) | App Router frontend (`/` landing, `/workspace`) and API route handlers (`/api/analyze`, `/api/audit`) |
| Styling & UI | `tailwindcss` (`4.3.3`), `@tailwindcss/turbopack` (`4.3.3`), `tw-animate-css` (`^1.4.0`), `shadcn` (`^4.24.1`), `@base-ui/react` (`^1.9.0`), `class-variance-authority` (`^0.7.1`), `cn` (`^0.5.2`), `lucide-react` (`^1.89.0`), `framer-motion` (`^15.0.2`), `sonner` (`^2.0.8`), `next/font/google` (`Fraunces`, `DM Sans`, `Fira Code`) | Editorial UI primitives, typography, motion, toast notifications, icons, Redliner inspector, and `MergeReplyDrawer` UI |
| Schema Validation | `zod` (`^4.6.7`) | Strict runtime validation of request payloads, extraction output, and audit verdict schemas |
| NLP & Date Parsing | `chrono-node` (`^2.10.3`), `compromise` (`^14.21.0`) | Deterministic date offset hints and browser-side fallback noun/money extraction |
| AI SDK | `@google/genai` (`^3.9.0`) | Interactions and Decisions API client for structured extraction and Pass-2 audit verdicts |
| Cloudflare Adapter | `@opennextjs/cloudflare` (`^1.20.20`), `wrangler` (`^4.173.0`) | Cloudflare Workers build and deployment |
| Testing, Lint & Eval CLI | `vitest` (`^5.1.2`), `tsx` (`^4.23.15`), `@types/node` (`^24.19.5`), `@types/react` (`^19`), `@types/react-dom` (`^19`), `eslint` (`^10`), `eslint-config-next` (`16.4.6`) | Unit test suite (`117` tests across `19` files), linting, TypeScript checks, and core/auditor/edge/thread/merge evaluation runners |

## 2. AI Model & API Usage

- **Models & Endpoints (`/api/analyze` and `/api/audit`):**
  - `POST /api/analyze` uses `gemini-3.5-flash-lite` (configurable via `GEMINI_MODEL`) via `@google/genai` `ai.interactions.create()` with `store: false`, `generation_config: { thinking_level: "minimal", max_output_tokens: 4096 }` (`"minimal"` for `flash-lite` models, `"low"` otherwise), and strict JSON Schema response formatting (`response_format`).
  - `POST /api/audit` defaults to `gemini-decision-2` (`apiVersion: "v1beta"`, `GEMINI_DECISION_MODEL` overrideable, zero output tokens, compact category + `implicit` scoring) via `ai.decisions.create()` (`lib/ai/decision2.ts`), with explicit `AUDITOR_BACKEND=decision2|flash-lite` env / `x-auditor-backend` header fallback (`flash-lite` uses `gemini-3.5-flash-lite` via `ai.interactions.create()`).
- **Timeouts & Automatic Local Failover:** `/api/analyze` enforces a `20s` client abort timeout and falls back cleanly to deterministic `runRuleOnlyFallback()`. `/api/audit` enforces a `6,000 ms` Decision-2 timeout (`15s` Flash-Lite abort ceiling, bounded to `<= 30` confirmed items per pass) and falls back cleanly to `runLocalAuditorPass()`. Both routes accept an optional session-scoped `x-gemini-api-key` override header (`10-256` non-whitespace chars, never logged or saved on disk/server).
- **API Tier & Data Privacy:** The Round 3 hackathon demo runs on the Google AI Studio Free API tier (`store: false`). Free-tier prompts may be used by Google to improve products; BriefReady discloses this in the pre-submit intake note and mitigates exposure by: (1) replacing emails, phone numbers, and URLs locally (`[EMAIL_1]`, `[PHONE_1]`, `[URL_1]`) across primary requests, distilled threads, Prior Context, and follow-up replies before any network call, (2) storing zero client text, keys, or request logs on any server or database, and (3) offering the Offline Rule-Only Fallback Mode toggle for 100% browser-local extraction and auditing (production deployments use a Paid API tier where prompts are excluded from training).

## 3. AI Coding, Design & Architecture Assistants

- **Antigravity:** Used during Round 2 and Round 3 development for TypeScript module engineering, engine hardening, UI wiring (`/` landing, `/workspace` scope redliner, Thread Engine bar, `MergeReplyDrawer`), and unit/eval test authoring, with all code reviewed and verified by the team against the `117`-test Vitest suite (`19` files) and all five evaluation benchmarks (`eval`, `eval:auditor`, `eval:edge`, `eval:threads`, `eval:merge`).
- **Claude:** Used during Round 1 and Round 2 for document drafting and documentation polishing.
- **Gemini:** Used during Round 1 planning and architecture review.
- **Stitch:** Used for generating UI template concepts and layout references.

## 4. Deployment & Licensing Notice

- Deployment targets Cloudflare Workers (`https://briefready.imocous.workers.dev`) via `@opennextjs/cloudflare` and `wrangler` (shifted from Round 1's initial Vercel plan to stay within Cloudflare Free `10 ms` CPU budgets by keeping all heavy NLP, thread distillation, auditor fallback, and reply merge diffing inside the browser).
- License: All rights reserved (`Copyright (c) 2026 innocous06 (Team AXILLA)`). Explicit prior written permission is required for reuse, modification, or distribution beyond hackathon evaluation (see [LICENSE](../LICENSE)).
