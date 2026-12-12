import { describe, expect, it } from "vitest";
import { FIELD_IDS, type FieldAudit, type FieldId, type ItemStatus } from "@/lib/types/brief";
import { buildHybridAnalysis } from "@/lib/engine/pipeline";
import {
  balanceQuestionPriorities,
  buildPrioritizedQuestions,
  calculateReadiness,
} from "@/lib/engine/readiness";
import {
  isUsableQuestion,
  POLYSEMOUS_INTERPRETATIONS,
} from "@/lib/engine/questions";

function makeFields(
  overrides: Partial<Record<FieldId, ItemStatus>>
): Record<FieldId, FieldAudit> {
  return FIELD_IDS.reduce((acc, fieldId) => {
    acc[fieldId] = {
      fieldId,
      status: overrides[fieldId] ?? "missing",
      items: [],
    };
    return acc;
  }, {} as Record<FieldId, FieldAudit>);
}

describe("readiness and question prioritization", () => {
  it("reproduces Figure 1 exact score (10 of 27 -> 37%)", () => {
    const fields = makeFields({
      pages_sections: "confirmed",
      deadline: "confirmed",
      design_references: "unclear",
      core_features: "unclear",
      budget: "unclear",
    });

    const result = calculateReadiness(fields);
    expect(result.weightedEarned).toBe(10);
    expect(result.weightedTotal).toBe(27);
    expect(result.readinessScore).toBe(37);
  });

  it("scores contradiction as 0 and na as full weight", () => {
    const fields = makeFields({
      deadline: "contradiction",
      responsibilities: "na",
      post_launch_support: "na",
    });

    const result = calculateReadiness(fields);
    expect(result.weightedEarned).toBe(2);
    expect(result.weightedTotal).toBe(27);
    expect(result.readinessScore).toBe(7);
  });

  it("sorts questions High Missing/Contradiction -> High Unclear -> Med -> Low and selects top 7", () => {
    const fields = makeFields({
      project_goal_audience: "unclear",
      pages_sections: "missing",
      core_features: "confirmed",
      deadline: "contradiction",
      budget: "missing",
      design_references: "unclear",
      technical_constraints: "missing",
      content_provider: "missing",
      definition_of_done: "missing",
      revisions: "unclear",
      responsibilities: "missing",
      post_launch_support: "unclear",
    });

    const questions = buildPrioritizedQuestions(fields);
    expect(questions).toHaveLength(11);

    expect(questions[0].fieldId).toBe("pages_sections");
    expect(questions[1].fieldId).toBe("deadline");
    expect(questions[2].fieldId).toBe("budget");
    expect(questions[3].fieldId).toBe("project_goal_audience");
    expect(questions[4].fieldId).toBe("technical_constraints");

    expect(questions.filter((q) => q.selected)).toHaveLength(7);
    expect(questions.slice(0, 7).every((q) => q.selected)).toBe(true);
    expect(questions.slice(7).every((q) => !q.selected)).toBe(true);
    expect(questions.filter((q) => q.priority === "high")).toHaveLength(3);
  });

  it("adds advisory copy-vs-visuals question without invalidating confirmed content_provider", () => {
    const textOnly = buildHybridAnalysis("Client provides all case study text.", [
      {
        fieldId: "content_provider",
        value: "Client provides case study text",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "Client provides all case study text",
      },
    ]);
    expect(textOnly.fields.content_provider.status).toBe("confirmed");
    const advisoryQ = textOnly.questions.find(
      (q) => q.fieldId === "content_provider"
    );
    expect(advisoryQ).toBeDefined();
    expect(advisoryQ?.text.toLowerCase()).toContain("visual assets");

    const both = buildHybridAnalysis(
      "We will provide all text and photos for the site.",
      [
        {
          fieldId: "content_provider",
          value: "Client provides text and photos",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "we will provide all text and photos",
        },
      ]
    );
    expect(both.fields.content_provider.status).toBe("confirmed");
    expect(
      both.questions.some((q) => q.fieldId === "content_provider")
    ).toBe(false);
  });

  it("fixes R09 competitor third-party wording, expands polysemous terms, filters unusable questions, and caps high priority at 3", () => {
    const r09Text =
      "Our competitor's site has a $500 booking widget and looks very modern. Our own budget is $3,500.";
    const r09Analysis = buildHybridAnalysis(r09Text, [
      {
        fieldId: "core_features",
        value: "$500 booking widget",
        polarity: "include",
        proposedStatus: "unclear",
        evidenceSpan: "$500 booking widget",
        suggestedQuestion: "Is the $500 budget intended for a booking widget?",
      },
      {
        fieldId: "design_references",
        value: "modern",
        polarity: "include",
        proposedStatus: "unclear",
        evidenceSpan: "modern",
        suggestedQuestion: "TBD",
      },
      {
        fieldId: "budget",
        value: "$3,500",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "$3,500",
      },
    ]);

    const featureQ = r09Analysis.questions.find(
      (q) => q.fieldId === "core_features"
    );
    expect(featureQ).toBeDefined();
    expect(featureQ?.text).not.toContain("budget intended");
    expect(featureQ?.text.toLowerCase()).toContain("scope and budget");

    const designQ = r09Analysis.questions.find(
      (q) => q.fieldId === "design_references"
    );
    expect(designQ?.text).toContain("bold dark editorial styling");

    expect(isUsableQuestion("TBD")).toBe(false);
    expect(isUsableQuestion("Please clarify.")).toBe(false);
    expect(isUsableQuestion("ok")).toBe(false);
    expect(isUsableQuestion(POLYSEMOUS_INTERPRETATIONS.fast)).toBe(true);

    const balanced = balanceQuestionPriorities(
      [
        { id: "1", fieldId: "budget", priority: "high", status: "missing", text: "Budget?", selected: true },
        { id: "2", fieldId: "deadline", priority: "high", status: "missing", text: "Deadline?", selected: true },
        { id: "3", fieldId: "pages_sections", priority: "high", status: "missing", text: "Pages?", selected: true },
        { id: "4", fieldId: "core_features", priority: "high", status: "missing", text: "Features?", selected: true },
      ],
      3
    );
    expect(balanced.filter((q) => q.priority === "high")).toHaveLength(3);
    expect(balanced[3].priority).toBe("medium");
  });
});
