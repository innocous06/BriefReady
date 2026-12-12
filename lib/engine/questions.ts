import type {
  ClientQuestion,
  FieldAudit,
  FieldId,
  VerifiedItem,
} from "@/lib/types/brief";
import {
  BRIEF_SCHEMA,
  FIELD_META_BY_ID,
  type FieldMetadata,
  type FieldPriority,
} from "@/lib/rules/schema";

const UNUSABLE_QUESTION_VALUES = new Set([
  "clarify",
  "clarify.",
  "more details",
  "n/a",
  "na",
  "needs clarification",
  "needs review",
  "none",
  "please clarify",
  "please clarify.",
  "tbc",
  "tbd",
  "tbd.",
  "to be confirmed",
  "unknown",
]);

export const POLYSEMOUS_INTERPRETATIONS: Readonly<Record<string, string>> = {
  fast: 'By "fast", do you mean fast page load speed (sub-2s performance) or an urgent launch deadline?',
  clean:
    'By "clean", do you prefer minimalist whitespace, simple navigation, or flat unornamented UI? Please share brand guidelines or 2 to 3 example websites.',
  modern:
    'By "modern", do you mean bold dark editorial styling, interactive motion, or contemporary SaaS aesthetics? Please share brand guidelines or 2 to 3 example websites.',
  lightweight:
    'By "lightweight", do you mean minimal page weight/few scripts or a stripped-down MVP feature set?',
  scalable:
    'By "scalable", do you mean handling high traffic spikes or a modular CMS so your team can add many pages later?',
  professional:
    'By "professional", do you aim for conservative corporate B2B polish or editorial brand storytelling? Please share brand guidelines or 2 to 3 benchmark websites.',
};

const VISUALS_CUE_REGEX =
  /\b(?:logo|logos|photos|photo|images|image|screenshots|screenshot|brand)\b/i;
const COPY_CUE_REGEX = /\b(?:copy|copywriting|text|writing|content)\b/i;

export function isUsableQuestion(question: string | undefined | null): boolean {
  if (typeof question !== "string") return false;
  const trimmed = question.trim();
  if (trimmed.length < 12) return false;
  if (UNUSABLE_QUESTION_VALUES.has(trimmed.toLowerCase())) {
    return false;
  }
  return true;
}

function buildThirdPartyQuestion(
  fieldId: FieldId,
  value: string,
  flags: readonly string[]
): string {
  if (fieldId === "budget") {
    return `You referenced a prior or external quote (${value}). What actual budget range are you allocating for this build?`;
  }
  const polyFlag = flags.find(
    (f) =>
      f.startsWith("vague_term:") &&
      Boolean(POLYSEMOUS_INTERPRETATIONS[f.slice("vague_term:".length).toLowerCase()])
  );
  if (polyFlag) {
    const term = polyFlag.slice("vague_term:".length).toLowerCase();
    return `You referenced a competitor/third-party example (${value}). Should that referenced direction be included in your stated scope and budget? ${POLYSEMOUS_INTERPRETATIONS[term]}`;
  }
  return `You referenced an external or competitor example (${value}). Should that referenced feature or style be included within your stated scope and budget, or is it only inspiration?`;
}

export function buildDeterministicItemQuestion(
  item: Pick<VerifiedItem, "fieldId" | "value" | "flags">,
  candidateAiQuestion?: string,
  meta: FieldMetadata = FIELD_META_BY_ID[item.fieldId]
): string {
  if (item.flags.some((f) => f.startsWith("third_party_reference:"))) {
    return buildThirdPartyQuestion(item.fieldId, item.value, item.flags);
  }

  for (const flag of item.flags) {
    if (flag.startsWith("vague_term:")) {
      const term = flag.slice("vague_term:".length).toLowerCase();
      const polyQuestion = POLYSEMOUS_INTERPRETATIONS[term];
      if (polyQuestion) {
        return polyQuestion;
      }
    }
  }

  if (isUsableQuestion(candidateAiQuestion)) {
    return candidateAiQuestion!.trim();
  }

  return meta.defaultQuestion;
}

export function getAdvisoryContentQuestion(audit: FieldAudit): string | null {
  if (audit.fieldId !== "content_provider" || audit.status === "na") {
    return null;
  }
  const activeItems = audit.items.filter(
    (item) => item.status !== "na" && item.polarity !== "exclude"
  );
  if (activeItems.length === 0) {
    return null;
  }

  const combined = activeItems
    .map((item) => `${item.value} ${item.evidenceSpan} ${item.contextClause}`)
    .join(" ");
  const coversCopy = COPY_CUE_REGEX.test(combined);
  const coversVisuals = VISUALS_CUE_REGEX.test(combined);

  if (coversCopy && !coversVisuals) {
    return "You mentioned written copy/text, but who will provide visual assets (logos, photos, images, or screenshots), and when will they be ready?";
  }
  if (coversVisuals && !coversCopy) {
    return "You mentioned visual assets, but who will write and supply the final website copy/text, and when will it be ready?";
  }
  return null;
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

/**
 * Caps "high" priority labels across prioritized questions so critical asks stand out
 * without breaking the sorted rank order.
 */
export function balanceQuestionPriorities(
  questions: readonly ClientQuestion[],
  maxHigh = 3
): ClientQuestion[] {
  let highRemaining = Math.max(0, maxHigh);
  return questions.map((q) => {
    if (q.priority !== "high") return q;
    if (highRemaining > 0) {
      highRemaining -= 1;
      return q;
    }
    return {
      ...q,
      priority: "medium",
    };
  });
}

export function buildPrioritizedQuestions(
  fields: Record<FieldId, FieldAudit>
): ClientQuestion[] {
  const candidates: Array<{
    id: string;
    fieldId: FieldId;
    priority: FieldPriority;
    status: "missing" | "contradiction" | "unclear" | "detected_needs_review";
    text: string;
    schemaOrder: number;
  }> = [];

  BRIEF_SCHEMA.forEach((meta, schemaOrder) => {
    const audit = fields[meta.id];
    if (!audit) return;

    if (audit.status === "na") return;

    if (audit.status === "confirmed") {
      if (meta.id === "content_provider") {
        const advisory = getAdvisoryContentQuestion(audit);
        if (advisory) {
          candidates.push({
            id: "q_advisory_content_provider",
            fieldId: meta.id,
            priority: "medium",
            status: "unclear",
            text: advisory,
            schemaOrder,
          });
        }
      }
      return;
    }

    const status = audit.status;
    let text = FIELD_META_BY_ID[meta.id].defaultQuestion;

    if (status === "contradiction") {
      const explicitConflictItem = audit.items.find(
        (item) =>
          item.status === "contradiction" &&
          item.flags.includes("causal_schedule_conflict") &&
          isUsableQuestion(item.question)
      );
      if (explicitConflictItem?.question) {
        text = explicitConflictItem.question;
      } else {
        const conflictingValues = audit.items
          .filter((item) => item.status === "contradiction")
          .map((item) => `"${item.value}"`)
          .join(" vs ");
        text = conflictingValues
          ? `We noticed conflicting details for ${meta.label} (${conflictingValues}). Which one should we follow?`
          : meta.defaultQuestion;
      }
    } else if (status === "unclear" || status === "detected_needs_review") {
      const targetItem = audit.items.find(
        (item) =>
          item.status === "unclear" || item.status === "detected_needs_review"
      );
      if (targetItem) {
        text = buildDeterministicItemQuestion(
          targetItem,
          targetItem.question,
          meta
        );
      }
      if (meta.id === "content_provider") {
        const advisory = getAdvisoryContentQuestion(audit);
        if (advisory) {
          text = advisory;
        }
      }
    }

    candidates.push({
      id: `q_${meta.id}`,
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

  const sorted = candidates.map((c, idx) => ({
    id: c.id,
    fieldId: c.fieldId,
    priority: c.priority,
    status: c.status,
    text: c.text,
    selected: idx < 7,
  }));

  return balanceQuestionPriorities(sorted, 3);
}
