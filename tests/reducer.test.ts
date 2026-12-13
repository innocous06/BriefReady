import { describe, expect, it } from "vitest";
import { maskPII } from "@/lib/engine/masker";
import { runRuleOnlyFallback } from "@/lib/engine/fallback";
import { buildHybridAnalysis } from "@/lib/engine/pipeline";
import {
  briefReducer,
  countCleanFallbackHits,
  initialWorkspaceState,
} from "@/lib/engine/reducer";
import { buildHighlightSegments } from "@/lib/engine/highlightSegments";
import {
  formatClientQuestionsEmail,
  formatDeliverablesChecklist,
} from "@/lib/engine/exportFormat";
import type { RawExtractionItem } from "@/lib/types/brief";

describe("workspace reducer and deliverables filtering", () => {
  it("confirming a negated item via CONFIRM_OUT_OF_SCOPE raises readiness and keeps it out of Deliverables Checklist", () => {
    const text =
      "We need a Contact form. We don't need a blog yet. Launch on 2026-12-20.";
    const rawItems: RawExtractionItem[] = [
      {
        fieldId: "core_features",
        value: "Contact form",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "Contact form",
      },
      {
        fieldId: "pages_sections",
        value: "Exclude blog (phase 1)",
        polarity: "exclude",
        proposedStatus: "unclear",
        evidenceSpan: "blog",
      },
      {
        fieldId: "deadline",
        value: "2026-12-20",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "2026-12-20",
      },
    ];

    const initialAnalysis = buildHybridAnalysis(text, rawItems);
    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis: initialAnalysis,
    });

    const beforeScore = state.analysis!.readinessScore;
    expect(state.analysis!.fields.pages_sections.status).toBe("unclear");

    const blogItem = state.analysis!.fields.pages_sections.items[0];
    state = briefReducer(state, {
      type: "CONFIRM_OUT_OF_SCOPE",
      fieldId: "pages_sections",
      itemId: blogItem.id,
    });

    expect(state.analysis!.fields.pages_sections.status).toBe("confirmed");
    expect(state.analysis!.fields.pages_sections.items[0].isOutOfScope).toBe(
      true
    );
    expect(state.analysis!.readinessScore).toBeGreaterThan(beforeScore);

    const checklist = formatDeliverablesChecklist(state.analysis!, "markdown");
    expect(checklist).toContain("Contact form");
    expect(checklist.toLowerCase()).not.toContain("blog");
  });

  it("marking a missing field N/A raises readiness by its exact weight and removes its auto question", () => {
    const text = "Need a Contact form.";
    const rawItems: RawExtractionItem[] = [
      {
        fieldId: "core_features",
        value: "Contact form",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "Contact form",
      },
    ];
    const analysis = buildHybridAnalysis(text, rawItems);
    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis,
    });

    expect(state.analysis!.weightedEarned).toBe(3);
    expect(
      state.analysis!.questions.some((q) => q.fieldId === "budget")
    ).toBe(true);

    state = briefReducer(state, {
      type: "MARK_FIELD_NA",
      fieldId: "budget",
    });

    expect(state.analysis!.fields.budget.status).toBe("na");
    expect(state.analysis!.weightedEarned).toBe(6);
    expect(state.analysis!.readinessScore).toBe(Math.round((6 / 27) * 100));
    expect(
      state.analysis!.questions.some((q) => q.fieldId === "budget")
    ).toBe(false);

    state = briefReducer(state, {
      type: "MARK_FIELD_NA",
      fieldId: "budget",
    });
    expect(state.analysis!.fields.budget.status).toBe("missing");
    expect(state.analysis!.weightedEarned).toBe(3);
    expect(
      state.analysis!.questions.some((q) => q.fieldId === "budget")
    ).toBe(true);
  });

  it("exposes maskPII cleanly alongside manual entries without fabricating quotes", () => {
    const text = "Email me@test.com for details.";
    const { maskedText } = maskPII(text);
    expect(maskedText).toContain("[EMAIL_1]");

    const analysis = buildHybridAnalysis(text, []);
    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis,
    });

    state = briefReducer(state, {
      type: "SET_MANUAL_FIELD_VALUE",
      fieldId: "budget",
      value: "$2,000 fixed",
    });

    expect(state.analysis!.fields.budget.status).toBe("confirmed");
    expect(state.analysis!.fields.budget.items[0].evidenceSpan).toBe("");
    expect(state.analysis!.fields.budget.items[0].flags).toContain(
      "manual_user_entry"
    );
  });

  it("resolves single-cardinality contradiction when accepting the winning item and awards full weight", () => {
    const text = "Launch on May 10. Actually launch on June 20.";
    const rawItems: RawExtractionItem[] = [
      {
        fieldId: "deadline",
        value: "May 10",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "May 10",
      },
      {
        fieldId: "deadline",
        value: "June 20",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "June 20",
      },
    ];

    const initialAnalysis = buildHybridAnalysis(text, rawItems);
    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis: initialAnalysis,
    });

    expect(state.analysis!.fields.deadline.status).toBe("contradiction");
    expect(state.analysis!.weightedEarned).toBe(0);

    const winningItem = state.analysis!.fields.deadline.items[1];
    const losingItem = state.analysis!.fields.deadline.items[0];
    state = briefReducer(state, {
      type: "ACCEPT_AS_DELIVERABLE",
      fieldId: "deadline",
      itemId: winningItem.id,
    });

    expect(state.analysis!.fields.deadline.status).toBe("confirmed");
    expect(state.analysis!.fields.deadline.items[1].status).toBe("confirmed");
    expect(state.analysis!.fields.deadline.items[0].id).toBe(losingItem.id);
    expect(state.analysis!.fields.deadline.items[0].status).toBe("na");
    expect(
      state.analysis!.fields.deadline.items[0].flags
    ).not.toContain("conflicting_values");
    expect(state.analysis!.weightedEarned).toBe(3);
    expect(state.analysis!.readinessScore).toBe(Math.round((3 / 27) * 100));
  });

  it("FOCUS_QUESTION_FOR_ITEM downgrades a confirmed item to unclear so the question persists across edits", () => {
    const text = "Launch on May 10. Need a Contact form.";
    const rawItems: RawExtractionItem[] = [
      {
        fieldId: "deadline",
        value: "May 10",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "May 10",
      },
      {
        fieldId: "core_features",
        value: "Contact form",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "Contact form",
      },
    ];

    const initialAnalysis = buildHybridAnalysis(text, rawItems);
    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis: initialAnalysis,
    });

    expect(state.analysis!.weightedEarned).toBe(6);
    const deadlineItem = state.analysis!.fields.deadline.items[0];

    state = briefReducer(state, {
      type: "FOCUS_QUESTION_FOR_ITEM",
      fieldId: "deadline",
      itemId: deadlineItem.id,
    });

    expect(state.activeTab).toBe("questions");
    expect(state.focusedQuestionId).toBe("q_deadline");
    expect(state.analysis!.fields.deadline.status).toBe("unclear");
    expect(state.analysis!.weightedEarned).toBe(4.5);
    const deadlineQ = state.analysis!.questions.find(
      (q) => q.id === "q_deadline"
    );
    expect(deadlineQ).toBeDefined();
    expect(deadlineQ?.selected).toBe(true);

    state = briefReducer(state, {
      type: "EDIT_ITEM_VALUE",
      fieldId: "core_features",
      itemId: state.analysis!.fields.core_features.items[0].id,
      value: "HubSpot contact form",
    });

    const persistedQ = state.analysis!.questions.find(
      (q) => q.id === "q_deadline"
    );
    expect(persistedQ).toBeDefined();
    expect(persistedQ?.selected).toBe(true);
  });

  it("DISMISS_ITEM removes a false hit from active highlights and updates field status cleanly", () => {
    const text = "We may need a Contact form.";
    const rawItems: RawExtractionItem[] = [
      {
        fieldId: "deadline",
        value: "May",
        polarity: "include",
        proposedStatus: "unclear",
        evidenceSpan: "may",
      },
      {
        fieldId: "core_features",
        value: "Contact form",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "Contact form",
      },
    ];

    const initialAnalysis = buildHybridAnalysis(text, rawItems);
    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis: initialAnalysis,
    });

    expect(state.analysis!.fields.deadline.status).toBe("unclear");
    const falseHit = state.analysis!.fields.deadline.items[0];

    state = briefReducer(state, {
      type: "DISMISS_ITEM",
      fieldId: "deadline",
      itemId: falseHit.id,
    });

    expect(state.analysis!.fields.deadline.status).toBe("missing");
    expect(state.analysis!.fields.deadline.items).toHaveLength(0);

    const segments = buildHighlightSegments(text, state.analysis!.fields);
    const deadlineSeg = segments.find((s) =>
      s.items.some((i) => i.id === falseHit.id)
    );
    expect(deadlineSeg).toBeUndefined();
    expect(segments.map((s) => s.text).join("")).toBe(text);
  });

  it("this_message_only filters out missing questions while keeping contradiction, unclear, and custom questions", () => {
    const text =
      "Need a modern site. Launch on May 10. Actually launch on June 20.";
    const rawItems: RawExtractionItem[] = [
      {
        fieldId: "design_references",
        value: "modern",
        polarity: "include",
        proposedStatus: "unclear",
        evidenceSpan: "modern",
      },
      {
        fieldId: "deadline",
        value: "May 10",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "May 10",
      },
      {
        fieldId: "deadline",
        value: "June 20",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "June 20",
      },
    ];

    const initialAnalysis = buildHybridAnalysis(text, rawItems);
    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis: initialAnalysis,
    });

    state = briefReducer(state, {
      type: "ADD_CUSTOM_QUESTION",
      text: "Do you already own the domain?",
    });
    state = briefReducer(state, {
      type: "SET_QUESTION_SCOPE",
      scope: "this_message_only",
    });

    const fullEmail = formatClientQuestionsEmail(
      state.analysis!,
      "plain",
      "full_intake"
    );
    const messageOnlyEmail = formatClientQuestionsEmail(
      state.analysis!,
      "plain",
      "this_message_only"
    );

    expect(fullEmail).toContain("budget");
    expect(messageOnlyEmail).not.toContain("budget");
    expect(messageOnlyEmail).toContain("Deadline or launch date");
    expect(messageOnlyEmail).toContain("brand guidelines");
    expect(messageOnlyEmail).toContain("Do you already own the domain?");
  });

  it("Already settled (MARK_FIELD_NA on a missing field) removes its question and raises Readiness Score", () => {
    const analysis = buildHybridAnalysis("Need a Contact form.", [
      {
        fieldId: "core_features",
        value: "Contact form",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "Contact form",
      },
    ]);
    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis,
    });

    expect(state.analysis!.weightedEarned).toBe(3);
    expect(
      state.analysis!.questions.some((q) => q.fieldId === "revisions")
    ).toBe(true);

    state = briefReducer(state, {
      type: "MARK_FIELD_NA",
      fieldId: "revisions",
    });

    expect(state.analysis!.fields.revisions.status).toBe("na");
    expect(state.analysis!.weightedEarned).toBe(5);
    expect(
      state.analysis!.questions.some((q) => q.fieldId === "revisions")
    ).toBe(false);
  });

  it("CONFIRM_ALL_CLEAN_FALLBACK confirms only clean unflagged detected_needs_review hits and leaves flagged or conflicting items untouched", () => {
    const text = [
      "Need Home page and Contact form.",
      "We don't need a blog yet.",
      "Our competitor's site looks modern.",
      "Launch by 10 May. Marketing says go live on 25 May.",
    ].join(" ");
    const analysis = runRuleOnlyFallback(text);
    const cleanCountBefore = countCleanFallbackHits(analysis);
    expect(cleanCountBefore).toBeGreaterThan(0);

    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis,
    });
    const scoreBefore = state.analysis!.readinessScore;

    state = briefReducer(state, { type: "CONFIRM_ALL_CLEAN_FALLBACK" });

    expect(countCleanFallbackHits(state.analysis)).toBe(0);
    expect(state.analysis!.fields.core_features.status).toBe("confirmed");
    expect(state.analysis!.fields.design_references.status).toBe("unclear");
    expect(state.analysis!.fields.deadline.status).toBe("contradiction");
    // pages_sections still contains the negated blog item alongside confirmed Home
    expect(state.analysis!.fields.pages_sections.status).toBe("unclear");
    expect(
      state.analysis!.fields.pages_sections.items.find(
        (i) => i.evidenceSpan.toLowerCase() === "home"
      )?.status
    ).toBe("confirmed");
    expect(
      state.analysis!.fields.pages_sections.items.find(
        (i) => i.evidenceSpan.toLowerCase() === "blog"
      )?.status
    ).toBe("unclear");
    expect(state.analysis!.readinessScore).toBeGreaterThan(scoreBefore);
  });

  it("EDIT_ITEM_VALUE tracks userEdited and RESTORE_ITEM_VALUE reverts back cleanly", () => {
    const analysis = buildHybridAnalysis("Launch on 2026-12-20.", [
      {
        fieldId: "deadline",
        value: "2026-12-20",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "2026-12-20",
      },
    ]);
    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis,
    });
    const item = state.analysis!.fields.deadline.items[0];
    state = briefReducer(state, {
      type: "EDIT_ITEM_VALUE",
      fieldId: "deadline",
      itemId: item.id,
      value: "2026-12-22",
    });

    const edited = state.analysis!.fields.deadline.items[0];
    expect(edited.value).toBe("2026-12-22");
    expect(edited.userEdited).toBe(true);
    expect(edited.originalValue).toBe("2026-12-20");

    state = briefReducer(state, {
      type: "RESTORE_ITEM_VALUE",
      fieldId: "deadline",
      itemId: item.id,
    });
    const restored = state.analysis!.fields.deadline.items[0];
    expect(restored.value).toBe("2026-12-20");
    expect(restored.userEdited).toBeUndefined();
    expect(restored.originalValue).toBeUndefined();
  });

  it("ADD_ITEM_FROM_UNCOVERED promotes slice, updates readiness, and clears uncovered range; SET_EMAIL_PREFS customizes email output", () => {
    const text =
      "We need a Contact form. Users expect single sign-on via Okta before rollout.";
    const analysis = runRuleOnlyFallback(text);
    let state = briefReducer(initialWorkspaceState, {
      type: "SET_ANALYSIS",
      analysis,
    });

    const uncoveredBefore = state.analysis!.uncoveredSentences ?? [];
    expect(uncoveredBefore.length).toBeGreaterThan(0);
    const target = uncoveredBefore[0];

    state = briefReducer(state, {
      type: "ADD_ITEM_FROM_UNCOVERED",
      fieldId: "technical_constraints",
      text: target.text,
      start: target.start,
      end: target.end,
    });

    expect(state.analysis!.fields.technical_constraints.status).toBe("confirmed");
    expect(
      (state.analysis!.uncoveredSentences ?? []).some(
        (u) => u.start === target.start && u.end === target.end
      )
    ).toBe(false);

    state = briefReducer(state, {
      type: "SET_EMAIL_PREFS",
      tone: "concise",
    });
    const email = formatClientQuestionsEmail(
      state.analysis!,
      "plain",
      state.questionScope,
      {
        tone: state.emailTone,
        opening: state.emailOpening,
        closing: state.emailClosing,
      }
    );
    expect(email).toContain("Before finalizing scope and timeline");
  });
});
