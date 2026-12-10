import nlp from "compromise";
import {
  FIELD_IDS,
  type BriefAnalysis,
  type FieldAudit,
  type FieldId,
  type OffsetReplacement,
  type VerifiedItem,
} from "@/lib/types/brief";
import { FIELD_META_BY_ID } from "@/lib/rules/schema";
import {
  FALLBACK_KEYWORD_ROUTER,
  findNegationMatches,
  findPromptInjectionMatches,
  findThirdPartyMatches,
  findVagueMatchesInSpan,
} from "@/lib/rules/lexicons";
import {
  mapMaskedSpanToOriginal,
  maskPII,
  unmaskText,
} from "@/lib/engine/masker";
import { scanMaskedText } from "@/lib/engine/scanner";
import {
  sliceContextClause,
  verifyQuoteInMaskedText,
  type TextRange,
} from "@/lib/engine/verifier";
import {
  buildPrioritizedQuestions,
  calculateReadiness,
} from "@/lib/engine/readiness";

interface CandidateHit {
  fieldId: FieldId;
  value: string;
  evidenceSpan: string;
}

function addFallbackItem(
  grouped: Record<FieldId, VerifiedItem[]>,
  claimedRanges: TextRange[],
  maskedText: string,
  replacements: readonly OffsetReplacement[],
  candidate: CandidateHit,
  counter: number
): void {
  const match = verifyQuoteInMaskedText(
    maskedText,
    candidate.evidenceSpan,
    claimedRanges
  );
  if (!match) return;

  const duplicateInField = grouped[candidate.fieldId].some(
    (existing) =>
      existing.maskedStart < match.end && match.start < existing.maskedEnd
  );
  if (duplicateInField) return;

  claimedRanges.push({ start: match.start, end: match.end });
  const { origStart, origEnd } = mapMaskedSpanToOriginal(
    match.start,
    match.end,
    replacements
  );
  const contextClause = sliceContextClause(maskedText, match.start, match.end);
  if (findPromptInjectionMatches(contextClause).length > 0) {
    return;
  }

  const flags: string[] = ["fallback_mode"];
  for (const hit of findVagueMatchesInSpan(
    candidate.fieldId,
    match.matchedText
  )) {
    flags.push(`vague_term:${hit}`);
  }
  const negationHits = findNegationMatches(contextClause);
  for (const hit of negationHits) {
    flags.push(`check_negation:${hit}`);
  }
  for (const hit of findThirdPartyMatches(contextClause)) {
    flags.push(`third_party_reference:${hit}`);
  }

  const hasNegation = negationHits.length > 0;

  grouped[candidate.fieldId].push({
    id: `fb_${candidate.fieldId}_${counter}`,
    fieldId: candidate.fieldId,
    value: unmaskText(candidate.value, replacements),
    polarity: hasNegation ? "exclude" : "include",
    status: "detected_needs_review",
    evidenceSpan: unmaskText(match.matchedText, replacements),
    maskedStart: match.start,
    maskedEnd: match.end,
    origStart,
    origEnd,
    contextClause: unmaskText(contextClause, replacements),
    flags,
    question: FIELD_META_BY_ID[candidate.fieldId].defaultQuestion,
    isOutOfScope: hasNegation,
  });
}

export function runRuleOnlyFallback(originalText: string): BriefAnalysis {
  const { maskedText, replacements } = maskPII(originalText);
  const scanHints = scanMaskedText(maskedText);

  const grouped: Record<FieldId, VerifiedItem[]> = FIELD_IDS.reduce(
    (acc, fieldId) => {
      acc[fieldId] = [];
      return acc;
    },
    {} as Record<FieldId, VerifiedItem[]>
  );

  const claimedRanges: TextRange[] = [];
  let counter = 0;

  for (const hint of scanHints) {
    if (hint.type === "date") {
      counter += 1;
      addFallbackItem(
        grouped,
        claimedRanges,
        maskedText,
        replacements,
        {
          fieldId: "deadline",
          value: hint.normalized ? `${hint.text} (${hint.normalized})` : hint.text,
          evidenceSpan: hint.text,
        },
        counter
      );
    } else if (hint.type === "money") {
      counter += 1;
      addFallbackItem(
        grouped,
        claimedRanges,
        maskedText,
        replacements,
        {
          fieldId: "budget",
          value: hint.text,
          evidenceSpan: hint.text,
        },
        counter
      );
    } else if (hint.type === "number" && hint.fieldId) {
      counter += 1;
      addFallbackItem(
        grouped,
        claimedRanges,
        maskedText,
        replacements,
        {
          fieldId: hint.fieldId,
          value: hint.text,
          evidenceSpan: hint.text,
        },
        counter
      );
    }
  }

  const doc = nlp(maskedText);
  const moneyPhrases = doc.money().out("array") as string[];
  for (const money of moneyPhrases) {
    const trimmed = money.trim();
    if (!trimmed) continue;
    counter += 1;
    addFallbackItem(
      grouped,
      claimedRanges,
      maskedText,
      replacements,
      {
        fieldId: "budget",
        value: trimmed,
        evidenceSpan: trimmed,
      },
      counter
    );
  }

  for (const [rawFieldId, keywords] of Object.entries(
    FALLBACK_KEYWORD_ROUTER
  )) {
    const fieldId = rawFieldId as FieldId;
    if (!keywords) continue;
    for (const kw of keywords) {
      const escaped = kw
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\s+/g, "\\s+");
      const regex = new RegExp(
        `(?:^|[^a-z0-9_])(${escaped})(?=$|[^a-z0-9_])`,
        "gi"
      );
      let match: RegExpExecArray | null;
      while ((match = regex.exec(maskedText)) !== null) {
        const matchedWord = match[1];
        if (!matchedWord) continue;
        counter += 1;
        addFallbackItem(
          grouped,
          claimedRanges,
          maskedText,
          replacements,
          {
            fieldId,
            value: matchedWord,
            evidenceSpan: matchedWord,
          },
          counter
        );
      }
    }
  }

  for (const hint of scanHints) {
    if (hint.type === "vague_term" && hint.fieldId) {
      counter += 1;
      addFallbackItem(
        grouped,
        claimedRanges,
        maskedText,
        replacements,
        {
          fieldId: hint.fieldId,
          value: hint.text,
          evidenceSpan: hint.text,
        },
        counter
      );
    }
  }

  const fields = {} as Record<FieldId, FieldAudit>;
  for (const fieldId of FIELD_IDS) {
    const items = grouped[fieldId];
    fields[fieldId] = {
      fieldId,
      status: items.length > 0 ? "detected_needs_review" : "missing",
      items,
    };
  }

  const { readinessScore, weightedEarned, weightedTotal } =
    calculateReadiness(fields);
  const questions = buildPrioritizedQuestions(fields);

  return {
    mode: "fallback",
    originalText,
    maskedText,
    replacements,
    scanHints,
    fields,
    questions,
    readinessScore,
    weightedEarned,
    weightedTotal,
  };
}
