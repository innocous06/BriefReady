import * as chrono from "chrono-node";
import {
  FIELD_IDS,
  type FieldAudit,
  type FieldId,
  type ItemStatus,
  type MessageTurn,
  type OffsetReplacement,
  type RawExtractionItem,
  type ScanHint,
  type VerifiedItem,
} from "@/lib/types/brief";
import { FIELD_META_BY_ID } from "@/lib/rules/schema";
import {
  DOUBLE_NEGATION_REQUIREMENT_REGEX,
  findHedgingConditionalMatches,
  findNegationMatches,
  findPromptInjectionMatches,
  findQuarantinedInjectionRanges,
  findThirdPartyMatches,
  findVagueMatchesInSpan,
  overlapsQuarantinedRange,
} from "@/lib/rules/lexicons";
import { mapMaskedSpanToOriginal, unmaskText } from "@/lib/engine/masker";
import {
  mapDistilledSpanToOriginal,
  type DistilledSegmentMap,
} from "@/lib/engine/threadDistiller";
import {
  evidenceSupportsClaim,
  findAllQuoteMatchesInMaskedText,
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
  distilledSegments?: readonly DistilledSegmentMap[];
  thread?: {
    isThread: boolean;
    turns: readonly MessageTurn[];
  };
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

const REVERSIBLE_CAPABILITY_PATTERNS: ReadonlyArray<{
  key: string;
  regex: RegExp;
}> = [
  ...CAPABILITY_CONFLICT_PATTERNS,
  { key: "blog", regex: /\bblogs?\b/i },
  { key: "cms", regex: /\bcms\b/i },
  { key: "admin_dashboard", regex: /\b(?:admin\s+dashboard|admin\s+panel|dashboard)\b/i },
  { key: "ecommerce", regex: /\be-?commerce\b/i },
  { key: "newsletter", regex: /\bnewsletter\b/i },
  { key: "forum", regex: /\bforums?\b/i },
  { key: "shop", regex: /\bshop\b/i },
];

const SINGLE_CARDINALITY_OVERRIDE_FIELDS = new Set<FieldId>([
  "deadline",
  "budget",
  "revisions",
  "post_launch_support",
  "content_provider",
  "definition_of_done",
]);

const CAPABILITY_STOPWORDS = new Set([
  "the", "and", "for", "with", "but", "not", "don", "dont", "doesn", "doesnt",
  "won", "wont", "isn", "isnt", "page", "pages", "section", "sections",
  "feature", "features", "module", "modules", "website", "site", "app",
  "launch", "scope", "phase", "version", "yet", "now", "need", "needed",
  "want", "wanted", "after", "all", "add", "added", "include", "included",
  "including", "skip", "skipped", "exclude", "excluded", "excluding",
  "without", "please", "correction", "update", "also", "our", "this", "that",
  "into", "have", "has", "just", "only", "very", "some", "more", "less",
  "actually", "still", "any", "can", "will", "would", "should", "could",
  "deferred", "required", "using", "client",
]);

function extractCapabilityTokens(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    if (w.length < 3 || CAPABILITY_STOPWORDS.has(w)) continue;
    const norm = w.length > 4 && w.endsWith("ies")
      ? `${w.slice(0, -3)}y`
      : w.length > 4 && w.endsWith("s") && !w.endsWith("ss")
        ? w.slice(0, -1)
        : w;
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export function itemsShareCapabilityTarget(
  a: { value: string; evidenceSpan: string },
  b: { value: string; evidenceSpan: string }
): boolean {
  const aText = `${a.value} ${a.evidenceSpan}`;
  const bText = `${b.value} ${b.evidenceSpan}`;
  for (const cap of REVERSIBLE_CAPABILITY_PATTERNS) {
    if (cap.regex.test(aText) && cap.regex.test(bText)) {
      return true;
    }
  }

  const aTokens = extractCapabilityTokens(aText);
  const bTokens = extractCapabilityTokens(bText);
  if (aTokens.length === 0 || bTokens.length === 0) return false;

  const bSet = new Set(bTokens);
  const shared = aTokens.filter((t) => bSet.has(t));
  if (shared.length >= 2) return true;
  if (
    shared.length === 1 &&
    aTokens.length === 1 &&
    bTokens.length === 1 &&
    shared[0].length >= 5
  ) {
    return true;
  }
  return false;
}

function normalizeScalarForGovernance(value: string): string {
  const isoMatch = value.match(/\((\d{4}-\d{2}-\d{2})\)/);
  if (isoMatch) return isoMatch[1];
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function valuesMatchForGovernance(a: VerifiedItem, b: VerifiedItem): boolean {
  const normA = normalizeScalarForGovernance(a.value);
  const normB = normalizeScalarForGovernance(b.value);
  if (normA === normB) return true;
  const spanA = a.evidenceSpan.replace(/\s+/g, " ").trim().toLowerCase();
  const spanB = b.evidenceSpan.replace(/\s+/g, " ").trim().toLowerCase();
  return Boolean(spanA && spanA === spanB);
}

const DATE_WITH_CALENDAR_RE =
  /(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d{1,4}[\/-]\d{1,2}[\/-]\d{2,4}|\b20\d{2}\b)/i;

function computeTurnChronologicalOrder(
  turns: readonly MessageTurn[]
): Map<string, number> {
  const rankMap = new Map<string, number>();
  const parsedDates: Array<{ index: number; id: string; ms: number | null }> =
    turns.map((t) => {
      if (!t.timestamp || !DATE_WITH_CALENDAR_RE.test(t.timestamp)) {
        return { index: t.index, id: t.id, ms: null };
      }
      const cleanedTs = t.timestamp.replace(/\s+at\s+/i, " ");
      const dt = chrono.parseDate(cleanedTs);
      const ms = dt ? dt.getTime() : Date.parse(cleanedTs);
      return {
        index: t.index,
        id: t.id,
        ms: Number.isFinite(ms) ? ms : null,
      };
    });

  const withDates = parsedDates.filter((p) => p.ms !== null);
  let asc = 0;
  let desc = 0;
  for (let i = 1; i < withDates.length; i += 1) {
    const prev = withDates[i - 1].ms!;
    const curr = withDates[i].ms!;
    if (curr > prev) asc += 1;
    else if (curr < prev) desc += 1;
  }

  // Strictly descending timestamps indicate top-posted newest-first email chains
  if (desc > 0 && asc === 0) {
    const maxTs = Math.max(...withDates.map((p) => p.ms!));
    const firstDatedIdx = withDates[0].index;
    for (const p of parsedDates) {
      if (p.ms !== null) {
        rankMap.set(p.id, p.ms);
      } else if (p.index < firstDatedIdx) {
        rankMap.set(p.id, maxTs + (firstDatedIdx - p.index));
      } else {
        rankMap.set(p.id, -p.index);
      }
    }
    return rankMap;
  }

  for (const t of turns) {
    rankMap.set(t.id, t.index);
  }
  return rankMap;
}

function findTurnForOffset(
  origStart: number,
  turns: readonly MessageTurn[]
): MessageTurn | undefined {
  for (const turn of turns) {
    if (origStart >= turn.start && origStart <= turn.end) {
      return turn;
    }
  }
  let nearest: MessageTurn | undefined;
  for (const turn of turns) {
    if (turn.start <= origStart) {
      nearest = turn;
    }
  }
  return nearest ?? turns[0];
}

interface ClausePiece {
  text: string;
  start: number;
  end: number;
  separatorBefore: "" | "but" | "with" | "clause";
}

function splitClauseByConnectors(clause: string): ClausePiece[] {
  const connectorRe =
    /(?:\b(but|with)\b|[;]|,\s+(?=(?:[a-z]+\s+){0,3}(?:is|are|was|were|will|fixed\s+budget|budget|launch|deadline|revisions?|support|we|our|i|include|includes)\b))/gi;
  const pieces: ClausePiece[] = [];
  let cursor = 0;
  let pendingSep: "" | "but" | "with" | "clause" = "";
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
    const rawSep = match[1]?.toLowerCase();
    pendingSep =
      rawSep === "but" || rawSep === "with" ? rawSep : "clause";
    cursor = rawSep ? match.index : match.index + match[0].length;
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
    if (DOUBLE_NEGATION_REQUIREMENT_REGEX.test(clause)) {
      return [];
    }
    return findNegationMatches(clause);
  }

  let targetIdx = pieces.findIndex(
    (p) => relStart < p.end && relEnd > p.start
  );
  if (targetIdx === -1) {
    targetIdx = 0;
  }

  const targetText = pieces[targetIdx].text;
  if (DOUBLE_NEGATION_REQUIREMENT_REGEX.test(targetText)) {
    return [];
  }

  const hits = new Set<string>(findNegationMatches(targetText));

  let idx = targetIdx;
  while (idx > 0 && pieces[idx].separatorBefore === "with") {
    const prev = pieces[idx - 1];
    if (/,\s*$/.test(prev.text)) {
      break;
    }
    if (DOUBLE_NEGATION_REQUIREMENT_REGEX.test(prev.text)) {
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
        if (item.status === "na" || item.isSuperseded) continue;
        if (
          item.flags.some(
            (f) =>
              f.startsWith("third_party_reference:") ||
              f.startsWith("non_client_speaker:")
          )
        ) {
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
      !item.isSuperseded &&
      item.polarity !== "exclude" &&
      !item.flags.some(
        (f) =>
          f.startsWith("third_party_reference:") ||
          f.startsWith("check_negation:") ||
          f.startsWith("vague_term:") ||
          f.startsWith("non_client_speaker:")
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
  const active = items.filter((i) => !i.isSuperseded);
  if (items.length === 0) return "missing";
  if (active.length === 0) return "na";
  if (active.some((i) => i.status === "contradiction")) return "contradiction";
  if (active.some((i) => i.status === "detected_needs_review")) {
    return "detected_needs_review";
  }
  if (active.some((i) => i.status === "unclear")) return "unclear";
  if (active.every((i) => i.status === "na")) return "na";
  return "confirmed";
}

function normalizeBaseStatusAfterRoleRestore(
  item: VerifiedItem,
  cleanedFlags: readonly string[],
  mode: "hybrid" | "fallback"
): ItemStatus {
  if (hasSafetyFlags(cleanedFlags) || item.polarity === "exclude") {
    return "unclear";
  }
  if (
    item.preAuthorityStatus &&
    item.preAuthorityStatus !== "unclear" &&
    item.preAuthorityStatus !== "contradiction"
  ) {
    return item.preAuthorityStatus;
  }
  return mode === "fallback" ? "detected_needs_review" : "confirmed";
}

/**
 * Enforces deterministic source-authority (non-client turns never confirm scope),
 * cross-turn chronological precedence (later client updates supersede earlier values),
 * and re-runs contradiction checks across updated field items.
 * Safely skips items locked by userEdited or auditorOverriddenByUser.
 */
export function applyThreadGovernanceToFields(
  inputFields: Record<FieldId, FieldAudit>,
  turns: readonly MessageTurn[],
  mode: "hybrid" | "fallback"
): Record<FieldId, FieldAudit> {
  const turnById = new Map<string, MessageTurn>();
  for (const t of turns) {
    turnById.set(t.id, t);
  }
  const turnRankById = computeTurnChronologicalOrder(turns);

  // Step 1: Stamp speaker roles and enforce source-authority gate
  const authorityFields = {} as Record<FieldId, FieldAudit>;
  for (const fieldId of FIELD_IDS) {
    const audit = inputFields[fieldId];
    if (!audit) continue;
    const meta = FIELD_META_BY_ID[fieldId];

    const nextItems = audit.items.map((item): VerifiedItem => {
      if (item.userEdited || item.auditorOverriddenByUser) {
        return item;
      }

      const turn = item.sourceMessageId
        ? turnById.get(item.sourceMessageId)
        : findTurnForOffset(item.origStart, turns);
      if (!turn) {
        return item;
      }

      // Reset prior governance mutations cleanly so role toggles stay reversible
      let cleanedFlags = item.flags.filter(
        (f) =>
          !f.startsWith("non_client_speaker:") &&
          !f.startsWith("superseded_earlier_turn:") &&
          f !== "conflicting_values" &&
          !f.startsWith("conflicting_capability:")
      );

      let restoredStatus = item.status;
      if (
        item.isSuperseded ||
        item.status === "contradiction" ||
        item.flags.some((f) => f.startsWith("non_client_speaker:"))
      ) {
        restoredStatus = normalizeBaseStatusAfterRoleRestore(
          item,
          cleanedFlags,
          mode
        );
      }

      if (turn.role !== "client") {
        const preStatus =
          item.preAuthorityStatus ??
          (restoredStatus === "na" ? "confirmed" : restoredStatus);
        const speakerFlag = `non_client_speaker:${turn.speaker}`;
        cleanedFlags = [...cleanedFlags, speakerFlag];
        return {
          ...item,
          sourceMessageId: turn.id,
          sourceSpeaker: turn.speaker,
          sourceRole: turn.role,
          isSuperseded: undefined,
          supersededByMessageId: undefined,
          preAuthorityStatus: preStatus,
          status: "unclear",
          flags: cleanedFlags,
          question: `${turn.speaker} (${turn.role}) suggested "${item.value}" in ${turn.id}. Did the client confirm this as approved ${meta.label.toLowerCase()}?`,
        };
      }

      return {
        ...item,
        sourceMessageId: turn.id,
        sourceSpeaker: turn.speaker,
        sourceRole: turn.role,
        isSuperseded: undefined,
        supersededByMessageId: undefined,
        preAuthorityStatus: undefined,
        status: restoredStatus,
        flags: cleanedFlags,
      };
    });

    authorityFields[fieldId] = {
      fieldId,
      status: deriveFieldStatus(nextItems),
      items: nextItems,
    };
  }

  // Step 1.5: Later clean client turn approving an earlier non-client pitch on single-cardinality fields
  for (const fieldId of FIELD_IDS) {
    if (!SINGLE_CARDINALITY_OVERRIDE_FIELDS.has(fieldId)) continue;
    const audit = authorityFields[fieldId];
    if (!audit || audit.status === "na") continue;

    const cleanClientItems = audit.items.filter(
      (i) =>
        !i.userEdited &&
        !i.auditorOverriddenByUser &&
        !i.isSuperseded &&
        i.status !== "na" &&
        i.polarity === "include" &&
        i.sourceRole === "client" &&
        i.sourceMessageId &&
        !hasSafetyFlags(i.flags)
    );
    if (cleanClientItems.length === 0) continue;

    let changed = false;
    const nextItems = audit.items.map((item) => {
      if (item.userEdited || item.auditorOverriddenByUser) return item;
      if (item.isSuperseded || item.status === "na") return item;
      const isNonClientBlocked =
        item.sourceRole !== "client" &&
        item.flags.some((f) => f.startsWith("non_client_speaker:"));
      if (!isNonClientBlocked || !item.sourceMessageId) return item;

      const ncRank = turnRankById.get(item.sourceMessageId) ?? -1;
      const approver = cleanClientItems.find((c) => {
        const cRank = turnRankById.get(c.sourceMessageId!) ?? -1;
        return cRank > ncRank && valuesMatchForGovernance(item, c);
      });
      if (!approver) return item;
      changed = true;
      return {
        ...item,
        preAuthorityStatus: item.preAuthorityStatus ?? item.status,
        status: "na" as const,
        isSuperseded: true,
        supersededByMessageId: approver.sourceMessageId,
      };
    });

    if (changed) {
      authorityFields[fieldId] = {
        fieldId,
        status: deriveFieldStatus(nextItems),
        items: nextItems,
      };
    }
  }

  // Step 2a: Cross-turn chronological override on single-cardinality fields
  for (const fieldId of FIELD_IDS) {
    if (!SINGLE_CARDINALITY_OVERRIDE_FIELDS.has(fieldId)) continue;
    const audit = authorityFields[fieldId];
    if (!audit || audit.status === "na") continue;

    const clientCandidates = audit.items.filter((item) => {
      if (item.userEdited || item.auditorOverriddenByUser) return false;
      if (item.status === "na" || item.isSuperseded || item.polarity === "exclude") return false;
      if (item.sourceRole !== "client" || !item.sourceMessageId) return false;
      return !item.flags.some(
        (f) =>
          f.startsWith("third_party_reference:") ||
          f.startsWith("check_negation:") ||
          f.startsWith("non_client_speaker:") ||
          f === "causal_schedule_conflict"
      );
    });

    const cleanNewestCandidates = clientCandidates.filter(
      (i) => !hasSafetyFlags(i.flags)
    );
    const pool =
      cleanNewestCandidates.length > 0 ? cleanNewestCandidates : clientCandidates;
    if (pool.length < 2 && clientCandidates.length < 2) continue;

    let maxTurnRank = Number.NEGATIVE_INFINITY;
    let maxTurnId = "";
    for (const item of pool) {
      const rank = turnRankById.get(item.sourceMessageId!) ?? -1;
      if (rank > maxTurnRank) {
        maxTurnRank = rank;
        maxTurnId = item.sourceMessageId!;
      }
    }
    if (!Number.isFinite(maxTurnRank) || !maxTurnId) continue;

    const latestItems = pool.filter(
      (item) => (turnRankById.get(item.sourceMessageId!) ?? -1) === maxTurnRank
    );
    const latestNormalizedValues = new Set(
      latestItems.map((i) => i.value.trim().toLowerCase())
    );

    const hasEarlierDistinct = clientCandidates.some((item) => {
      const rank = turnRankById.get(item.sourceMessageId!) ?? -1;
      return (
        rank < maxTurnRank &&
        !latestNormalizedValues.has(item.value.trim().toLowerCase())
      );
    });
    if (!hasEarlierDistinct) continue;

    const updatedItems = audit.items.map((item) => {
      if (item.userEdited || item.auditorOverriddenByUser) return item;
      if (item.sourceRole !== "client" || !item.sourceMessageId) return item;
      if (item.status === "na" || item.isSuperseded || item.polarity === "exclude") return item;
      if (
        item.flags.some(
          (f) =>
            f.startsWith("third_party_reference:") ||
            f.startsWith("check_negation:") ||
            f.startsWith("non_client_speaker:") ||
            f === "causal_schedule_conflict"
        )
      ) {
        return item;
      }
      const rank = turnRankById.get(item.sourceMessageId) ?? -1;
      if (
        rank < maxTurnRank &&
        !latestNormalizedValues.has(item.value.trim().toLowerCase())
      ) {
        return {
          ...item,
          preAuthorityStatus: item.preAuthorityStatus ?? item.status,
          status: "na" as const,
          isSuperseded: true,
          supersededByMessageId: maxTurnId,
        };
      }
      return item;
    });

    authorityFields[fieldId] = {
      fieldId,
      status: deriveFieldStatus(updatedItems),
      items: updatedItems,
    };
  }

  // Step 2b: Cross-turn capability reversal on core_features & pages_sections
  const scopeFieldIds: FieldId[] = ["core_features", "pages_sections"];
  const scopeEntries: Array<{
    fieldId: FieldId;
    item: VerifiedItem;
    turnRank: number;
    isNegated: boolean;
  }> = [];

  for (const fieldId of scopeFieldIds) {
    const audit = authorityFields[fieldId];
    if (!audit || audit.status === "na") continue;
    for (const item of audit.items) {
      if (item.userEdited || item.auditorOverriddenByUser) continue;
      if (item.status === "na" || item.isSuperseded) continue;
      if (item.sourceRole !== "client" || !item.sourceMessageId) continue;
      if (
        item.flags.some(
          (f) =>
            f.startsWith("third_party_reference:") ||
            f.startsWith("non_client_speaker:")
        )
      ) {
        continue;
      }
      const turnRank = turnRankById.get(item.sourceMessageId);
      if (turnRank === undefined) continue;
      const isNegated =
        item.polarity === "exclude" ||
        item.flags.some((f) => f.startsWith("check_negation:"));
      scopeEntries.push({ fieldId, item, turnRank, isNegated });
    }
  }

  const targetIdSet = new Set<string>();
  const supersededByMap = new Map<string, string>();
  for (const anchor of scopeEntries) {
    const cluster = scopeEntries.filter((e) =>
      itemsShareCapabilityTarget(anchor.item, e.item)
    );
    const hasPos = cluster.some((m) => !m.isNegated);
    const hasNeg = cluster.some((m) => m.isNegated);
    if (!hasPos || !hasNeg) continue;

    const maxRank = Math.max(...cluster.map((m) => m.turnRank));
    const latestOnCap = cluster.filter((m) => m.turnRank === maxRank);
    const latestAllPos = latestOnCap.every((m) => !m.isNegated);
    const latestAllNeg = latestOnCap.every((m) => m.isNegated);
    if (!latestAllPos && !latestAllNeg) continue;

    const supTurnId = latestOnCap[0].item.sourceMessageId!;
    for (const m of cluster) {
      if (m.turnRank < maxRank && m.isNegated !== latestOnCap[0].isNegated) {
        const key = `${m.fieldId}:${m.item.id}`;
        targetIdSet.add(key);
        supersededByMap.set(key, supTurnId);
      }
    }
  }

  if (targetIdSet.size > 0) {
    for (const fieldId of scopeFieldIds) {
      const audit = authorityFields[fieldId];
      let changed = false;
      const nextItems = audit.items.map((item) => {
        const key = `${fieldId}:${item.id}`;
        if (!targetIdSet.has(key)) return item;
        changed = true;
        return {
          ...item,
          preAuthorityStatus: item.preAuthorityStatus ?? item.status,
          status: "na" as const,
          isSuperseded: true,
          supersededByMessageId: supersededByMap.get(key),
        };
      });
      if (changed) {
        authorityFields[fieldId] = {
          fieldId,
          status: deriveFieldStatus(nextItems),
          items: nextItems,
        };
      }
    }
  }

  // Step 3: Re-run contradiction & capability conflict detection cleanly
  const finalFields = {} as Record<FieldId, FieldAudit>;
  for (const fieldId of FIELD_IDS) {
    const audit = authorityFields[fieldId];
    if (audit.status === "na") {
      finalFields[fieldId] = audit;
      continue;
    }
    const shouldCheckContradictions =
      mode === "hybrid" || FALLBACK_CONTRADICTION_FIELDS.has(fieldId);
    const contradictionChecked = shouldCheckContradictions
      ? detectContradictions(fieldId, audit.items)
      : audit.items;
    finalFields[fieldId] = {
      fieldId,
      status: deriveFieldStatus(contradictionChecked),
      items: contradictionChecked,
    };
  }

  return applyCapabilityContradictions(finalFields);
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

  const quarantinedRanges = findQuarantinedInjectionRanges(maskedText);
  const isThreadMode = Boolean(
    options?.thread?.isThread && options.thread.turns.length > 0
  );
  const projectOrigStart = (maskedStart: number, maskedEnd: number) => {
    const mappedMask = mapMaskedSpanToOriginal(
      maskedStart,
      maskedEnd,
      replacements,
      options?.distilledSegments ? undefined : originalText
    );
    return options?.distilledSegments
      ? mapDistilledSpanToOriginal(
          mappedMask.origStart,
          mappedMask.origEnd,
          options.distilledSegments,
          originalText
        )
      : mappedMask;
  };

  rawItems.forEach((raw, idx) => {
    let match =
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

    // In Hybrid thread mode, if an affirmative item matched an earlier non-client pitch
    // while the same exact verbatim span appears in a later clean client turn, attribute to the client turn.
    if (
      isThreadMode &&
      mode === "hybrid" &&
      raw.proposedStatus === "confirmed" &&
      raw.polarity === "include" &&
      typeof raw.expectedStart !== "number"
    ) {
      const initialOrig = projectOrigStart(match.start, match.end);
      const initialTurn = findTurnForOffset(
        initialOrig.origStart,
        options!.thread!.turns
      );
      if (initialTurn && initialTurn.role !== "client") {
        const allMatches = findAllQuoteMatchesInMaskedText(
          maskedText,
          raw.evidenceSpan
        );
        const clientAlt = allMatches.find((cand) => {
          if (cand.start <= match!.start) return false;
          const overlapsClaimed = claimedRanges.some(
            (r) => r.start < cand.end && cand.start < r.end
          );
          if (overlapsClaimed) return false;
          const candOrig = projectOrigStart(cand.start, cand.end);
          const candTurn = findTurnForOffset(
            candOrig.origStart,
            options!.thread!.turns
          );
          if (!candTurn || candTurn.role !== "client") return false;
          if (
            typeof candTurn.bodyStart === "number" &&
            candOrig.origEnd <= candTurn.bodyStart
          ) {
            return false;
          }
          const cs = sliceContextClauseWithOffsets(
            maskedText,
            cand.start,
            cand.end
          );
          if (cs.clause.trim().endsWith("?")) return false;
          if (
            overlapsQuarantinedRange(cand.start, cand.end, quarantinedRanges) ||
            findPromptInjectionMatches(cs.clause).length > 0 ||
            findThirdPartyMatches(cs.clause).length > 0 ||
            findDirectionalNegationMatches(cs.clause, cs.relStart, cs.relEnd)
              .length > 0
          ) {
            return false;
          }
          return true;
        });
        if (clientAlt) {
          match = clientAlt;
        }
      }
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

    if (
      overlapsQuarantinedRange(match.start, match.end, quarantinedRanges) ||
      findPromptInjectionMatches(contextClause).length > 0
    ) {
      return;
    }

    const { origStart, origEnd } = projectOrigStart(match.start, match.end);

    let resolvedTurn: MessageTurn | undefined;
    if (isThreadMode) {
      resolvedTurn = findTurnForOffset(origStart, options!.thread!.turns);
      if (
        resolvedTurn &&
        typeof resolvedTurn.bodyStart === "number" &&
        origEnd <= resolvedTurn.bodyStart
      ) {
        return;
      }
    }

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

    const hedgeHits = findHedgingConditionalMatches(contextClause);
    for (const hit of hedgeHits) {
      flags.push(`conditional_hedging:${hit}`);
    }

    const flagged = hasSafetyFlags(flags);
    const roleDedupePrefix = isThreadMode ? `${resolvedTurn?.role ?? "unknown"}::` : "";
    const dedupeKey = `${roleDedupePrefix}${normalizedVal}::${flagged ? "flagged" : "clean"}::${raw.polarity}`;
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
      !isThreadMode &&
      (mode === "hybrid" || FALLBACK_CONTRADICTION_FIELDS.has(fieldId));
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

  const governedFields = isThreadMode
    ? applyThreadGovernanceToFields(
        fields,
        options!.thread!.turns,
        mode
      )
    : applyCapabilityContradictions(fields);

  if (options?.scanHints && options.scanHints.length > 0) {
    return applyCausalAssetLaunchConflicts(
      originalText,
      maskedText,
      replacements,
      options.scanHints,
      governedFields,
      options
    );
  }
  return governedFields;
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

    const mappedCausal = mapMaskedSpanToOriginal(
      entry.hint.start,
      entry.hint.end,
      replacements,
      options?.distilledSegments ? undefined : originalText
    );
    const { origStart, origEnd } = options?.distilledSegments
      ? mapDistilledSpanToOriginal(
          mappedCausal.origStart,
          mappedCausal.origEnd,
          options.distilledSegments,
          originalText
        )
      : mappedCausal;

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
