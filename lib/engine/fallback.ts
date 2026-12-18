import nlp from "compromise";
import type {
  BriefAnalysis,
  FieldAudit,
  FieldId,
  SourceRole,
} from "@/lib/types/brief";
import {
  FALLBACK_KEYWORD_ROUTER,
  findPromptInjectionMatches,
  findQuarantinedInjectionRanges,
  overlapsQuarantinedRange,
} from "@/lib/rules/lexicons";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";
import { mapMaskedSpanToOriginal, maskPII } from "@/lib/engine/masker";
import {
  ANCHORED_REVISIONS_REGEX,
  scanMaskedText,
} from "@/lib/engine/scanner";
import { parseMessageThread } from "@/lib/engine/threadParser";
import {
  distillThreadForAnalysis,
  getThreadHeaderRangesInDistilled,
  MAX_DISTILLED_CHARS,
  spanOverlapsAnyRange,
} from "@/lib/engine/threadDistiller";
import {
  sliceContextClause,
  sliceContextClauseWithOffsets,
} from "@/lib/engine/verifier";
import {
  evaluateSafetyGuards,
  findDirectionalNegationMatches,
  type SafetyGuardInputItem,
} from "@/lib/engine/guards";
import {
  buildPrioritizedQuestions,
  calculateReadiness,
} from "@/lib/engine/readiness";
import {
  collectVerifiedOriginalRanges,
  findUncoveredSentences,
} from "@/lib/engine/uncovered";

const CONTENT_DELIVERY_CUE_REGEX =
  /\b(?:copy|assets|content|screenshots|images)\b/i;
const LAUNCH_DEADLINE_CUE_REGEX =
  /\b(?:launch|go\s+live|deadline|due)\b/i;

const ANCHORED_BUDGET_REGEX =
  /(?:(?:fixed|total(?:\s+fixed)?)\s+)?budget(?:\s+is|\s+of)?\s*[:\-]?\s*((?:[$\u20AC\u00A3\u20B9]|(?:Rs\.?|INR|USD|EUR|GBP))\s*\d[\d,]*(?:\.\d+)?(?:\s?[kKmM])?)/gi;

const ANCHORED_DEADLINE_BEFORE_REGEX =
  /(?:launch|go\s+live|deadline|due)(?:\s+(?:is|on|by|date))?\s*[:\-]?\s*$/i;

const POST_LAUNCH_SUPPORT_REGEX =
  /\b\d+\s+(?:days?|weeks?|months?)\s+(?:of\s+)?(?:post[- ]?launch\s+)?(?:bug(?:[- ]?fix)?\s+)?(?:support|maintenance)\b/gi;

function isInsideLineHeadingBeforeColon(
  maskedText: string,
  matchStart: number,
  matchEnd: number
): boolean {
  const prevNewline = maskedText.lastIndexOf("\n", matchStart - 1);
  const lineStart = prevNewline === -1 ? 0 : prevNewline + 1;
  const nextNewline = maskedText.indexOf("\n", matchEnd);
  const lineEnd = nextNewline === -1 ? maskedText.length : nextNewline;

  const afterOnLine = maskedText.slice(matchEnd, lineEnd);
  const colonOffset = afterOnLine.indexOf(":");
  if (colonOffset === -1) return false;

  const prefixBeforeColon = maskedText
    .slice(lineStart, matchEnd + colonOffset)
    .trim();
  if (prefixBeforeColon.length === 0 || prefixBeforeColon.length > 32) {
    return false;
  }
  if (!/^[A-Za-z0-9\s&/,-]+$/.test(prefixBeforeColon)) {
    return false;
  }
  const wordCount = prefixBeforeColon.split(/\s+/).length;
  if (wordCount > 4) return false;

  if (
    /\b(?:we|our|my|i|need|want|will|provide|supply|include|build|has|have|is|are)\b/i.test(
      prefixBeforeColon
    )
  ) {
    return false;
  }
  return true;
}

function isBudgetStrictlyAnchored(clause: string, span: string): boolean {
  const target = span.replace(/\s+/g, " ").trim().toLowerCase();
  const regex = new RegExp(
    ANCHORED_BUDGET_REGEX.source,
    ANCHORED_BUDGET_REGEX.flags
  );
  let match: RegExpExecArray | null;
  while ((match = regex.exec(clause)) !== null) {
    const amount = (match[1] ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    if (amount === target) {
      return true;
    }
  }
  return false;
}

function isDeadlineStrictlyAnchored(
  maskedText: string,
  spanStart: number,
  spanEnd: number
): boolean {
  const clause = sliceContextClause(maskedText, spanStart, spanEnd);
  const clauseStart = maskedText.indexOf(clause, Math.max(0, spanStart - clause.length));
  if (clauseStart === -1) return false;
  const relStart = spanStart - clauseStart;
  if (relStart < 0) return false;
  const beforeSpan = clause.slice(0, relStart);
  return ANCHORED_DEADLINE_BEFORE_REGEX.test(beforeSpan);
}

export function runRuleOnlyFallback(
  originalText: string,
  speakerRoleOverrides?: Readonly<Record<string, SourceRole>>
): BriefAnalysis {
  const parsed = parseMessageThread(originalText, speakerRoleOverrides);
  const distilled = parsed.isThread
    ? distillThreadForAnalysis(parsed, MAX_DISTILLED_CHARS)
    : null;
  const textToScan = distilled ? distilled.distilledText : originalText;
  const { maskedText, replacements } = maskPII(textToScan);

  if (detectNonProjectInput(originalText).rejected) {
    const emptyFields: Record<FieldId, FieldAudit> = {
      project_goal_audience: { fieldId: "project_goal_audience", status: "missing", items: [] },
      pages_sections: { fieldId: "pages_sections", status: "missing", items: [] },
      core_features: { fieldId: "core_features", status: "missing", items: [] },
      design_references: { fieldId: "design_references", status: "missing", items: [] },
      technical_constraints: { fieldId: "technical_constraints", status: "missing", items: [] },
      deadline: { fieldId: "deadline", status: "missing", items: [] },
      budget: { fieldId: "budget", status: "missing", items: [] },
      content_provider: { fieldId: "content_provider", status: "missing", items: [] },
      definition_of_done: { fieldId: "definition_of_done", status: "missing", items: [] },
      revisions: { fieldId: "revisions", status: "missing", items: [] },
      responsibilities: { fieldId: "responsibilities", status: "missing", items: [] },
      post_launch_support: { fieldId: "post_launch_support", status: "missing", items: [] },
    };
    const { readinessScore, weightedEarned, weightedTotal } =
      calculateReadiness(emptyFields);
    return {
      mode: "fallback",
      originalText,
      maskedText,
      replacements,
      scanHints: [],
      fields: emptyFields,
      questions: buildPrioritizedQuestions(emptyFields),
      readinessScore,
      weightedEarned,
      weightedTotal,
      uncoveredSentences: [],
    };
  }

  const headerRanges = parsed.isThread
    ? getThreadHeaderRangesInDistilled(parsed, distilled)
    : [];
  const isInsideThreadHeader = (maskedStart: number, maskedEnd: number): boolean => {
    if (headerRanges.length === 0) return false;
    const mapped = mapMaskedSpanToOriginal(maskedStart, maskedEnd, replacements);
    return spanOverlapsAnyRange(mapped.origStart, mapped.origEnd, headerRanges);
  };

  const rawScanHints = scanMaskedText(maskedText);
  const quarantinedRanges = findQuarantinedInjectionRanges(maskedText);
  const scanHints =
    headerRanges.length > 0
      ? rawScanHints.filter((h) => !isInsideThreadHeader(h.start, h.end))
      : rawScanHints;

  const candidates: SafetyGuardInputItem[] = [];
  const coveredFieldRanges = new Map<FieldId, Array<{ start: number; end: number }>>();

  const markFieldRangeCovered = (
    fieldId: FieldId,
    start: number,
    end: number
  ) => {
    const list = coveredFieldRanges.get(fieldId) ?? [];
    list.push({ start, end });
    coveredFieldRanges.set(fieldId, list);
  };

  const overlapsFieldRange = (
    fieldId: FieldId,
    start: number,
    end: number
  ): boolean => {
    const list = coveredFieldRanges.get(fieldId);
    if (!list) return false;
    return list.some((r) => r.start < end && start < r.end);
  };

  const pushCandidate = (
    fieldId: FieldId,
    value: string,
    evidenceSpan: string,
    spanStart: number,
    spanEnd: number,
    anchored: boolean
  ) => {
    if (isInsideThreadHeader(spanStart, spanEnd)) {
      return;
    }
    const clauseSlice = sliceContextClauseWithOffsets(
      maskedText,
      spanStart,
      spanEnd
    );
    if (
      overlapsQuarantinedRange(spanStart, spanEnd, quarantinedRanges) ||
      findPromptInjectionMatches(clauseSlice.clause).length > 0
    ) {
      return;
    }
    markFieldRangeCovered(fieldId, spanStart, spanEnd);
    const hasNegation =
      findDirectionalNegationMatches(
        clauseSlice.clause,
        clauseSlice.relStart,
        clauseSlice.relEnd
      ).length > 0;
    candidates.push({
      fieldId,
      value,
      polarity: hasNegation ? "exclude" : "include",
      proposedStatus: anchored ? "confirmed" : "unclear",
      evidenceSpan,
      expectedStart: spanStart,
      expectedEnd: spanEnd,
    });
  };

  for (const hint of scanHints) {
    if (hint.type === "date") {
      const clause = sliceContextClause(maskedText, hint.start, hint.end);
      if (
        CONTENT_DELIVERY_CUE_REGEX.test(clause) &&
        !LAUNCH_DEADLINE_CUE_REGEX.test(clause)
      ) {
        pushCandidate(
          "content_provider",
          hint.normalized ? `Assets due ${hint.text} (${hint.normalized})` : `Assets due ${hint.text}`,
          hint.text,
          hint.start,
          hint.end,
          false
        );
        continue;
      }
      const anchored = isDeadlineStrictlyAnchored(
        maskedText,
        hint.start,
        hint.end
      );
      pushCandidate(
        "deadline",
        hint.normalized ? `${hint.text} (${hint.normalized})` : hint.text,
        hint.text,
        hint.start,
        hint.end,
        anchored
      );
    } else if (hint.type === "money") {
      const clause = sliceContextClause(maskedText, hint.start, hint.end);
      const anchored = isBudgetStrictlyAnchored(clause, hint.text);
      pushCandidate(
        "budget",
        hint.text,
        hint.text,
        hint.start,
        hint.end,
        anchored
      );
    } else if (hint.type === "number" && hint.fieldId) {
      const anchored =
        hint.fieldId === "revisions" &&
        ANCHORED_REVISIONS_REGEX.test(hint.text.trim());
      pushCandidate(
        hint.fieldId,
        hint.text,
        hint.text,
        hint.start,
        hint.end,
        anchored
      );
    }
  }

  {
    const supportRegex = new RegExp(
      POST_LAUNCH_SUPPORT_REGEX.source,
      POST_LAUNCH_SUPPORT_REGEX.flags
    );
    let supportMatch: RegExpExecArray | null;
    while ((supportMatch = supportRegex.exec(maskedText)) !== null) {
      const span = supportMatch[0];
      pushCandidate(
        "post_launch_support",
        span,
        span,
        supportMatch.index,
        supportMatch.index + span.length,
        true
      );
    }
  }

  const doc = nlp(maskedText);
  const moneyPhrases = doc.money().out("array") as string[];
  const moneySearchCursors = new Map<string, number>();
  for (const money of moneyPhrases) {
    const trimmed = money.trim();
    if (!trimmed) continue;
    let searchFrom = moneySearchCursors.get(trimmed) ?? 0;
    let matchedIdx = -1;
    while (searchFrom < maskedText.length) {
      const idx = maskedText.indexOf(trimmed, searchFrom);
      if (idx === -1) break;
      if (!overlapsFieldRange("budget", idx, idx + trimmed.length)) {
        matchedIdx = idx;
        moneySearchCursors.set(trimmed, idx + trimmed.length);
        break;
      }
      searchFrom = idx + trimmed.length;
    }
    if (matchedIdx === -1) continue;
    const clause = sliceContextClause(
      maskedText,
      matchedIdx,
      matchedIdx + trimmed.length
    );
    const anchored = isBudgetStrictlyAnchored(clause, trimmed);
    pushCandidate(
      "budget",
      trimmed,
      trimmed,
      matchedIdx,
      matchedIdx + trimmed.length,
      anchored
    );
  }

  // Push vague_term hints before bare keyword matching so vague phrases like "few pages"
  // are never shadowed by a shorter bare keyword match ("pages").
  for (const hint of scanHints) {
    if (hint.type === "vague_term" && hint.fieldId) {
      pushCandidate(
        hint.fieldId,
        hint.text,
        hint.text,
        hint.start,
        hint.end,
        false
      );
    }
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
        const wordOffset = match[0].length - matchedWord.length;
        const matchStart = match.index + wordOffset;
        const matchEnd = matchStart + matchedWord.length;
        const afterMatch = maskedText.slice(matchEnd);

        // Skip section heading labels (e.g., "Pages:", "Content & delivery:", "Done & revisions:")
        if (
          /^\s*:/.test(afterMatch) ||
          isInsideLineHeadingBeforeColon(maskedText, matchStart, matchEnd)
        ) {
          continue;
        }

        // Skip style modifiers (e.g., "Stripe-inspired typography", "Stripe style")
        if (
          /^(?:\s*-\s*(?:inspired|style)|\s+(?:inspired|style))(?=$|[^a-z0-9_])/i.test(
            afterMatch
          )
        ) {
          continue;
        }

        // Skip bare keyword hits already covered by a structured span in this field (e.g., "pages" inside "5 pages")
        if (overlapsFieldRange(fieldId, matchStart, matchEnd)) {
          continue;
        }

        pushCandidate(
          fieldId,
          matchedWord,
          matchedWord,
          matchStart,
          matchEnd,
          false
        );
      }
    }
  }

  // Extract descriptive multi-word named pages (e.g., "online pharmacy page") as non-confirmed deliverables/exclusions
  const NON_PAGE_MODIFIER_WORDS = new Set([
    "my", "our", "your", "their", "this", "that", "these", "those", "each", "every",
    "next", "new", "other", "another", "same", "first", "last", "single", "multiple",
    "main", "full", "simple", "clean", "modern", "basic", "need", "want", "with", "from",
    "have", "has", "will", "would", "could", "should", "build", "make", "create", "add",
    "include", "included", "skip", "exclude", "into", "about", "after", "before", "until",
    "more", "some", "many", "few", "several", "only", "just", "also", "then", "than",
    "home", "landing", "contact", "pricing",
  ]);
  const namedPageRe = /\b([a-z]{3,}(?:-[a-z]{3,})?\s+[a-z]{3,}(?:-[a-z]{3,})?\s+pages?)\b/gi;
  let pageMatch: RegExpExecArray | null;
  while ((pageMatch = namedPageRe.exec(maskedText)) !== null) {
    const rawPhrase = pageMatch[1];
    const parts = rawPhrase.split(/\s+/);
    if (
      parts.length !== 3 ||
      NON_PAGE_MODIFIER_WORDS.has(parts[0].toLowerCase()) ||
      NON_PAGE_MODIFIER_WORDS.has(parts[1].toLowerCase())
    ) {
      continue;
    }
    const pStart = pageMatch.index;
    const pEnd = pStart + rawPhrase.length;
    const afterPage = maskedText.slice(pEnd);
    if (
      /^\s*:/.test(afterPage) ||
      isInsideLineHeadingBeforeColon(maskedText, pStart, pEnd) ||
      overlapsFieldRange("pages_sections", pStart, pEnd)
    ) {
      continue;
    }
    pushCandidate("pages_sections", rawPhrase, rawPhrase, pStart, pEnd, false);
  }

  const fields = evaluateSafetyGuards(
    originalText,
    maskedText,
    replacements,
    candidates,
    {
      mode: "fallback",
      idPrefix: "fb",
      includeFallbackFlag: true,
      scanHints,
      distilledSegments: distilled?.segments,
      thread: parsed.isThread
        ? {
            isThread: true,
            turns: distilled?.turns ?? parsed.turns,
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
    uncoveredSentences,
    thread: parsed.isThread
      ? {
          isThread: true,
          speakers: parsed.speakers,
          turns: distilled?.turns ?? parsed.turns,
          distilled: distilled?.distilled ?? false,
          originalCharCount:
            distilled?.originalCharCount ?? originalText.length,
          distilledCharCount: distilled?.distilledCharCount ?? maskedText.length,
          omittedChatterCount: distilled?.omittedChatterCount ?? 0,
          omittedOverflowCount: distilled?.omittedOverflowCount ?? 0,
        }
      : undefined,
  };
}
