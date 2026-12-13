# BriefReady Disclosures (Round 2)

Team: AXILLA

## 1. Frameworks, Libraries, and Runtime Dependencies

| Component | Package / Version | Purpose |
| :--- | :--- | :--- |
| Framework & Language | `next` (`16.4.6`), `react` (`19.3.1`), `react-dom` (`19.3.1`), `typescript` (`^5`) | App Router frontend and API route handler |
| Styling & UI | `tailwindcss` (`4.3.3`), `@tailwindcss/turbopack` (`4.3.3`), `tw-animate-css` (`^1.4.0`), `shadcn` (`^4.24.1`), `@base-ui/react` (`^1.9.0`), `class-variance-authority` (`^0.7.1`), `cn` (`^0.5.2`), `lucide-react` (`^1.89.0`), `framer-motion` (`^15.0.2`), `sonner` (`^2.0.8`), `next/font/google` (`Fraunces`, `DM Sans`, `Fira Code`) | Editorial UI primitives, typography, motion, toast notifications, icons, and responsive redliner layout |
| Schema Validation | `zod` (`^4.6.7`) | Strict runtime validation of request payloads and AI JSON responses |
| NLP & Date Parsing | `chrono-node` (`^2.10.3`), `compromise` (`^14.21.0`) | Deterministic date offset hints and browser-side fallback noun/money extraction |
| AI SDK | `@google/genai` (`^3.9.0`) | Interactions API client for structured JSON extraction |
| Cloudflare Adapter | `@opennextjs/cloudflare` (`^1.20.20`), `wrangler` (`^4.173.0`) | Cloudflare Workers build and deployment |
| Testing, Lint & Eval CLI | `vitest` (`^5.1.2`), `tsx` (`^4.23.15`), `@types/node` (`^24.19.5`), `eslint` (`^10`), `eslint-config-next` (`16.4.6`) | Unit test suite, linting, TypeScript checks, and 12-request evaluation runner |

## 2. AI Model & API Usage

- **Model & Endpoint:** `gemini-3.5-flash-lite` (configurable via `GEMINI_MODEL`) called via `@google/genai` `ai.interactions.create()` with `store: false`, `generation_config: { thinking_level: "minimal", max_output_tokens: 4096 }` (`"minimal"` for `flash-lite` models, `"low"` for other models), and `response_format: { type: "text", mime_type: "application/json", schema: ... }`.
- **API Tier & Data Privacy:** Round 2 demo uses the Google AI Studio Free API tier (`store: false`). Free-tier prompts may be used by Google to improve products; BriefReady explicitly discloses this in the pre-submit UI notice and mitigates exposure by: (1) replacing emails, phone numbers, and URLs locally (`[EMAIL_1]`, `[PHONE_1]`, `[URL_1]`) across both the primary message and optional Prior Context before any network call, (2) storing zero client text or request logs on our servers, and (3) providing a 100% local Rule-Only Fallback Mode toggle for sensitive chats (production deployments use a Paid API tier where prompts are excluded from training).

## 3. AI Coding, Design & Architecture Assistants

- **Antigravity:** Used during Round 2 implementation for project scaffolding, TypeScript module implementation, UI wiring (`/` landing page and `/workspace` scope redliner), and Vitest test authoring, with all code reviewed and tested against the 72-test Vitest suite (13 test files) by the team.
- **Claude:** Used during Round 1 and Round 2 for document drafting and documentation polishing.
- **Gemini:** Used during Round 1 planning and architecture review.
- **Stitch:** Used for generating UI template concepts and layout references.

## 4. Deployment Shift Note (Vercel -> Cloudflare Workers)

- The Round 1 plan listed Vercel for hosting. In Round 2, deployment was shifted to Cloudflare Workers (`https://briefready.imocous.workers.dev`) using `@opennextjs/cloudflare` and `wrangler`.
- To stay within Cloudflare Workers Free CPU limits (10 ms CPU/request), all deterministic PII masking, `chrono-node` / regex scanning, quote verification, clause slicing, safety guards, readiness math, and the `compromise`-backed rule-only fallback run 100% client-side in the browser.
