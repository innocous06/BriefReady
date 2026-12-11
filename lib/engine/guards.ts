import {
  FIELD_IDS,
  type FieldAudit,
  type FieldId,
  type ItemStatus,
  type OffsetReplacement,
  type RawExtractionItem,
  type VerifiedItem,
} from "@/lib/types/brief";
import { FIELD_META_BY_ID } from "@/lib/rules/schema";
import {
  findNegationMatches,
  findPromptInjectionMatches,
  findThirdPartyMatches,
  findVagueMatchesInSpan,
} from "@/lib/rules/lexicons";
import { mapMaskedSpanToOriginal, unmaskText } from "@/lib/engine/masker";
import {
  sliceContextClause,
  verifyQuoteInMaskedText,
  type TextRange,
} from "@/lib/engine/verifier";

export interface SafetyGuardInputItem extends RawExtractionItem {
  expectedStart?: number;
  expectedEnd?: number;
}

export interface SafetyGuardOptions {
  mode?: "hybrid" | "fallback";
  idPrefix?: string;
  includeFallbackFlag?: boolean;
}

const FALLBACK_CONTRADICTION_FIELDS = new Set<FieldId>([
  "deadline",
  "budget",
  "revisions",
  "post_launch_support",
]);

export function hasSafetyFlags(flags: readonly string[]): boolean {
  return flags.some((flag) => flag !== "fallback_mode");
}

export function detectContradictions(
  fieldId: FieldId,
  items: VerifiedItem[]
): VerifiedItem[] {
  const meta = FIELD_META_BY_ID[fieldId];
  if (meta.cardinality !== "single") {
    return items;
  }

  const eligibleItems = items.filter(
    (item) =>
      item.status !== "na" &&
      item.polarity !== "exclude" &&
      !item.flags.some(
        (f) =>
          f.startsWith("third_party_reference:") ||
          f.startsWith("check_negation:") ||
          f.startsWith("vague_term:")
      )
  );
  if (eligibleItems.length < 2) {
    return items;
  }

  const distinctValues = new Set(
    eligibleItems.map((item) => item.value.trim().toLowerCase())
  );
  if (distinctValues.size < 2) {
    return items;
  }

  const eligibleIds = new Set(eligibleItems.map((item) => item.id));

  return items.map((item) => {
    if (!eligibleIds.has(item.id)) return item;
    const flags = item.flags.includes("conflicting_values")
      ? item.flags
      : [...item.flags, "conflicting_values"];
    return {
      ...item,
      status: "contradiction",
      flags,
      question:
        item.question ??
        `We found conflicting details for ${meta.label}. Which one should we treat as final?`,
    };
  });
}

export function deriveFieldStatus(items: readonly VerifiedItem[]): ItemStatus {
  if (items.length === 0) return "missing";
  if (items.some((i) => i.status === "contradiction")) return "contradiction";
  if (items.some((i) => i.status === "detected_needs_review")) {
    return "detected_needs_review";
  }
  if (items.some((i) => i.status === "unclear")) return "unclear";
  if (items.every((i) => i.status === "na")) return "na";
  return "confirmed";
}

export function evaluateSafetyGuards(
  _originalText: string,
  maskedText: string,
  replacements: readonly OffsetReplacement[],
  rawItems: readonly SafetyGuardInputItem[],
  options?: SafetyGuardOptions
): Record<FieldId, FieldAudit> {
  const mode = options?.mode ?? "hybrid";
  const includeFallbackFlag =
    options?.includeFallbackFlag ?? mode === "fallback";
  const grouped: Record<FieldId, VerifiedItem[]> = FIELD_IDS.reduce(
    (acc, fieldId) => {
      acc[fieldId] = [];
      return acc;
    },
    {} as Record<FieldId, VerifiedItem[]>
  );

  const claimedRanges: TextRange[] = [];
  const seenNormalizedByField: Record<FieldId, Set<string>> = FIELD_IDS.reduce(
    (acc, fieldId) => {
      acc[fieldId] = new Set<string>();
      return acc;
    },
    {} as Record<FieldId, Set<string>>
  );

  rawItems.forEach((raw, idx) => {
    const match =
      typeof raw.expectedStart === "number" &&
      typeof raw.expectedEnd === "number" &&
      raw.expectedStart >= 0 &&
      raw.expectedEnd <= maskedText.length &&
      maskedText.slice(raw.expectedStart, raw.expectedEnd) ===
        raw.evidenceSpan
        ? {
            matchedText: raw.evidenceSpan,
            start: raw.expectedStart,
            end: raw.expectedEnd,
          }
        : verifyQuoteInMaskedText(maskedText, raw.evidenceSpan, claimedRanges);
    if (!match) {
      return;
    }

    const overlapsInField = grouped[raw.fieldId].some(
      (existing) =>
        existing.maskedStart < match.end && match.start < existing.maskedEnd
    );
    if (overlapsInField) {
      return;
    }

    const normalizedVal = unmaskText(raw.value, replacements)
      .trim()
      .toLowerCase();
    if (seenNormalizedByField[raw.fieldId].has(normalizedVal)) {
      return;
    }

    const contextClause = sliceContextClause(
      maskedText,
      match.start,
      match.end
    );

    if (findPromptInjectionMatches(contextClause).length > 0) {
      return;
    }

    claimedRanges.push({ start: match.start, end: match.end });
    seenNormalizedByField[raw.fieldId].add(normalizedVal);

    const { origStart, origEnd } = mapMaskedSpanToOriginal(
      match.start,
      match.end,
      replacements
    );

    const flags: string[] = includeFallbackFlag ? ["fallback_mode"] : [];

    const vagueHits = findVagueMatchesInSpan(raw.fieldId, match.matchedText);
    for (const hit of vagueHits) {
      flags.push(`vague_term:${hit}`);
    }

    const negationHits = findNegationMatches(contextClause);
    for (const hit of negationHits) {
      flags.push(`check_negation:${hit}`);
    }

    const thirdPartyHits = findThirdPartyMatches(contextClause);
    for (const hit of thirdPartyHits) {
      flags.push(`third_party_reference:${hit}`);
    }

    const flagged = hasSafetyFlags(flags);
    let status: ItemStatus;
    if (flagged || raw.polarity === "exclude") {
      status = "unclear";
    } else if (raw.proposedStatus === "confirmed") {
      status = "confirmed";
    } else {
      status = mode === "fallback" ? "detected_needs_review" : "unclear";
    }

    const question =
      status === "unclear" || status === "detected_needs_review"
        ? raw.suggestedQuestion?.trim() ||
          FIELD_META_BY_ID[raw.fieldId].defaultQuestion
        : raw.suggestedQuestion?.trim();

    const itemIdPrefix = options?.idPrefix ?? raw.fieldId;
    grouped[raw.fieldId].push({
      id: `${itemIdPrefix}_${idx + 1}`,
      fieldId: raw.fieldId,
      value: raw.value.trim(),
      polarity: raw.polarity,
      status,
      evidenceSpan: match.matchedText,
      maskedStart: match.start,
      maskedEnd: match.end,
      origStart,
      origEnd,
      contextClause,
      flags,
      question,
      isOutOfScope: raw.polarity === "exclude",
    });
  });

  const fields = {} as Record<FieldId, FieldAudit>;
  for (const fieldId of FIELD_IDS) {
    const shouldCheckContradictions =
      mode === "hybrid" || FALLBACK_CONTRADICTION_FIELDS.has(fieldId);
    const contradictionChecked = shouldCheckContradictions
      ? detectContradictions(fieldId, grouped[fieldId])
      : grouped[fieldId];
    const checkedItems = contradictionChecked.map((item) => ({
      ...item,
      value: unmaskText(item.value, replacements),
      evidenceSpan: unmaskText(item.evidenceSpan, replacements),
      contextClause: unmaskText(item.contextClause, replacements),
    }));
    fields[fieldId] = {
      fieldId,
      status: deriveFieldStatus(checkedItems),
      items: checkedItems,
    };
  }

  return fields;
}
