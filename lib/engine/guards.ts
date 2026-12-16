import {
  FIELD_IDS,
  type FieldAudit,
  type FieldId,
  type ItemStatus,
  type OffsetReplacement,
  type RawExtractionItem,
  type ScanHint,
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
  evidenceSupportsClaim,
  sliceContextClause,
  sliceContextClauseWithOffsets,
  verifyQuoteInMaskedText,
  type TextRange,
} from "@/lib/engine/verifier";
import {
  buildDeterministicItemQuestion,
  isUsableQuestion,
} from "@/lib/engine/questions";

export interface SafetyGuardInputItem extends RawExtractionItem {
  expectedStart?: number;
  expectedEnd?: number;
}

export interface SafetyGuardOptions {
  mode?: "hybrid" | "fallback";
  idPrefix?: string;
  includeFallbackFlag?: boolean;
  scanHints?: readonly ScanHint[];
}

const CONTENT_DELIVERY_CUE_REGEX =
  /\b(?:copy|assets|content|screenshots|images)\b/i;
const LAUNCH_DEADLINE_CUE_REGEX =
  /\b(?:launch|go\s+live|go-live|deadline|due)\b/i;

const FALLBACK_CONTRADICTION_FIELDS = new Set<FieldId>([
  "deadline",
  "budget",
  "revisions",
  "post_launch_support",
]);

const CONCEPT_FOR_REGEX =
  /\b(?:marketplace|platform|website|site|web\s+app|app|store|portal)\s+for\b/i;
const PAGE_SECTION_NOUN_REGEX =
  /\b(?:pages?|sections?|screens?|views?|forms?)\b/i;

const CAPABILITY_CONFLICT_PATTERNS: ReadonlyArray<{
  key: string;
  regex: RegExp;
}> = [
  { key: "checkout", regex: /\bcheckout\b/i },
  { key: "payments", regex: /\bpayments?\b/i },
  { key: "login", regex: /\blogin\b/i },
  { key: "auth", regex: /\b(?:auth|authentication)\b/i },
  { key: "database", regex: /\bdatabase\b/i },
  { key: "analytics", regex: /\banalytics\b/i },
  { key: "booking", regex: /\bbooking\b/i },
  { key: "search", regex: /\bsearch\b/i },
];

interface ClausePiece {
  text: string;
  start: number;
  end: number;
  separatorBefore: "" | "but" | "with";
}

function splitClauseByConnectors(clause: string): ClausePiece[] {
  const connectorRe = /\b(but|with)\b/gi;
  const pieces: ClausePiece[] = [];
  let cursor = 0;
  let pendingSep: "" | "but" | "with" = "";
  let match: RegExpExecArray | null;

  while ((match = connectorRe.exec(clause)) !== null) {
    if (match.index > cursor) {
      pieces.push({
        text: clause.slice(cursor, match.index),
        start: cursor,
        end: match.index,
        separatorBefore: pendingSep,
      });
    }
    pendingSep = match[1].toLowerCase() as "but" | "with";
    cursor = match.index;
  }

  if (cursor < clause.length) {
    pieces.push({
      text: clause.slice(cursor),
      start: cursor,
      end: clause.length,
      separatorBefore: pendingSep,
    });
  }

  return pieces.length > 0
    ? pieces
    : [{ text: clause, start: 0, end: clause.length, separatorBefore: "" }];
}

/**
 * Directional clause-local negation lookup over /\b(?:but|with)\b/i boundaries:
 * - Trailing "with no checkout" or "but no blog" does NOT negate an earlier segment ("3 pages").
 * - "but ..." resets polarity from anything preceding "but".
 * - Pre-"with" verb negations without a separating comma ("don't build it with Webflow")
 *   propagate forward onto the "with Webflow" sub-clause.
 */
export function findDirectionalNegationMatches(
  clause: string,
  relStart: number,
  relEnd: number
): string[] {
  const pieces = splitClauseByConnectors(clause);
  if (pieces.length === 1) {
    return findNegationMatches(clause);
  }

  let targetIdx = pieces.findIndex(
    (p) => relStart < p.end && relEnd > p.start
  );
  if (targetIdx === -1) {
    targetIdx = 0;
  }

  const hits = new Set<string>(findNegationMatches(pieces[targetIdx].text));

  let idx = targetIdx;
  while (idx > 0 && pieces[idx].separatorBefore === "with") {
    const prev = pieces[idx - 1];
    if (/,\s*$/.test(prev.text)) {
      break;
    }
    for (const h of findNegationMatches(prev.text)) {
      hits.add(h);
    }
    idx -= 1;
  }

  return Array.from(hits);
}

export function hasSafetyFlags(flags: readonly string[]): boolean {
  return flags.some((flag) => flag !== "fallback_mode");
}

function applyCapabilityContradictions(
  fields: Record<FieldId, FieldAudit>
): Record<FieldId, FieldAudit> {
  const scopeFieldIds: FieldId[] = [
    "pages_sections",
    "core_features",
    "technical_constraints",
  ];
  const touchedFields = new Set<FieldId>();

  for (const cap of CAPABILITY_CONFLICT_PATTERNS) {
    const positiveRefs: Array<{ fieldId: FieldId; itemId: string }> = [];
    const negatedRefs: Array<{ fieldId: FieldId; itemId: string }> = [];

    for (const fieldId of scopeFieldIds) {
      const audit = fields[fieldId];
      if (!audit || audit.status === "na") continue;
      for (const item of audit.items) {
        if (item.status === "na") continue;
        if (item.flags.some((f) => f.startsWith("third_party_reference:"))) {
          continue;
        }
        if (!cap.regex.test(item.value) && !cap.regex.test(item.evidenceSpan)) {
          continue;
        }
        const isNegated =
          item.polarity === "exclude" ||
          item.flags.some((f) => f.startsWith("check_negation:"));
        if (isNegated) {
          negatedRefs.push({ fieldId, itemId: item.id });
        } else {
          positiveRefs.push({ fieldId, itemId: item.id });
        }
      }
    }

    if (positiveRefs.length === 0 || negatedRefs.length === 0) {
      continue;
    }

    const conflictIds = new Set(
      [...positiveRefs, ...negatedRefs].map((ref) => `${ref.fieldId}:${ref.itemId}`)
    );

    for (const fieldId of scopeFieldIds) {
      const audit = fields[fieldId];
      let updated = false;
      const nextItems = audit.items.map((item) => {
        if (!conflictIds.has(`${fieldId}:${item.id}`)) return item;
        updated = true;
        const nextFlags = [...item.flags];
        if (!nextFlags.includes("conflicting_values")) {
          nextFlags.push("conflicting_values");
        }
        const capFlag = `conflicting_capability:${cap.key}`;
        if (!nextFlags.includes(capFlag)) {
          nextFlags.push(capFlag);
        }
        return {
          ...item,
          status: "contradiction" as const,
          flags: nextFlags,
          question: `We found conflicting notes about "${cap.key}" (requested in one place and excluded in another). Should "${cap.key}" be included?`,
        };
      });
      if (updated) {
        touchedFields.add(fieldId);
        fields[fieldId] = {
          fieldId,
          status: deriveFieldStatus(nextItems),
          items: nextItems,
        };
      }
    }
  }

  for (const fieldId of touchedFields) {
    fields[fieldId] = {
      ...fields[fieldId],
      status: deriveFieldStatus(fields[fieldId].items),
    };
  }

  return fields;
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
  originalText: string,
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

    const unmaskedValue = unmaskText(raw.value, replacements);
    const normalizedVal = unmaskedValue.trim().toLowerCase();

    const clauseSlice = sliceContextClauseWithOffsets(
      maskedText,
      match.start,
      match.end
    );
    const contextClause = clauseSlice.clause;

    if (findPromptInjectionMatches(contextClause).length > 0) {
      return;
    }

    const { origStart, origEnd } = mapMaskedSpanToOriginal(
      match.start,
      match.end,
      replacements,
      originalText
    );

    const flags: string[] = includeFallbackFlag ? ["fallback_mode"] : [];

    if (!evidenceSupportsClaim(unmaskedValue, match.matchedText)) {
      flags.push("weak_evidence_citation");
    }

    if (raw.fieldId === "pages_sections") {
      const unmaskedQuote = unmaskText(match.matchedText, replacements);
      const describesWholeConcept =
        CONCEPT_FOR_REGEX.test(unmaskedValue) ||
        CONCEPT_FOR_REGEX.test(unmaskedQuote);
      const hasPageNoun =
        PAGE_SECTION_NOUN_REGEX.test(unmaskedValue) ||
        PAGE_SECTION_NOUN_REGEX.test(unmaskedQuote);
      if (describesWholeConcept && !hasPageNoun) {
        flags.push("scope_too_broad:pages_sections");
      }
    }

    const vagueHits = findVagueMatchesInSpan(raw.fieldId, match.matchedText);
    for (const hit of vagueHits) {
      flags.push(`vague_term:${hit}`);
    }

    const negationHits = findDirectionalNegationMatches(
      contextClause,
      clauseSlice.relStart,
      clauseSlice.relEnd
    );
    for (const hit of negationHits) {
      flags.push(`check_negation:${hit}`);
    }

    const thirdPartyHits = findThirdPartyMatches(contextClause);
    for (const hit of thirdPartyHits) {
      flags.push(`third_party_reference:${hit}`);
    }

    const flagged = hasSafetyFlags(flags);
    const dedupeKey = `${normalizedVal}::${flagged ? "flagged" : "clean"}::${raw.polarity}`;
    if (seenNormalizedByField[raw.fieldId].has(dedupeKey)) {
      return;
    }

    claimedRanges.push({ start: match.start, end: match.end });
    seenNormalizedByField[raw.fieldId].add(dedupeKey);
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
        ? buildDeterministicItemQuestion(
            { fieldId: raw.fieldId, value: unmaskedValue.trim(), flags },
            raw.suggestedQuestion
          )
        : isUsableQuestion(raw.suggestedQuestion)
          ? raw.suggestedQuestion!.trim()
          : undefined;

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

  const capabilityChecked = applyCapabilityContradictions(fields);
  if (!options?.scanHints || options.scanHints.length === 0) {
    return capabilityChecked;
  }
  return applyCausalAssetLaunchConflicts(
    originalText,
    maskedText,
    replacements,
    options.scanHints,
    capabilityChecked,
    options
  );
}

export function applyCausalAssetLaunchConflicts(
  originalText: string,
  maskedText: string,
  replacements: readonly OffsetReplacement[],
  scanHints: readonly ScanHint[],
  fields: Record<FieldId, FieldAudit>,
  options?: SafetyGuardOptions
): Record<FieldId, FieldAudit> {
  const dateHints = scanHints.filter(
    (h) => h.type === "date" && Boolean(h.normalized)
  );
  if (dateHints.length === 0) return fields;

  const assetHints: Array<{ hint: ScanHint; clause: string }> = [];
  const launchHints: Array<{ hint: ScanHint; clause: string }> = [];

  for (const hint of dateHints) {
    const clause = sliceContextClause(maskedText, hint.start, hint.end);
    if (findPromptInjectionMatches(clause).length > 0) continue;
    if (findThirdPartyMatches(clause).length > 0) continue;

    if (
      CONTENT_DELIVERY_CUE_REGEX.test(clause) &&
      !LAUNCH_DEADLINE_CUE_REGEX.test(clause)
    ) {
      assetHints.push({ hint, clause });
    } else {
      launchHints.push({ hint, clause });
    }
  }

  if (assetHints.length === 0) return fields;

  const deadlineAudit = fields.deadline;
  if (!deadlineAudit || deadlineAudit.status === "na") {
    return fields;
  }

  const resolvedLaunchTargets: Array<{
    itemId?: string;
    normalized: string;
    label: string;
  }> = [];

  for (const item of deadlineAudit.items) {
    if (item.status === "na" || item.polarity === "exclude") continue;
    if (item.flags.some((f) => f.startsWith("third_party_reference:"))) {
      continue;
    }
    const matchingHint = launchHints.find(
      ({ hint }) =>
        (hint.start < item.maskedEnd && item.maskedStart < hint.end) ||
        item.evidenceSpan.toLowerCase().includes(hint.text.toLowerCase())
    );
    if (matchingHint?.hint.normalized) {
      resolvedLaunchTargets.push({
        itemId: item.id,
        normalized: matchingHint.hint.normalized,
        label: matchingHint.hint.text,
      });
    }
  }

  if (resolvedLaunchTargets.length === 0) {
    return fields;
  }

  const conflictingAssetEntries: Array<{
    hint: ScanHint;
    clause: string;
    launchLabel: string;
    launchNormalized: string;
  }> = [];
  const conflictingLaunchItemIds = new Set<string>();

  for (const asset of assetHints) {
    const assetIso = asset.hint.normalized!;
    for (const target of resolvedLaunchTargets) {
      if (assetIso >= target.normalized) {
        conflictingAssetEntries.push({
          hint: asset.hint,
          clause: asset.clause,
          launchLabel: target.label,
          launchNormalized: target.normalized,
        });
        if (target.itemId) {
          conflictingLaunchItemIds.add(target.itemId);
        }
      }
    }
  }

  if (conflictingAssetEntries.length === 0) {
    return fields;
  }

  const includeFallbackFlag =
    options?.includeFallbackFlag ?? options?.mode === "fallback";
  const baseFlags = includeFallbackFlag
    ? ["fallback_mode", "conflicting_values", "causal_schedule_conflict"]
    : ["conflicting_values", "causal_schedule_conflict"];

  const firstConflict = conflictingAssetEntries[0];
  const conflictQuestion = `Content/assets are scheduled for ${firstConflict.hint.text} (${firstConflict.hint.normalized}), which is on or after the ${firstConflict.launchLabel} (${firstConflict.launchNormalized}) launch date. Which date should change?`;

  const nextDeadlineItems: VerifiedItem[] = deadlineAudit.items.map((item) => {
    if (!conflictingLaunchItemIds.has(item.id)) return item;
    const nextFlags = [...item.flags];
    for (const f of ["conflicting_values", "causal_schedule_conflict"]) {
      if (!nextFlags.includes(f)) nextFlags.push(f);
    }
    return {
      ...item,
      status: "contradiction" as const,
      flags: nextFlags,
      question: conflictQuestion,
    };
  });

  for (const entry of conflictingAssetEntries) {
    const alreadyInDeadline = nextDeadlineItems.some(
      (i) =>
        i.maskedStart < entry.hint.end && entry.hint.start < i.maskedEnd
    );
    if (alreadyInDeadline) continue;

    const { origStart, origEnd } = mapMaskedSpanToOriginal(
      entry.hint.start,
      entry.hint.end,
      replacements,
      originalText
    );

    nextDeadlineItems.push({
      id: `causal_asset_${nextDeadlineItems.length + 1}`,
      fieldId: "deadline",
      value: unmaskText(
        `Assets due ${entry.hint.text} (blocks ${entry.launchLabel} launch)`,
        replacements
      ),
      polarity: "include",
      status: "contradiction",
      evidenceSpan: unmaskText(entry.hint.text, replacements),
      maskedStart: entry.hint.start,
      maskedEnd: entry.hint.end,
      origStart,
      origEnd,
      contextClause: unmaskText(entry.clause, replacements),
      flags: [...baseFlags],
      question: conflictQuestion,
      isOutOfScope: false,
    });
  }

  const contentAudit = fields.content_provider;
  let nextContentAudit = contentAudit;
  if (contentAudit && contentAudit.status !== "na") {
    const conflictRanges = conflictingAssetEntries.map((e) => e.hint);
    let contentUpdated = false;
    const nextContentItems = contentAudit.items.map((item) => {
      const overlapsAssetDate = conflictRanges.some(
        (h) => h.start < item.maskedEnd && item.maskedStart < h.end
      );
      if (!overlapsAssetDate) return item;
      contentUpdated = true;
      const nextFlags = [...item.flags];
      for (const f of ["conflicting_values", "causal_schedule_conflict"]) {
        if (!nextFlags.includes(f)) nextFlags.push(f);
      }
      return {
        ...item,
        status: "contradiction" as const,
        flags: nextFlags,
        question: conflictQuestion,
      };
    });
    if (contentUpdated) {
      nextContentAudit = {
        ...contentAudit,
        status: deriveFieldStatus(nextContentItems),
        items: nextContentItems,
      };
    }
  }

  return {
    ...fields,
    deadline: {
      ...deadlineAudit,
      status: deriveFieldStatus(nextDeadlineItems),
      items: nextDeadlineItems,
    },
    content_provider: nextContentAudit,
  };
}
