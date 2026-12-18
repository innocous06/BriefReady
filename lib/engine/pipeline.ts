import type {
  BriefAnalysis,
  FieldId,
  OffsetReplacement,
  RawExtractionItem,
  ScanHint,
} from "@/lib/types/brief";
import { mapMaskedSpanToOriginal, maskPII } from "@/lib/engine/masker";
import {
  ANCHORED_REVISIONS_REGEX,
  scanMaskedText,
} from "@/lib/engine/scanner";
import {
  evaluateSafetyGuards,
  findDirectionalNegationMatches,
} from "@/lib/engine/guards";
import {
  findHedgingConditionalMatches,
  findPromptInjectionMatches,
  findThirdPartyMatches,
  findVagueMatchesInSpan,
} from "@/lib/rules/lexicons";
import {
  sliceContextClauseWithOffsets,
  verifyQuoteInMaskedText,
} from "@/lib/engine/verifier";
import {
  buildPrioritizedQuestions,
  calculateReadiness,
} from "@/lib/engine/readiness";
import {
  collectVerifiedOriginalRanges,
  findUncoveredSentences,
} from "@/lib/engine/uncovered";
import type { ParsedThread } from "@/lib/engine/threadParser";
import {
  getThreadHeaderRangesInDistilled,
  spanOverlapsAnyRange,
  type DistilledThread,
} from "@/lib/engine/threadDistiller";

export interface PreparedAIRequest {
  originalText: string;
  maskedText: string;
  replacements: OffsetReplacement[];
  scanHints: ScanHint[];
}

const NEGATED_SCOPE_KEYWORD_REGEX =
  /\b(user\s+accounts?|blogs?|checkouts?|payments?|logins?|auth(?:entication)?|bookings?|e-?commerce|ecommerce|search|dashboards?|admin\s+panel|forums?|shop|cart|newsletter|cms)\b/i;

const EXCLUDED_LABEL_MAP: Readonly<Record<string, string>> = {
  blogs: "blog",
  checkouts: "checkout",
  payments: "payments",
  logins: "login",
  bookings: "booking",
  dashboards: "dashboard",
  forums: "forum",
};

function normalizeExcludedKeywordLabel(matched: string): string {
  const lower = matched.trim().toLowerCase();
  if (lower.startsWith("user account")) return "user accounts";
  return EXCLUDED_LABEL_MAP[lower] ?? lower;
}

interface CoveredSpan {
  start: number;
  end: number;
  fieldId: FieldId;
}

function collectCoveredSpans(
  maskedText: string,
  rawItems: readonly RawExtractionItem[]
): CoveredSpan[] {
  const coveredSpans: CoveredSpan[] = [];
  const claimed: Array<{ start: number; end: number }> = [];
  for (const item of rawItems) {
    const match = verifyQuoteInMaskedText(
      maskedText,
      item.evidenceSpan,
      claimed
    );
    if (match) {
      claimed.push({ start: match.start, end: match.end });
      coveredSpans.push({
        start: match.start,
        end: match.end,
        fieldId: item.fieldId,
      });
    }
  }
  return coveredSpans;
}

/**
 * Deterministic safety net for Hybrid mode: synthesizes excluded capability clauses
 * when Gemini (especially under minimal thinking) omits an explicit negation clause
 * like "We don't need a blog yet" on maskedText.
 */
function synthesizeOmittedNegatedScopeItems(
  maskedText: string,
  rawItems: readonly RawExtractionItem[],
  precomputedSpans?: CoveredSpan[]
): RawExtractionItem[] {
  const synthesized: RawExtractionItem[] = [];
  const coveredSpans = precomputedSpans
    ? [...precomputedSpans]
    : collectCoveredSpans(maskedText, rawItems);

  const clauseRegex = /[^.!?\n]+(?:[.!?]+)?/g;
  let clauseMatch: RegExpExecArray | null;

  while ((clauseMatch = clauseRegex.exec(maskedText)) !== null) {
    const rawClause = clauseMatch[0];
    const trimmed = rawClause.trim();
    if (!trimmed) continue;

    const leadingTrim = rawClause.indexOf(trimmed);
    const clauseStart = clauseMatch.index + Math.max(0, leadingTrim);
    const clauseEnd = clauseStart + trimmed.length;

    if (findPromptInjectionMatches(trimmed).length > 0) continue;
    if (findThirdPartyMatches(trimmed).length > 0) continue;

    const kwMatch = NEGATED_SCOPE_KEYWORD_REGEX.exec(trimmed);
    if (!kwMatch || !kwMatch[1]) continue;

    const { clause, relStart, relEnd } = sliceContextClauseWithOffsets(
      maskedText,
      clauseStart + kwMatch.index,
      clauseStart + kwMatch.index + kwMatch[1].length
    );
    const dirNegations = findDirectionalNegationMatches(
      clause,
      relStart,
      relEnd
    );
    if (dirNegations.length === 0) continue;

    const alreadyCovered = coveredSpans.some(
      (s) =>
        s.fieldId === "core_features" &&
        s.start < clauseEnd &&
        clauseStart < s.end
    );
    if (alreadyCovered) continue;

    // Also skip if rawItems already captured that exact negated phrase under core_features
    const label = normalizeExcludedKeywordLabel(kwMatch[1]);
    const alreadyExtracted = rawItems.some(
      (r) =>
        r.fieldId === "core_features" &&
        (r.polarity === "exclude" || r.proposedStatus === "unclear") &&
        (r.value.toLowerCase().includes(label) ||
          r.evidenceSpan.toLowerCase().includes(label))
    );
    if (alreadyExtracted) continue;

    synthesized.push({
      fieldId: "core_features",
      value: `Exclude ${label} (client deferred)`,
      polarity: "exclude",
      proposedStatus: "unclear",
      evidenceSpan: trimmed,
    });
    coveredSpans.push({
      start: clauseStart,
      end: clauseEnd,
      fieldId: "core_features",
    });
  }

  return synthesized;
}

/**
 * Reconciles strictly anchored quantitative hints (currently explicit revision counts
 * such as "2 rounds of revisions") when Pass-1 Hybrid omits them under minimal thinking.
 * Final turn attribution, non-client blocking, and safety checks still run in evaluateSafetyGuards().
 */
function synthesizeOmittedAnchoredScalarHints(
  maskedText: string,
  scanHints: readonly ScanHint[],
  rawItems: readonly RawExtractionItem[],
  precomputedSpans?: CoveredSpan[]
): RawExtractionItem[] {
  const synthesized: RawExtractionItem[] = [];
  const coveredSpans = precomputedSpans ?? collectCoveredSpans(maskedText, rawItems);

  for (const hint of scanHints) {
    if (hint.type !== "number" || hint.fieldId !== "revisions") continue;
    const trimmedHint = hint.text.trim();
    if (!ANCHORED_REVISIONS_REGEX.test(trimmedHint)) continue;
    const countMatch = /^\d+/.exec(trimmedHint);
    if (!countMatch || Number(countMatch[0]) <= 0) continue;

    const { clause, clauseStart, clauseEnd, relStart, relEnd } =
      sliceContextClauseWithOffsets(maskedText, hint.start, hint.end);
    if (!clause.trim() || clause.trim().endsWith("?")) continue;

    const alreadyCovered = coveredSpans.some(
      (s) =>
        s.fieldId === "revisions" &&
        s.start < clauseEnd &&
        clauseStart < s.end
    );
    if (alreadyCovered) continue;

    if (
      findPromptInjectionMatches(clause).length > 0 ||
      findThirdPartyMatches(clause).length > 0 ||
      findDirectionalNegationMatches(clause, relStart, relEnd).length > 0 ||
      findHedgingConditionalMatches(clause).length > 0 ||
      findVagueMatchesInSpan("revisions", hint.text).length > 0
    ) {
      continue;
    }

    synthesized.push({
      fieldId: "revisions",
      value: trimmedHint,
      polarity: "include",
      proposedStatus: "confirmed",
      evidenceSpan: hint.text,
    });
    coveredSpans.push({
      start: hint.start,
      end: hint.end,
      fieldId: "revisions",
    });
  }

  return synthesized;
}

export function filterHeaderScanHints(
  rawHints: readonly ScanHint[],
  replacements: readonly OffsetReplacement[],
  excludedHeaderRanges?: readonly { start: number; end: number }[]
): ScanHint[] {
  if (!excludedHeaderRanges || excludedHeaderRanges.length === 0) {
    return [...rawHints];
  }
  return rawHints.filter((h) => {
    const mapped = mapMaskedSpanToOriginal(h.start, h.end, replacements);
    return !spanOverlapsAnyRange(
      mapped.origStart,
      mapped.origEnd,
      excludedHeaderRanges
    );
  });
}

export function buildThreadSummary(
  parsed?: ParsedThread,
  distilled?: DistilledThread | null,
  originalLength = 0,
  maskedLength = 0
): BriefAnalysis["thread"] {
  if (!parsed?.isThread) return undefined;
  return {
    isThread: true,
    speakers: parsed.speakers,
    turns: distilled?.turns ?? parsed.turns,
    distilled: distilled?.distilled ?? false,
    originalCharCount: distilled?.originalCharCount ?? originalLength,
    distilledCharCount: distilled?.distilledCharCount ?? maskedLength,
    omittedChatterCount: distilled?.omittedChatterCount ?? 0,
    omittedOverflowCount: distilled?.omittedOverflowCount ?? 0,
  };
}

export function prepareRequestForAI(
  originalText: string,
  excludedHeaderRanges?: readonly { start: number; end: number }[]
): PreparedAIRequest {
  const { maskedText, replacements } = maskPII(originalText);
  const scanHints = filterHeaderScanHints(
    scanMaskedText(maskedText),
    replacements,
    excludedHeaderRanges
  );
  return {
    originalText,
    maskedText,
    replacements,
    scanHints,
  };
}

export function buildHybridAnalysis(
  originalText: string,
  rawItems: readonly RawExtractionItem[],
  prepared?: PreparedAIRequest,
  threadInfo?: {
    parsed: ParsedThread;
    distilled: DistilledThread | null;
  }
): BriefAnalysis {
  const textToPrepare = threadInfo?.distilled
    ? threadInfo.distilled.distilledText
    : originalText;
  const headerRanges = threadInfo?.parsed.isThread
    ? getThreadHeaderRangesInDistilled(
        threadInfo.parsed,
        threadInfo.distilled
      )
    : undefined;
  const prep = prepared ?? prepareRequestForAI(textToPrepare, headerRanges);

  const coveredSpans = collectCoveredSpans(prep.maskedText, rawItems);
  const omittedNegations = synthesizeOmittedNegatedScopeItems(
    prep.maskedText,
    rawItems,
    coveredSpans
  );
  const omittedScalars = synthesizeOmittedAnchoredScalarHints(
    prep.maskedText,
    prep.scanHints,
    rawItems,
    coveredSpans
  );
  const augmentedItems =
    omittedNegations.length > 0 || omittedScalars.length > 0
      ? [...rawItems, ...omittedNegations, ...omittedScalars]
      : rawItems;

  const isThread = Boolean(threadInfo?.parsed.isThread);
  const fields = evaluateSafetyGuards(
    originalText,
    prep.maskedText,
    prep.replacements,
    augmentedItems,
    {
      scanHints: prep.scanHints,
      distilledSegments: threadInfo?.distilled?.segments,
      thread: isThread
        ? {
            isThread: true,
            turns:
              threadInfo?.distilled?.turns ?? threadInfo?.parsed.turns ?? [],
          }
        : undefined,
    }
  );
  const { readinessScore, weightedEarned, weightedTotal } =
    calculateReadiness(fields);
  const questions = buildPrioritizedQuestions(fields);
  const uncoveredSentences = findUncoveredSentences(
    originalText,
    collectVerifiedOriginalRanges(fields)
  );

  return {
    mode: "hybrid",
    originalText,
    maskedText: prep.maskedText,
    replacements: prep.replacements,
    scanHints: prep.scanHints,
    fields,
    questions,
    readinessScore,
    weightedEarned,
    weightedTotal,
    uncoveredSentences,
    thread: buildThreadSummary(
      threadInfo?.parsed,
      threadInfo?.distilled,
      originalText.length,
      prep.maskedText.length
    ),
  };
}
