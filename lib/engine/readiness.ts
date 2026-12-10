import type {
  ClientQuestion,
  FieldAudit,
  FieldId,
} from "@/lib/types/brief";
import {
  BRIEF_SCHEMA,
  FIELD_META_BY_ID,
  TOTAL_SCHEMA_WEIGHT,
  type FieldPriority,
} from "@/lib/rules/schema";

export function calculateReadiness(
  fields: Record<FieldId, FieldAudit>
): {
  readinessScore: number;
  weightedEarned: number;
  weightedTotal: number;
} {
  let weightedEarned = 0;
  for (const meta of BRIEF_SCHEMA) {
    const status = fields[meta.id]?.status ?? "missing";
    if (status === "confirmed" || status === "na") {
      weightedEarned += meta.weight;
    } else if (status === "unclear") {
      weightedEarned += meta.weight * 0.5;
    }
  }

  const readinessScore = Math.round(
    (weightedEarned / TOTAL_SCHEMA_WEIGHT) * 100
  );

  return {
    readinessScore,
    weightedEarned,
    weightedTotal: TOTAL_SCHEMA_WEIGHT,
  };
}

const PRIORITY_RANK: Record<FieldPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function statusSortRank(
  status: "missing" | "contradiction" | "unclear" | "detected_needs_review"
): number {
  if (status === "missing" || status === "contradiction") return 0;
  return 1;
}

export function buildPrioritizedQuestions(
  fields: Record<FieldId, FieldAudit>
): ClientQuestion[] {
  const candidates: Array<{
    fieldId: FieldId;
    priority: FieldPriority;
    status: "missing" | "contradiction" | "unclear" | "detected_needs_review";
    text: string;
    schemaOrder: number;
  }> = [];

  BRIEF_SCHEMA.forEach((meta, schemaOrder) => {
    const audit = fields[meta.id];
    if (!audit) return;
    if (audit.status === "confirmed" || audit.status === "na") return;

    const status = audit.status;
    let text = FIELD_META_BY_ID[meta.id].defaultQuestion;

    if (status === "contradiction") {
      const conflictingValues = audit.items
        .filter((item) => item.status === "contradiction")
        .map((item) => `"${item.value}"`)
        .join(" vs ");
      text = conflictingValues
        ? `We noticed conflicting details for ${meta.label} (${conflictingValues}). Which one should we follow?`
        : meta.defaultQuestion;
    } else if (status === "unclear" || status === "detected_needs_review") {
      const firstQuestioned = audit.items.find(
        (item) =>
          (item.status === "unclear" ||
            item.status === "detected_needs_review") &&
          item.question
      );
      if (firstQuestioned?.question) {
        text = firstQuestioned.question;
      }
    }

    candidates.push({
      fieldId: meta.id,
      priority: meta.priority,
      status,
      text,
      schemaOrder,
    });
  });

  candidates.sort((a, b) => {
    const prioDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (prioDiff !== 0) return prioDiff;
    const statusDiff = statusSortRank(a.status) - statusSortRank(b.status);
    if (statusDiff !== 0) return statusDiff;
    return a.schemaOrder - b.schemaOrder;
  });

  return candidates.map((c, idx) => ({
    id: `q_${c.fieldId}`,
    fieldId: c.fieldId,
    priority: c.priority,
    status: c.status,
    text: c.text,
    selected: idx < 7,
  }));
}
