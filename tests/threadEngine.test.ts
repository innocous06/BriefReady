import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  isSpecLabel,
  parseMessageThread,
} from "@/lib/engine/threadParser";
import {
  distillThreadForAnalysis,
  mapDistilledSpanToOriginal,
  MAX_DISTILLED_CHARS,
} from "@/lib/engine/threadDistiller";
import { analyzeRequest } from "@/lib/engine/analyzeClient";
import { runRuleOnlyFallback } from "@/lib/engine/fallback";
import { buildHybridAnalysis, prepareRequestForAI } from "@/lib/engine/pipeline";
import { briefReducer, initialWorkspaceState } from "@/lib/engine/reducer";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";
import { collectAuditableItems } from "@/lib/engine/auditor";
import { SAMPLE_REQUESTS } from "@/lib/rules/samples";

describe("Thread Parser (parseMessageThread & isSpecLabel)", () => {
  it("parses all 5 chat formats and tracks multi-line continuation offsets", () => {
    const waBracket = [
      "[12/10/26, 09:42 AM] Priya: Hi team,",
      "Need a 5 page site.",
      "[12/10/26, 09:45 AM] Dev: Sounds good, what is your budget?",
    ].join("\n");
    const r1 = parseMessageThread(waBracket);
    expect(r1.isThread).toBe(true);
    expect(r1.turns).toHaveLength(2);
    expect(r1.turns[0].rawText).toContain("Need a 5 page site.");
    expect(
      waBracket.slice(r1.turns[0].start, r1.turns[0].end)
    ).toContain("[12/10/26, 09:42 AM] Priya:");

    const waDash = [
      "12/10/2026, 10:15 AM - Maya: Build a Webflow portfolio.",
      "12/10/2026, 10:17 AM - Alex (Dev): Our estimate is $5,000.",
    ].join("\n");
    const r2 = parseMessageThread(waDash);
    expect(r2.isThread).toBe(true);
    expect(r2.turns.map((t) => t.speaker)).toEqual(["Maya", "Alex (Dev)"]);
    expect(r2.turns[1].role).toBe("freelancer");

    const slack = [
      "Neha [10:14 AM]: We need Shopify checkout.",
      "Sam (Freelancer) [10:17 AM]: Budget estimate is $4,200.",
    ].join("\n");
    const r3 = parseMessageThread(slack);
    expect(r3.isThread).toBe(true);
    expect(r3.turns[1].role).toBe("freelancer");

    const emailThread = [
      "From: Maya <maya@example.com>",
      "We need 4 pages with Webflow.",
      "On Mon, Dec 10, Alex wrote:",
      "Our rough estimate is $3,500.",
    ].join("\n");
    const r4 = parseMessageThread(emailThread);
    expect(r4.isThread).toBe(true);
    expect(r4.turns).toHaveLength(2);

    const plain = [
      "Ananya: Build a clinic booking website, budget $3,000.",
      "Rohan (Dev): Rough estimate with CRM sync is $6,000.",
    ].join("\n");
    const r5 = parseMessageThread(plain);
    expect(r5.isThread).toBe(true);
    expect(r5.turns[0].role).toBe("client");
    expect(r5.turns[1].role).toBe("freelancer");
  });

  it("blocks structured single-speaker spec headers and synthetic-requests from triggering thread mode", () => {
    expect(isSpecLabel("Budget")).toBe(true);
    expect(isSpecLabel("Pages")).toBe(true);
    expect(isSpecLabel("Timeline & budget")).toBe(true);
    expect(isSpecLabel("Content & delivery")).toBe(true);
    expect(isSpecLabel("Done & revisions")).toBe(true);
    expect(isSpecLabel("Priya")).toBe(false);

    const r04 = SAMPLE_REQUESTS.find((s) => s.id === "R04")!;
    expect(parseMessageThread(r04.text).isThread).toBe(false);

    const synthPath = path.resolve(
      process.cwd(),
      "eval/synthetic-requests.json"
    );
    const synthCases = JSON.parse(fs.readFileSync(synthPath, "utf8")) as Array<{
      id: string;
      text: string;
    }>;
    for (const c of synthCases) {
      expect(parseMessageThread(c.text).isThread, `Case ${c.id}`).toBe(false);
    }
  });

  it("tolerates WhatsApp timestamps in detectNonProjectInput without false low-alpha rejection", () => {
    const waSmallChat = [
      "[12/10/26, 09:42 AM] Priya: hi",
      "[12/10/26, 09:43 AM] Dev: morning",
      "[12/10/26, 09:44 AM] Priya: Need a 5 page website",
    ].join("\n");
    expect(detectNonProjectInput(waSmallChat).rejected).toBe(false);
    expect(detectNonProjectInput("12345 67890 !!! ###").rejected).toBe(true);
  });
});

describe("Big-Chat Distiller & Exact Raw Offset Mapping", () => {
  it("compresses >7,000-char chats under 4,800 chars and maps spans back to raw offsets", () => {
    const noiseTurns = Array.from({ length: 120 }, (_, i) => {
      const hh = String(9 + (i % 9)).padStart(2, "0");
      const mm = String(i % 60).padStart(2, "0");
      return i % 2 === 0
        ? `[12/05/26, ${hh}:${mm} AM] Priya: sounds good, let me check while on a call`
        : `[12/05/26, ${hh}:${mm} AM] Dev: ok no worries, pinging you shortly`;
    });
    const finalTurns = [
      "[12/10/26, 10:15 AM] Priya: Need 5 pages in Webflow for Apex Dental.",
      "[12/10/26, 10:20 AM] Dev: Our rough estimate is $8,000.",
      "[12/10/26, 10:24 AM] Priya: Fixed budget is $4,200 and launch deadline is 2026-12-28.",
    ];
    const hugeThread = [...noiseTurns, ...finalTurns].join("\n");
    expect(hugeThread.length).toBeGreaterThan(7000);

    const parsed = parseMessageThread(hugeThread);
    expect(parsed.isThread).toBe(true);

    const distilled = distillThreadForAnalysis(parsed, MAX_DISTILLED_CHARS);
    expect(distilled.distilled).toBe(true);
    expect(distilled.distilledText.length).toBeLessThanOrEqual(
      MAX_DISTILLED_CHARS
    );
    expect(distilled.omittedChatterCount).toBeGreaterThan(0);

    const targetPhrase = "fixed budget is $4,200";
    const lowerDistilled = distilled.distilledText.toLowerCase();
    const dStart = lowerDistilled.indexOf(targetPhrase);
    expect(dStart).toBeGreaterThanOrEqual(0);
    const dEnd = dStart + targetPhrase.length;

    const { origStart, origEnd } = mapDistilledSpanToOriginal(
      dStart,
      dEnd,
      distilled.segments,
      hugeThread
    );
    expect(hugeThread.slice(origStart, origEnd).toLowerCase()).toBe(
      targetPhrase
    );
  });

  it("enforces 5,000 limit for single messages while accepting up to 25,000 for threads in analyzeRequest", async () => {
    const overSingle = "Need a marketing website with 5 pages. ".repeat(150);
    expect(parseMessageThread(overSingle).isThread).toBe(false);
    await expect(
      analyzeRequest(overSingle, { forceFallback: true })
    ).rejects.toThrow(/5000-character limit/);

    const sample4 = SAMPLE_REQUESTS.find((s) => s.id === "THREAD_R3")!;
    const paddingNoise = Array.from(
      { length: 95 },
      (_, i) =>
        `[12/04/26, 09:${String(i % 60).padStart(2, "0")} AM] Dev: sounds good\n[12/04/26, 09:${String(i % 60).padStart(2, "0")} AM] Priya: cool`
    ).join("\n");
    const longThread = `${paddingNoise}\n${sample4.text}`;
    expect(longThread.length).toBeGreaterThan(5500);
    expect(longThread.length).toBeLessThan(25000);

    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        maskedText: string;
        maskedPriorContext?: string;
      };
      expect(body.maskedText.length).toBeLessThanOrEqual(5000);
      expect(body.maskedText).not.toContain("priya@roastcraft.in");
      expect(body.maskedPriorContext).toBe("Secondary contact [EMAIL_1].");
      expect(body.maskedPriorContext).not.toContain("priya@roastcraft.in");
      return new Response(
        JSON.stringify({
          items: [
            {
              fieldId: "budget",
              value: "$6,000",
              polarity: "include",
              proposedStatus: "confirmed",
              evidenceSpan: "$6,000",
            },
            {
              fieldId: "budget",
              value: "$4,500",
              polarity: "include",
              proposedStatus: "confirmed",
              evidenceSpan: "$4,500",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const result = await analyzeRequest(longThread, {
      priorContext: "Secondary contact priya@roastcraft.in.",
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.analysis.thread?.isThread).toBe(true);
    expect(result.analysis.thread?.distilled).toBe(true);
    expect(result.analysis.fields.budget.status).toBe("unclear");
    const priyaBudget = result.analysis.fields.budget.items.find((i) =>
      i.value.includes("4,500")
    );
    expect(priyaBudget?.status).toBe("confirmed");
    const devItem = result.analysis.fields.budget.items.find((i) =>
      i.value.includes("6,000")
    );
    expect(devItem?.status).toBe("unclear");
    expect(devItem?.flags.some((f) => f.startsWith("non_client_speaker:"))).toBe(
      true
    );
  });
});

describe("Source Authority, Chronology, Capability Reversal & Reducer", () => {
  it("blocks freelancer confirmations, resolves chronological overrides, and keeps same-turn contradictions", () => {
    const sample4 = SAMPLE_REQUESTS.find((s) => s.id === "THREAD_R3")!;
    const analysis = runRuleOnlyFallback(sample4.text);

    expect(analysis.thread?.isThread).toBe(true);
    expect(analysis.fields.budget.status).toBe("unclear");

    // Priya's $3,000 in T4 must be superseded by $4,500 in T6
    const t4Budget = analysis.fields.budget.items.find((i) =>
      i.value.includes("3,000")
    );
    const t6Budget = analysis.fields.budget.items.find((i) =>
      i.value.includes("4,500")
    );
    expect(t4Budget?.isSuperseded).toBe(true);
    expect(t4Budget?.supersededByMessageId).toBe("T6");
    expect(t6Budget?.status).toBe("confirmed");
    expect(t6Budget?.isSuperseded).toBeUndefined();
    expect(analysis.fields.deadline.status).toBe("confirmed");

    // Dev's $6,000 quote must stay unclear with non_client_speaker:Dev
    const devBudget = analysis.fields.budget.items.find(
      (i) => i.sourceSpeaker === "Dev" && i.value.includes("6,000")
    );
    expect(devBudget?.status).toBe("unclear");
    expect(devBudget?.flags).toContain("non_client_speaker:Dev");

    // Competitor $500 must NOT confirm
    expect(
      analysis.fields.budget.items.some(
        (i) => i.value.includes("$500") && i.status === "confirmed"
      )
    ).toBe(false);

    // Same-turn contradiction still flags contradiction
    const sameTurnConflict = [
      "[12/10/26, 10:00 AM] Kiran: Fixed budget is $3,000. Separate note: budget cap is $4,800.",
      "[12/10/26, 10:05 AM] Dev: Thanks, will double check.",
    ].join("\n");
    const sameTurnAnalysis = runRuleOnlyFallback(sameTurnConflict);
    expect(sameTurnAnalysis.fields.budget.status).toBe("contradiction");
  });

  it("handles cross-turn capability reversal (T2 include blog -> T6 skip blog)", () => {
    const reversal = [
      "[12/10/26, 09:00 AM] Nora: Include a blog and product catalog for shoppers.",
      "[12/10/26, 09:05 AM] Alex: Rough estimate is $4,000.",
      "[12/10/26, 09:10 AM] Nora: Actually skip the blog for Phase 1, we don't need a blog yet.",
    ].join("\n");
    const analysis = runRuleOnlyFallback(reversal);
    const blogItems = [
      ...analysis.fields.core_features.items,
      ...analysis.fields.pages_sections.items,
    ].filter((i) => i.value.toLowerCase().includes("blog"));
    const positiveSuperseded = blogItems.find(
      (i) => i.polarity === "include" && i.isSuperseded
    );
    const negatedActive = blogItems.find(
      (i) => !i.isSuperseded && i.polarity === "exclude"
    );
    expect(positiveSuperseded).toBeDefined();
    expect(positiveSuperseded?.supersededByMessageId).toBe("T3");
    expect(negatedActive).toBeDefined();
    expect(negatedActive?.status).not.toBe("confirmed");
  });

  it("supports reversible UPDATE_SPEAKER_ROLE and collects zero freelancer items for Auditor", () => {
    const sample4 = SAMPLE_REQUESTS.find((s) => s.id === "THREAD_R3")!;
    const analysis = runRuleOnlyFallback(sample4.text);

    // Collect auditable items: superseded or non-client items must be excluded
    const auditable = collectAuditableItems(analysis);
    expect(auditable.some((i) => i.sourceRole === "freelancer")).toBe(false);
    expect(auditable.some((i) => i.isSuperseded)).toBe(false);

    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis,
    });
    const beforeScore = state.analysis!.readinessScore;

    // Flip Dev -> client
    state = briefReducer(state, {
      type: "UPDATE_SPEAKER_ROLE",
      speaker: "Dev",
      role: "client",
    });
    const devSpeakerAfter = state.analysis!.thread?.speakers.find(
      (s) => s.name === "Dev"
    );
    expect(devSpeakerAfter?.role).toBe("client");
    const devItemAsClient = state.analysis!.fields.budget.items.find(
      (i) => i.sourceSpeaker === "Dev" && i.value.includes("6,000")
    );
    expect(
      devItemAsClient?.flags.some((f) => f.startsWith("non_client_speaker:"))
    ).toBe(false);

    // Flip Dev back -> freelancer
    state = briefReducer(state, {
      type: "UPDATE_SPEAKER_ROLE",
      speaker: "Dev",
      role: "freelancer",
    });
    expect(state.analysis!.readinessScore).toBe(beforeScore);
    const devRestored = state.analysis!.fields.budget.items.find(
      (i) => i.sourceSpeaker === "Dev" && i.value.includes("6,000")
    );
    expect(devRestored?.status).toBe("unclear");
    expect(devRestored?.flags).toContain("non_client_speaker:Dev");
  });

  it("maps uncovered sentence offsets cleanly through distilled threads in ADD_ITEM_FROM_UNCOVERED", () => {
    const padding = Array.from(
      { length: 90 },
      (_, i) =>
        `[12/01/26, 09:${String(i % 60).padStart(2, "0")} AM] Dev: cool\n[12/01/26, 09:${String(i % 60).padStart(2, "0")} AM] Priya: ok`
    ).join("\n");
    const tail = [
      "[12/10/26, 10:00 AM] Priya: Build 5 pages for Harvest Bakery in Webflow.",
      "[12/10/26, 10:05 AM] Priya: Custom sustainability pledge note must appear in every printed invoice packet.",
    ].join("\n");
    const thread = `${padding}\n${tail}`;
    const analysis = runRuleOnlyFallback(thread);
    const uncovered = (analysis.uncoveredSentences ?? []).find((u) =>
      u.text.includes("Custom sustainability pledge")
    );
    expect(uncovered).toBeDefined();

    const state = briefReducer(
      briefReducer(initialWorkspaceState, { type: "SET_ANALYSIS", analysis }),
      {
        type: "ADD_ITEM_FROM_UNCOVERED",
        fieldId: "project_goal_audience",
        start: uncovered!.start,
        end: uncovered!.end,
        text: uncovered!.text,
      }
    );
    const added = state.analysis!.fields.project_goal_audience.items.find((i) =>
      i.id.startsWith("uncovered_")
    );
    expect(added).toBeDefined();
    expect(added!.maskedEnd).toBeGreaterThan(added!.maskedStart);
    expect(
      state.analysis!.maskedText.slice(added!.maskedStart, added!.maskedEnd)
    ).toContain("Custom sustainability pledge");
    expect(added!.sourceSpeaker).toBe("Priya");
  });

  it("synthesizes omitted negated scope clauses in buildHybridAnalysis (R09 'We don't need a blog yet')", () => {
    const r09 = SAMPLE_REQUESTS.find((s) => s.id === "R09")!;
    const prepared = prepareRequestForAI(r09.text);

    // Simulate Gemini thinking_level='minimal' dropping the negative clause
    const hybrid = buildHybridAnalysis(
      r09.text,
      [
        {
          fieldId: "budget",
          value: "$3,500",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "$3,500",
        },
      ],
      prepared
    );

    const blogExclusion = hybrid.fields.core_features.items.find((i) =>
      i.value.toLowerCase().includes("blog")
    );
    expect(blogExclusion).toBeDefined();
    expect(blogExclusion?.polarity).toBe("exclude");
    expect(blogExclusion?.status).toBe("unclear");
    expect(hybrid.fields.core_features.status).toBe("unclear");
  });

  it("stops comma-delimited 'Skip X, fixed budget is $5,000' from falsely negating budget", () => {
    const msg = [
      "[12/10/26, 10:15 AM] Priya: Skip ERP sync, fixed budget is $5,000 and launch deadline is 2026-12-24.",
      "[12/10/26, 10:18 AM] Dev: Sounds good, noted!",
    ].join("\n");
    const analysis = runRuleOnlyFallback(msg);
    expect(analysis.fields.budget.status).toBe("confirmed");
    expect(analysis.fields.deadline.status).toBe("confirmed");
    expect(
      analysis.fields.budget.items.some((i) =>
        i.flags.some((f) => f.startsWith("check_negation:"))
      )
    ).toBe(false);
  });

  it("parses forwarded multi-comma email chains (E13) and supersedes older dates in both chronological directions", () => {
    const bottomPosted = [
      "From: Clara Kim <clara@verveatelier.io>",
      "We need a 3-page interior architecture site (Home, Work, Contact) with a fixed budget of $4,700 and launch on May 5.",
      "",
      "On Thu, Dec 17, 2026, Clara Kim wrote:",
      "Quick update on the schedule - photography ran late so let us push launch to May 18 and add 2 rounds of revisions.",
      "",
      "On Fri, Dec 18, 2026, Clara Kim wrote:",
      "Wait - our final launch target is June 2 so press kit assets align cleanly.",
    ].join("\n");

    const parsed = parseMessageThread(bottomPosted);
    expect(parsed.isThread).toBe(true);
    expect(parsed.turns).toHaveLength(3);
    expect(parsed.turns.every((t) => t.speaker === "Clara Kim")).toBe(true);

    const fb = runRuleOnlyFallback(bottomPosted);
    const activeDates = fb.fields.deadline.items.filter(
      (i) => !i.isSuperseded && i.status !== "na"
    );
    expect(activeDates).toHaveLength(1);
    expect(activeDates[0].evidenceSpan).toBe("June 2");

    // Top-posted newest-first email chain: top reply is newest -> supersedes older quoted dates below
    const topPosted = [
      "From: Clara Kim <clara@verveatelier.io>",
      "Final launch target is June 2 so press kit assets align cleanly.",
      "",
      "On Fri, Dec 18, 2026, Clara Kim wrote:",
      "Quick update - push launch to May 18.",
      "",
      "On Thu, Dec 17, 2026, Clara Kim wrote:",
      "Initial target launch on May 5.",
    ].join("\n");

    const topFb = runRuleOnlyFallback(topPosted);
    const topActive = topFb.fields.deadline.items.filter(
      (i) => !i.isSuperseded && i.status !== "na"
    );
    expect(topActive).toHaveLength(1);
    expect(topActive[0].evidenceSpan).toBe("June 2");
  });

  it("allows later clean client approval of an earlier freelancer pitch (E15) while keeping unapproved pitches blocked", () => {
    const thread = [
      "[12/16/26, 09:00 AM] Client: We need a 4-page specialty coffee site for Copper Kettle Roasters.",
      "[12/16/26, 09:04 AM] Agency Dev: We can deliver it for $3,900 aiming for 2026-08-15, plus an optional loyalty points system.",
      "[12/16/26, 09:10 AM] Client: Approved - fixed budget is $3,900 and launch deadline is 2026-08-15, with 2 rounds of revisions.",
    ].join("\n");

    const fb = runRuleOnlyFallback(thread);
    expect(fb.fields.budget.status).toBe("confirmed");
    expect(fb.fields.deadline.status).toBe("confirmed");
    expect(fb.fields.revisions.status).toBe("confirmed");
    expect(
      fb.fields.budget.items.some(
        (i) => i.sourceSpeaker === "Agency Dev" && i.status === "confirmed"
      )
    ).toBe(false);
    expect(
      fb.fields.budget.items.some(
        (i) => i.sourceSpeaker === "Client" && i.status === "confirmed"
      )
    ).toBe(true);
  });
});
