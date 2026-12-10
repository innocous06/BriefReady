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
          f.startsWith("check_negation:")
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
  rawItems: readonly RawExtractionItem[]
): Record<FieldId, FieldAudit> {
  const grouped: Record<FieldId, VerifiedItem[]> = FIELD_IDS.reduce(
    (acc, fieldId) => {
      acc[fieldId] = [];
      return acc;
    },
    {} as Record<FieldId, VerifiedItem[]>
  );

  const claimedRanges: TextRange[] = [];

  rawItems.forEach((raw, idx) => {
    const match = verifyQuoteInMaskedText(
      maskedText,
      raw.evidenceSpan,
      claimedRanges
    );
    if (!match) {
      return;
    }

    claimedRanges.push({ start: match.start, end: match.end });

    const { origStart, origEnd } = mapMaskedSpanToOriginal(
      match.start,
      match.end,
      replacements
    );
    const contextClause = sliceContextClause(
      maskedText,
      match.start,
      match.end
    );

    if (findPromptInjectionMatches(contextClause).length > 0) {
      return;
    }

    const flags: string[] = [];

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

    let status: ItemStatus = raw.proposedStatus;
    if (flags.length > 0 || raw.polarity === "exclude") {
      status = "unclear";
    }

    const question =
      status === "unclear"
        ? raw.suggestedQuestion?.trim() ||
          FIELD_META_BY_ID[raw.fieldId].defaultQuestion
        : raw.suggestedQuestion?.trim();

    grouped[raw.fieldId].push({
      id: `${raw.fieldId}_${idx + 1}`,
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
    const checkedItems = detectContradictions(fieldId, grouped[fieldId]).map(
      (item) => ({
        ...item,
        value: unmaskText(item.value, replacements),
        evidenceSpan: unmaskText(item.evidenceSpan, replacements),
        contextClause: unmaskText(item.contextClause, replacements),
      })
    );
    fields[fieldId] = {
      fieldId,
      status: deriveFieldStatus(checkedItems),
      items: checkedItems,
    };
  }

  return fields;
}
