import type { FieldAudit, FieldId } from "@/lib/types/brief";
import { BRIEF_SCHEMA, TOTAL_SCHEMA_WEIGHT } from "@/lib/rules/schema";
export {
  balanceQuestionPriorities,
  buildPrioritizedQuestions,
} from "@/lib/engine/questions";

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
