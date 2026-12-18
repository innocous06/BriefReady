# BriefReady Architecture (Round 3)

Team: AXILLA | Target: TryHackingMe Round 3 (16-19 Dec 2026) | Live URL: https://briefready.imocous.workers.dev

## 1. System Overview & Runtime Split

BriefReady serves a focused editorial landing page at `/` ([`IntroLoader`](../components/IntroLoader.tsx), [`ParallaxRidges`](../components/ParallaxRidges.tsx), and an Instant-Start Composer writing `{ text, projectType, autoAnalyze: true }` to `sessionStorage` `briefready_pending_intake`) and mounts the full interactive workspace at `/workspace` ([`WorkspaceApp`](../components/WorkspaceApp.tsx)).

Work splits cleanly between the browser and Cloudflare Workers (`@opennextjs/cloudflare` with `next` pinned to exact `16.4.6`) to keep server CPU under Cloudflare Workers Free tier limits (`<= 10 ms` per request) and keep full offline fallback operational:

- **Browser Runtime (`lib/engine/`, `lib/rules/`, `components/`):** Runs `maskPII()`, `detectNonProjectInput()`, `parseMessageThread()`, `distillThreadForAnalysis()`, `scanMaskedText()` (`chrono-node` + regex), `verifyQuoteInMaskedText()` (`CHAR_MAP` + `map[i]`), `sliceContextClause()`, `evaluateSafetyGuards()`, `synthesizeOmittedNegatedScopeItems()`, `runLocalAuditorPass()`, `computeReplyMergePreview()`, `calculateReadiness()`, `buildPrioritizedQuestions()`, `findUncoveredSentences()`, `detectGapChips()`, `getFlagCallout()`, `runRuleOnlyFallback()` (`compromise` + `chrono-node` + keyword router), `briefReducer()`, `buildHighlightSegments()`, and `exportFormat` with zero Node-only imports.
- **Cloudflare Worker (`app/api/analyze/route.ts`, `app/api/audit/route.ts`, `lib/ai/`):** Runs in OpenNext Node-compat mode (no `edge` runtime flag, no NLP libraries bundled). Both routes enforce per-IP sliding-window rate limiting (`checkRateLimit`, `20` req / `60s`), `detectNonProjectInput()` fast `400` validation, and optional session-only `x-gemini-api-key` header override (`10-256` non-whitespace chars, never logged):
  - `POST /api/analyze` (`20s` client abort timeout): uses single-model `gemini-3.5-flash-lite` (`GEMINI_MODEL` overrideable, `store: false`, `thinking_level: "minimal"` for `flash-lite` / `"low"` otherwise, JSON Schema `response_format`), accepts `maskedText` (`1-5,500` chars untrimmed), `scanHints`, and optional `maskedPriorContext` (`<= 2,200` chars), repairs `<think>` tags / truncated JSON with a 50%-budget-gated retry, enforces an `empty_ai_output` HTTP `502` guard when `0` items are returned alongside `>= 2` concrete non-vague hints, retries once on transient `503`, and emits `fallbackRecommended: true` on upstream outages.
  - `POST /api/audit` (`15s` client abort timeout, `6,000 ms` Decision-2 upstream cap): defaults to `gemini-decision-2` (`apiVersion: "v1beta"`, `auditConfirmedItemsWithDecision2()`, zero output tokens, compact `S10` explicit multilingual rule and `auditorConfidence` scoring) with explicit `AUDITOR_BACKEND=decision2|flash-lite` env / `x-auditor-backend` header selection (`400` on invalid header values), or failing over cleanly on `429`/`401`/`503`/timeout to deterministic `runLocalAuditorPass()` in the browser.

### End-to-End Pipeline

1. **Intake, Thread Detection & `/` Hand-Off (`LandingPage.tsx`, `RequestInput.tsx`):** Accepts pasted text, clipboard paste, `.txt`/`.md` uploads, `SAMPLE_REQUESTS` (`R11`, `R09`, `R04`, `THREAD_R3`), optional read-only Prior Context (`<= 2,000` chars), or `sessionStorage` intake from `/`. Enforces `detectNonProjectInput()` upfront and dynamically adapts character limit (`5,000` single-speaker, `25,000` detected multi-turn thread).
2. **Thread Parsing & Client Distillation (`threadParser.ts`, `threadDistiller.ts`):** When `parseMessageThread()` confirms a multi-speaker thread (rejecting structured spec labels via `isSpecLabel()`), `distillThreadForAnalysis()` drops chatter and compresses long transcripts to `<= 4,800` chars (`MAX_DISTILLED_CHARS`) while tracking `DistilledSegmentMap[]` and turn-header ranges (`getThreadHeaderRangesInDistilled()`) so dates/words inside `[timestamp] Speaker:` prefixes never leak into scope extraction.
3. **Reversible PII Masking (`lib/engine/masker.ts`):** Masks emails, URLs, and phone numbers (`[EMAIL_N]`, `[URL_N]`, `[PHONE_N]`) with UTF-16 surrogate-safe boundaries (`splitsSurrogate`) across distilled primary text and Prior Context before any `/api/analyze` call.
4. **Rule Scan & Extraction (`scanner.ts`, `app/api/analyze/route.ts`, `pipeline.ts`, `fallback.ts`):** Scans `maskedText` (excluding thread headers) for dates, money, counts, and vague phrases; calls `/api/analyze` (or `runRuleOnlyFallback()` offline), runs `synthesizeOmittedNegatedScopeItems()` and `synthesizeOmittedAnchoredScalarHints()` so omitted negative capability clauses (e.g., `"We don't need a blog yet"`) and strictly anchored revision counts (`"2 rounds of revisions"`) stay guarded under full `evaluateSafetyGuards()`, and auto-confirms fallback items only when strictly context-anchored with zero safety flags.
5. **Quote Verification, Guards & Source Authority (`verifier.ts`, `guards.ts`):** Maps smart quotes/dashes/zero-width joiners cleanly (`CHAR_MAP` + `map[i]`), rejects stopword-only quotes (`evidenceSupportsClaim`), isolates directional negations (`but`, `with`, `;`, independent comma clauses) while exempting double-negation launch blockers (`"cannot launch without"`), quarantines structured JSON/footer/delimiter/role-spoof prompt injections, blocks competitor pricing / conditional hedging / broad `pages_sections` pitches / causal asset-vs-launch schedule errors, enforces non-client speaker gating (`non_client_speaker:<speaker>`), client-over-non-client approval promotion, and chronological superseding (`computeTurnChronologicalOrder()` supporting oldest-first and newest-first forwarded email chains), and restores PII tokens locally (`unmaskText()`).
6. **Non-Blocking Pass-2 Auditor & Decision Diff (`lib/ai/decision2.ts`, `auditor.ts`, `app/api/audit/route.ts`):** After Pass 1 renders immediately, `runAuditorPassClient()` evaluates surviving confirmed `core_features` and `technical_constraints` items (excluding `userEdited`, `auditorOverriddenByUser`, excluded, non-client, and superseded items) via `gemini-decision-2` (`6,000 ms` timeout, `explicit_keep` + 7 core classes + `other_hidden_scope`, `S10` explicit language/ownership rule) with automatic failover to `runLocalAuditorPass()`. Dispatched verdicts update Readiness and surface calibrated `% conf` badges inside Decision Diff (`WorkspaceApp.tsx`, `RedlinerDocument.tsx`, `BriefPanel.tsx`) with 1-click `OVERRIDE_AUDITOR_KEEP`.
7. **Iterative Reply Merge (`replyMerge.ts`, `MergeReplyDrawer.tsx`):** `"Add Client Reply"` / `"Got a reply? Merge client answers"` builds a `<= 1,800`-char PII-masked prior context (`buildReplyPriorContext()`), verifies the new reply (`M2`, `M3`, ...), computes a reviewable field-by-field diff with `userEdited` / `auditorOverriddenByUser` / manual-N/A edit locks (`lockedByUserEdit`), calculates Readiness delta and `retiredQuestions`, supports `"Apply to Brief"` (`APPLY_REPLY_MERGE`) and `"Undo"` (`UNDO_LAST_MERGE`), and fires incremental Pass-2 auditing strictly on `preview.newlyConfirmedItemIds`.
8. **Interactive Workspace & Provenance Exports (`RedlinerDocument.tsx`, `BriefPanel.tsx`, `QuestionsPanel.tsx`, `exportFormat.ts`):** Renders per-message `M1`/`M2`/`M3` Redliner selector tabs with synced source-jump scrolling, Thread Engine speaker role pills (`UPDATE_SPEAKER_ROLE`), `slice[start..end]` inspector with `Risk:` / `Decide:` callouts, `Usually Needed` gap chips, `Show unmapped`, and Plain/Markdown/`.json`/Print exports stamped with `[M1]`/`[M2]` provenance and `messages` / `mergeHistory` payloads.

## 2. Key Technical Decisions, Plan Adjustments & Phase 0 Bug Closures

1. **Exact Two-Stage Offset Projection (`Distilled -> Masked -> Raw`):** In distilled threads, quotes verified against `maskedText` map back through `mapMaskedSpanToOriginal()` into `distilledText` and then through `mapDistilledSpanToOriginal()` into the raw pasted transcript (`originalText`) with `splitsSurrogate()` safety, while turn-header timestamp prefixes (`[12/10/26, 09:42 AM]`) are excluded from date scanning so chat timestamps never override real launch dates.
2. **Thread-Aware Contradiction Sequencing:** When analyzing multi-turn threads in `evaluateSafetyGuards()`, premature cross-turn contradiction checks wait until `applyThreadGovernanceToFields()` has filtered out non-client speaker turns and marked earlier turns `isSuperseded: true` so valid strictly anchored later updates (e.g., `$3,000` -> `$4,500`) keep their `"confirmed"` status instead of degrading to `"detected_needs_review"`.
3. **Human Edit Lock Invariant Across Merges:** `computeReplyMergePreview()` never overwrites or removes `userEdited`, `auditorOverriddenByUser`, or manual `na` single-cardinality fields unless the user explicitly checks `"Override my edit"` inside Step 2 of `MergeReplyDrawer`. In multi-cardinality fields, clean inclusions supersede only unedited exclusions (`isSuperseded: true`), and flagged traps in `M2`/`M3` never silently confirm or delete prior verified commitments.
4. **Comma-Separated Negation Isolation & Omitted Clause Net:** `splitClauseByConnectors()` stops exclusion cues like `"Skip ERP sync, fixed budget is $5,000"` at independent comma clauses while keeping comma-separated feature lists protected, and `synthesizeOmittedNegatedScopeItems()` ensures `core_features` negations omitted by minimal-thinking Gemini runs remain flagged.
5. **Phase 0 Closure of Round 2 Quirks & Plan Adjustments:**
   - Closed all 4 disclosed Round 2 quirks: computed exact masked offsets via `mapOriginalSpanToMasked()` in `ADD_ITEM_FROM_UNCOVERED` (`reducer.ts`); corrected bakery showcase slice index `slice[13..19]` for `"modern"` (`LandingPage.tsx`); differentiated Markdown output (`**Subject:** ...`, numbered `**Field** (*priority*):`) from Plain Text in `formatClientQuestionsEmail()`; and tracked per-amount search cursors across repeated identical currency strings in `fallback.ts`.
   - Plan refinements recorded during Round 3 execution: hosting remains on Cloudflare Workers (`next@16.4.6`) rather than Vercel so all heavy NLP and diffing stay in the browser (`<= 10 ms` Worker CPU), incremental Pass-2 audit triggers selectively on `newlyConfirmedItemIds` with the reply's masked text, and temporary BYOK session keys stay supported across both `/api/analyze` and `/api/audit`.

## 3. Improvements Shipped in Round 3 (16-19 Dec 2026)

1. **Improvement 1 - Auditor Pass & Decision Diff (`gemini-decision-2` Path A Upgrade Shipped):**
   - **Modules:** `lib/ai/decision2.ts`, `lib/engine/auditor.ts`, `app/api/audit/route.ts`, `lib/ai/gemini.ts`, `lib/engine/analyzeClient.ts`, `lib/engine/reducer.ts`, `components/WorkspaceApp.tsx`, `components/RedlinerDocument.tsx`, `components/BriefPanel.tsx`.
   - **Mechanism:** Non-blocking post-Pass-1 adversarial review via `gemini-decision-2` (`apiVersion: "v1beta"`, `6,000 ms` timeout, zero output tokens) with `AUDITOR_BACKEND=decision2|flash-lite` + `x-auditor-backend` selector and deterministic `runLocalAuditorPass()` failover covering 7 core implicit capability classes (`auth_login`, `payments_checkout`, `booking_scheduling`, `cms_admin`, `multilingual` with `S10` bounded ownership exemption, `third_party_integration`, `search_filtering`) plus `other_hidden_scope` (`live chat`, `AI chatbot/RAG`, `multi-tenant portals`, `HIPAA/SOC2`), Decision Diff panel with `% conf` readout, and `OVERRIDE_AUDITOR_KEEP` human lock.
2. **Improvement 2 - Multi-Message Thread Engine & Big-Chat Distiller (Shipped):**
   - **Modules:** `lib/engine/threadParser.ts`, `lib/engine/threadDistiller.ts`, `lib/engine/guards.ts`, `lib/engine/pipeline.ts`, `lib/engine/fallback.ts`, `lib/rules/samples.ts` (`THREAD_R3`), `components/RequestInput.tsx`, `components/LandingPage.tsx`, `components/RedlinerDocument.tsx`, `components/BriefPanel.tsx`.
   - **Mechanism:** Deterministic 5-format parser with strict spec-header rejection (`isSpecLabel`), `25,000 -> <=4,800` char browser distillation with exact raw offset restoration and turn-header exclusion, non-client authority flagging (`non_client_speaker:*`), cross-turn chronological override (`isSuperseded`), capability reversal superseding, reversible `UPDATE_SPEAKER_ROLE` toggles, and `Omitted Low-Signal Turns` inspection drawer.
3. **Improvement 3 - Client Reply Merge & Multi-Message Accumulation (Shipped):**
   - **Modules:** `lib/types/brief.ts`, `lib/engine/replyMerge.ts`, `lib/engine/analyzeClient.ts`, `lib/engine/reducer.ts`, `lib/engine/exportFormat.ts`, `lib/rules/samples.ts` (`SAMPLE_CLIENT_REPLIES`), `components/MergeReplyDrawer.tsx`, `components/RedlinerDocument.tsx`, `components/BriefPanel.tsx`, `components/QuestionsPanel.tsx`, `components/WorkspaceApp.tsx`.
   - **Mechanism:** Interactive `"Add Client Reply"` / `"Got a reply? Merge client answers"` workflow with 1-click `"Load Sample Client Reply"`, PII-masked prior context builder, pure merge diff preview (`Before -> After` status tags, Readiness delta, auto-retired open questions, 100% edit-lock enforcement with optional unlock), `M1`/`M2`/`M3` Redliner tabs with provenance tags, `APPLY_REPLY_MERGE` + `UNDO_LAST_MERGE`, incremental Pass-2 audit on `newlyConfirmedItemIds`, and `[M2]`-tagged Plain/Markdown/JSON exports.

## 4. Verification & Evaluation Results (Verified Post-Phase-3 Runs)

### Core 12-Request Benchmark (`npm run eval -- --verbose` on `eval/synthetic-requests.json`)

| Mode | Cases | False Confirmation Rate | Missing-Field Recall | Guard Trap Block Rate | Avg Latency (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| General Chatbot Baseline (`gemini-3.5-flash-lite`, unconstrained, Round 3) | 12 | `22.1%` (`23/104`) | `87.7%` (`71/81`) | `36.4%` (`8/22`) | `5616.80` |
| BriefReady Fallback (`runRuleOnlyFallback`, post-Path-A) | 12 | `0.0%` (`0/104`) | `97.5%` (`79/81`) | `100.0%` (`22/22`) | `15.16` |
| BriefReady Hybrid (`gemini-3.5-flash-lite`, `minimal`, post-Path-A) | 12 | `0.0%` (`0/104`) | `100.0%` (`81/81`) | `100.0%` (`22/22`) | `2576.04` |

### Improvement 1 Benchmark (`npm run eval:auditor` on `eval/auditor-stress.json`, post-Path-A)

| Mode | Cases | Implicit-Assumption Catch | Explicit-Spec Retention | Avg Latency (ms) | P95 Latency (ms) | Avg Input Tokens |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Local Auditor (`runLocalAuditorPass`) | 12 | `100.0%` (`10/10`) | `100.0%` (`15/15`) | `0.26` | `1.24` | `0.0` |
| Decision-2 Auditor (`auditConfirmedItemsWithDecision2`) | 12 | `100.0%` (`10/10`) | `100.0%` (`15/15`) | `548.16` | `2018.95` | `1014.8` |

*(Note: `1 of 12` Decision-2 call -- `S01` -- timed out at `6,000 ms` and failed over seamlessly to `runLocalAuditorPass()`.)*

### Path A Adversarial Edge & Chaos Benchmark (`npm run eval:edge` & `eval:edge:local` on `eval/edge-adversarial.json`)

| Mode | Bucket A (`E01-E06`) | Bucket B (`E07-E11`) | Bucket C (`E12-E16`) | Bucket D (`E17-E19`) | Chaos `E20` Failover | False Confirms |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Offline (`--local-only`, `278.7 ms`) | `31/31` | `5/5` traps, `5/5` ctrls | `27/27` (`72/72` offsets) | `19/19` | `passed=true` (`3.23 ms`) | `0` |
| Live Path A (`Decision-2` + `Flash-Lite`) | `31/31` (`12316 ms`) | `5/5` traps, `5/5` ctrls (`406 ms` avg / `427 ms` P95) | `27/27` (`42/42` offsets, `3658 ms`) | `19/19` (`11468 ms`) | `passed=true` (`5.49 ms`) | `0` |

*(Telemetry on live `eval:edge`: `Decision2AvgTokens=1296.2`, `Decision2PeakTokens=2464`, `D2Failovers=0`, `ExtractFailovers=1` recovered cleanly locally with `0` misses.)*

### Improvement 2 Benchmark (`npm run eval:threads -- --verbose` on `eval/thread-stress.json`)

| Mode | Cases | Freelancer False Confirms | Big-Chat `<=5k` | Raw Offset Match | Overrides | Guard Checks | False Threads | Avg Latency (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `fallback_threads` | 10 | `0/25` | `2/2 (100%)` | `61/61 (100.0%)` | `14/14 (100.0%)` | `18/18 (100.0%)` | `0/13 (0.0%)` | `19.01` |
| `hybrid_threads` | 10 | `0/8` | `2/2 (100%)` | `30/30 (100.0%)` | `14/14 (100.0%)` | `17/18 (94.4%)` | `0/13 (0.0%)` | `8357.97` |

*(Note: Single-speaker negative controls include all `12` cases in `eval/synthetic-requests.json` plus structured spec `T10` = `0/13` false threads. In `hybrid_threads`, `1 of 10` call -- `T01` -- timed out upstream and fell back locally; `T07` confirmed `"product catalog"` under `pages_sections` while keeping `"blog"` negated/unclear under `core_features`, causing `17/18` strictly against `"pages_sections"` not-confirmed check while `0` `"blog"` confirmations leaked.)*

### Improvement 3 Benchmark (`npm run eval:merge -- --verbose` on `eval/merge-stress.json`)

| Mode | Cases | False Confirm Rate | Edit Lock Retention | Question Retirement | M2/M3 Offset Integrity | Scenario Checks | Avg Latency (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `fallback_merge` | 8 | `0.0% (0/6)` | `3/3 (100.0%)` | `11/11 (100.0%)` | `28/28 (100.0%)` | `19/19` | `18.66` |
| `hybrid_merge` | 8 | `0.0% (0/6)` | `3/3 (100.0%)` | `11/11 (100.0%)` | `22/22 (100.0%)` | `19/19` | `11300.71` |
