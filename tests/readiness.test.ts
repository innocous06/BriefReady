import { describe, expect, it } from "vitest";
import { FIELD_IDS, type FieldAudit, type FieldId, type ItemStatus } from "@/lib/types/brief";
import {
  buildPrioritizedQuestions,
  calculateReadiness,
} from "@/lib/engine/readiness";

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
  });
});
