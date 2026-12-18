import { describe, expect, it, vi } from "vitest";
import { runRuleOnlyFallback } from "@/lib/engine/fallback";
import { buildHybridAnalysis, prepareRequestForAI } from "@/lib/engine/pipeline";
import { analyzeClientReply } from "@/lib/engine/analyzeClient";
import {
  buildReplyPriorContext,
  computeReplyMergePreview,
} from "@/lib/engine/replyMerge";
import { briefReducer, initialWorkspaceState } from "@/lib/engine/reducer";
import {
  formatAnalysisJson,
  formatDeliverablesChecklist,
  formatFullBrief,
} from "@/lib/engine/exportFormat";
import { SAMPLE_REQUESTS, getSampleClientReply } from "@/lib/rules/samples";

describe("Client Reply Merge Engine (replyMerge.ts & orchestrator)", () => {
  it("builds a PII-masked <=1800-char prior context for open questions", () => {
    const r09 = SAMPLE_REQUESTS.find((s) => s.id === "R09")!;
    const m1 = runRuleOnlyFallback(r09.text);
    const prior = buildReplyPriorContext(m1);

    expect(prior.length).toBeLessThanOrEqual(1800);
    expect(prior).not.toContain("maya@brightstudio.io");
    expect(prior).not.toContain("555-0194");
    expect(prior).toContain("Open questions awaiting client confirmation");
  });

  it("promotes missing fields, computes readiness delta, and auto-retires answered questions", () => {
    const m1 = runRuleOnlyFallback(
      "We need a 4-page dental clinic site on Webflow (Home, Services, Team, Contact). Fixed budget is $3,500."
    );
    const replyText =
      "Launch deadline is 2026-12-28. Include 2 rounds of revisions and 30 days of post-launch bug support.";
    const m2 = runRuleOnlyFallback(replyText);

    const preview = computeReplyMergePreview(m1, m2);

    expect(preview.nextMessageId).toBe("M2");
    expect(preview.afterReadiness).toBeGreaterThan(preview.beforeReadiness);
    expect(preview.deltaPoints).toBeGreaterThan(0);
    expect(preview.mergedAnalysis.fields.deadline.status).toBe("confirmed");
    expect(preview.mergedAnalysis.fields.revisions.status).toBe("confirmed");
    expect(preview.mergedAnalysis.fields.post_launch_support.status).toBe(
      "confirmed"
    );
    expect(preview.retiredQuestions.map((q) => q.fieldId)).toEqual(
      expect.arrayContaining(["deadline", "revisions", "post_launch_support"])
    );
    expect(preview.mergedAnalysis.messages).toHaveLength(2);
    expect(preview.mergedAnalysis.mergeHistory).toHaveLength(1);
  });

  it("enforces 100% human edit locks (userEdited & auditorOverriddenByUser) unless explicitly unlocked", () => {
    const m1Base = runRuleOnlyFallback(
      "Need a 4-page portfolio site. Fixed budget is $5,000 and launch deadline is 2026-12-30. Core features: user login."
    );
    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis: m1Base,
    });
    const budgetId = m1Base.fields.budget.items[0].id;
    const deadlineId = m1Base.fields.deadline.items[0].id;
    const loginId = m1Base.fields.core_features.items.find((i) =>
      i.value.toLowerCase().includes("login")
    )!.id;

    state = briefReducer(state, {
      type: "EDIT_ITEM_VALUE",
      fieldId: "budget",
      itemId: budgetId,
      value: "$5,000 (Client confirmed)",
    });
    state = briefReducer(state, {
      type: "EDIT_ITEM_VALUE",
      fieldId: "deadline",
      itemId: deadlineId,
      value: "2026-12-30 (Locked)",
    });
    state = briefReducer(state, {
      type: "OVERRIDE_AUDITOR_KEEP",
      fieldId: "core_features",
      itemId: loginId,
    });

    const m2Reply = runRuleOnlyFallback(
      "Correction: fixed budget is $2,200 and launch deadline is 2026-12-10. Skip user login for Phase 1. Include 2 rounds of revisions."
    );

    const lockedPreview = computeReplyMergePreview(state.analysis!, m2Reply);
    expect(lockedPreview.lockedFieldIds).toEqual(
      expect.arrayContaining(["budget", "deadline", "core_features"])
    );
    expect(lockedPreview.mergedAnalysis.fields.budget.items[0].value).toBe(
      "$5,000 (Client confirmed)"
    );
    expect(lockedPreview.mergedAnalysis.fields.deadline.items[0].value).toBe(
      "2026-12-30 (Locked)"
    );
    expect(
      lockedPreview.mergedAnalysis.fields.core_features.items.some(
        (i) => i.id === loginId && !i.isSuperseded && i.status === "confirmed"
      )
    ).toBe(true);
    expect(lockedPreview.mergedAnalysis.fields.revisions.status).toBe(
      "confirmed"
    );

    // Explicit unlock allows M2 to supersede edited field
    const unlockedPreview = computeReplyMergePreview(state.analysis!, m2Reply, {
      unlockFields: ["budget"],
    });
    expect(unlockedPreview.lockedFieldIds).not.toContain("budget");
    const activeBudget = unlockedPreview.mergedAnalysis.fields.budget.items.find(
      (i) => !i.isSuperseded && i.status !== "na"
    );
    expect(activeBudget?.value).toBe("$2,200");
    expect(activeBudget?.sourceMessageId).toBe("M2");
  });

  it("masks PII in M2 before upload and preserves exact raw M2 slice offsets", async () => {
    const r09 = SAMPLE_REQUESTS.find((s) => s.id === "R09")!;
    const m1 = runRuleOnlyFallback(r09.text);
    const sampleReply = getSampleClientReply(r09.text);
    expect(sampleReply.sampleKey).toBe("R09");

    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        maskedText: string;
        maskedPriorContext?: string;
      };
      expect(body.maskedText).not.toContain("ops@brightstudio.io");
      expect(body.maskedText).not.toContain("555-0188");
      if (body.maskedPriorContext) {
        expect(body.maskedPriorContext).not.toContain("maya@brightstudio.io");
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              fieldId: "revisions",
              value: "2 rounds of revisions",
              polarity: "include",
              proposedStatus: "confirmed",
              evidenceSpan: "2 rounds of revisions",
            },
            {
              fieldId: "core_features",
              value: "patient login",
              polarity: "include",
              proposedStatus: "confirmed",
              evidenceSpan: "patient login",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const { replyAnalysis, preview } = await analyzeClientReply(
      sampleReply.text,
      m1,
      { fetchFn: fetchMock as unknown as typeof fetch }
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(preview.replyMessageRecord.replacements.length).toBeGreaterThanOrEqual(
      2
    );

    const loginItem = preview.mergedAnalysis.fields.core_features.items.find(
      (i) => i.sourceMessageId === "M2" && i.value.includes("patient login")
    );
    expect(loginItem).toBeDefined();
    expect(
      replyAnalysis.originalText.slice(loginItem!.origStart, loginItem!.origEnd)
    ).toBe("patient login");
  });

  it("handles capability reversal from M1 exclusion to M2 clean inclusion", () => {
    const m1Text =
      "We want a 4-page Webflow site. We don't need a blog yet. Fixed budget is $3,500.";
    const prep1 = prepareRequestForAI(m1Text);
    const m1 = buildHybridAnalysis(
      m1Text,
      [
        {
          fieldId: "pages_sections",
          value: "4 pages",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "4-page",
        },
        {
          fieldId: "core_features",
          value: "Exclude blog",
          polarity: "exclude",
          proposedStatus: "unclear",
          evidenceSpan: "We don't need a blog yet.",
        },
      ],
      prep1
    );

    const m2Text = "Actually include a blog and 2 rounds of revisions.";
    const prep2 = prepareRequestForAI(m2Text);
    const m2 = buildHybridAnalysis(
      m2Text,
      [
        {
          fieldId: "core_features",
          value: "Blog",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "include a blog",
        },
        {
          fieldId: "revisions",
          value: "2 rounds of revisions",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "2 rounds of revisions",
        },
      ],
      prep2
    );

    const preview = computeReplyMergePreview(m1, m2);
    const oldExclusion = preview.mergedAnalysis.fields.core_features.items.find(
      (i) => i.polarity === "exclude"
    );
    const newInclusion = preview.mergedAnalysis.fields.core_features.items.find(
      (i) => i.sourceMessageId === "M2" && i.polarity === "include"
    );
    expect(oldExclusion?.isSuperseded).toBe(true);
    expect(oldExclusion?.supersededByMessageId).toBe("M2");
    expect(newInclusion?.status).toBe("confirmed");
  });

  it("supports APPLY_REPLY_MERGE, UNDO_LAST_MERGE, and multi-message export provenance", () => {
    const m1Text =
      "Need a 4-page site on Webflow (Home, Pricing). Fixed budget is $3,500.";
    const prep1 = prepareRequestForAI(m1Text);
    const m1 = buildHybridAnalysis(
      m1Text,
      [
        {
          fieldId: "pages_sections",
          value: "Home, Pricing",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "Home, Pricing",
        },
        {
          fieldId: "technical_constraints",
          value: "Webflow",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "Webflow",
        },
        {
          fieldId: "budget",
          value: "$3,500",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "$3,500",
        },
      ],
      prep1
    );
    const m2Text =
      "Include FAQ page, launch deadline is 2026-12-28, and 2 rounds of revisions.";
    const prep2 = prepareRequestForAI(m2Text);
    const m2 = buildHybridAnalysis(
      m2Text,
      [
        {
          fieldId: "pages_sections",
          value: "FAQ page",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "FAQ page",
        },
        {
          fieldId: "deadline",
          value: "2026-12-28",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "2026-12-28",
        },
        {
          fieldId: "revisions",
          value: "2 rounds of revisions",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "2 rounds of revisions",
        },
      ],
      prep2
    );
    const preview = computeReplyMergePreview(m1, m2);

    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis: m1,
    });
    const beforeScore = state.analysis!.readinessScore;

    state = briefReducer(state, {
      type: "APPLY_REPLY_MERGE",
      mergedAnalysis: preview.mergedAnalysis,
      retiredQuestionIds: preview.retiredQuestions.map((q) => q.id),
      focusItemId: preview.newlyConfirmedItemIds[0] ?? null,
    });

    expect(state.lastMergeUndoSnapshot).not.toBeNull();
    expect(state.analysis!.readinessScore).toBeGreaterThan(beforeScore);

    const fullBriefText = formatFullBrief(state.analysis!, "plain");
    const checklistText = formatDeliverablesChecklist(state.analysis!, "plain");
    const exportedJson = JSON.parse(formatAnalysisJson(state.analysis!)) as {
      messages: unknown[];
      mergeHistory: unknown[];
    };

    expect(fullBriefText).toContain("[M2]");
    expect(checklistText).toContain("[M1]");
    expect(checklistText).toContain("[M2]");
    expect(exportedJson.messages).toHaveLength(2);
    expect(exportedJson.mergeHistory).toHaveLength(1);

    state = briefReducer(state, { type: "UNDO_LAST_MERGE" });
    expect(state.lastMergeUndoSnapshot).toBeNull();
    expect(state.analysis!.readinessScore).toBe(beforeScore);
    expect(state.analysis!.messages).toBeUndefined();
  });

  it("supersedes cross-field generic exclusions like 'online pharmacy page' in M4 reversal (E17)", () => {
    const m1Text =
      "Need a 3-page veterinary clinic site (Home, Care, Contact) launching 2026-09-20. We don't need an online pharmacy page yet.";
    const prep1 = prepareRequestForAI(m1Text);
    const m1 = buildHybridAnalysis(
      m1Text,
      [
        {
          fieldId: "core_features",
          value: "Exclude online pharmacy page",
          polarity: "exclude",
          proposedStatus: "unclear",
          evidenceSpan: "We don't need an online pharmacy page yet",
        },
      ],
      prep1
    );

    const m2Text =
      "Correction: add the online pharmacy page after all, include it in launch scope.";
    const prep2 = prepareRequestForAI(m2Text);
    const m2 = buildHybridAnalysis(
      m2Text,
      [
        {
          fieldId: "pages_sections",
          value: "online pharmacy page",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "online pharmacy page",
        },
      ],
      prep2
    );

    const preview = computeReplyMergePreview(m1, m2);
    const oldExcl = preview.mergedAnalysis.fields.core_features.items.find(
      (i) => i.polarity === "exclude"
    );
    const activeInc = preview.mergedAnalysis.fields.pages_sections.items.find(
      (i) =>
        i.sourceMessageId === "M2" &&
        i.value.toLowerCase().includes("online pharmacy")
    );
    expect(oldExcl?.isSuperseded).toBe(true);
    expect(oldExcl?.supersededByMessageId).toBe("M2");
    expect(oldExcl?.status).toBe("na");
    expect(activeInc?.status).toBe("confirmed");
  });
});
