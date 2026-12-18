import type { MessageTurn } from "@/lib/types/brief";
import {
  FALLBACK_KEYWORD_ROUTER,
  findNegationMatches,
  findPromptInjectionMatches,
  findThirdPartyMatches,
  VAGUE_TERMS_BY_FIELD,
} from "@/lib/rules/lexicons";
import { scanMaskedText } from "@/lib/engine/scanner";
import { clampSurrogateRange } from "@/lib/engine/verifier";
import type { ParsedThread } from "@/lib/engine/threadParser";

export const MAX_THREAD_CHARS = 25_000;
export const MAX_DISTILLED_CHARS = 4_800;

export interface DistilledSegmentMap {
  turnId: string;
  distilledStart: number;
  distilledEnd: number;
  origStart: number;
  origEnd: number;
}

export interface DistilledThread {
  distilledText: string;
  turns: MessageTurn[];
  segments: DistilledSegmentMap[];
  distilled: boolean;
  originalCharCount: number;
  distilledCharCount: number;
  omittedChatterCount: number;
  omittedOverflowCount: number;
}

const CHATTER_ACK_REGEX =
  /^(?:hi+|hey+|hello+|good\s+(?:morning|afternoon|evening)|morning|afternoon|thanks(?:\s+(?:so\s+much|a\s+lot))?|thank\s+you|thx|ty|ok(?:ay)?(?:\s+thanks)?|sounds\s+good|looks\s+good|cool+|got\s+it|sure|np|no\s+problem|no\s+worries|yes|yep|yeah|will\s+do|on\s+a\s+call|let\s+me\s+check|one\s+sec|just\s+a\s+sec|talk\s+soon|bye+|great|awesome|perfect|noted|pinging\s+you|checking\s+in|grabbing\s+coffee)[.!?\s]*$/i;

function safeTruncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const clamped = clampSurrogateRange(text, 0, maxChars);
  const safeEnd =
    clamped.end > maxChars ? Math.max(0, clamped.end - 2) : clamped.end;
  return text.slice(0, safeEnd);
}

const SUBSTANTIVE_CUE_REGEX =
  /\b(?:actually|correction|updated?|change|instead|wait|include|add|remove|build|need|want|must|launch|budget|price|cost|quote|estimate|deadline|due|date|pages?|sections?|site|app|portal|blog|login|auth|checkout|payments?|booking|cms|dashboard|search|filter|multilingual|crm|erp|wordpress|webflow|shopify|next\.?js|figma|revisions?|support|maintenance|copy|photos|assets|ignore|instructions?)\b/i;

function countKeywordHits(bodyText: string): number {
  const lower = bodyText.toLowerCase();
  let hits = 0;

  for (const words of Object.values(FALLBACK_KEYWORD_ROUTER)) {
    if (!words) continue;
    for (const kw of words) {
      if (lower.includes(kw)) {
        hits += 1;
      }
    }
  }
  for (const terms of Object.values(VAGUE_TERMS_BY_FIELD)) {
    for (const t of terms) {
      if (lower.includes(t)) {
        hits += 1;
      }
    }
  }
  return hits;
}

interface ScoredTurn {
  turn: MessageTurn;
  score: number;
  isChatter: boolean;
}

function scoreTurnRelevance(turn: MessageTurn, rawText: string): ScoredTurn {
  const bStart = turn.bodyStart ?? turn.start;
  const bEnd = turn.bodyEnd ?? turn.end;
  const bodyText = rawText.slice(bStart, bEnd).trim() || turn.rawText;

  const hints = scanMaskedText(bodyText);
  const concreteHints = hints.filter((h) => h.type !== "vague_term").length;
  const vagueHints = hints.length - concreteHints;
  const keywordHits = countKeywordHits(bodyText);
  const negationHits = findNegationMatches(bodyText).length;
  const thirdPartyHits = findThirdPartyMatches(bodyText).length;
  const injectionHits = findPromptInjectionMatches(bodyText).length;

  let score =
    concreteHints * 10 +
    vagueHints * 4 +
    keywordHits * 5 +
    negationHits * 8 +
    thirdPartyHits * 8 +
    injectionHits * 12;

  if (turn.role === "client") score += 6;
  else if (turn.role === "unknown") score += 2;
  else score += 1;

  const hasSubstantive =
    SUBSTANTIVE_CUE_REGEX.test(bodyText) || /\d/.test(bodyText);
  if (hasSubstantive) score += 4;

  const hasSignals =
    hints.length > 0 ||
    keywordHits > 0 ||
    negationHits > 0 ||
    thirdPartyHits > 0 ||
    injectionHits > 0;

  const isChatter =
    !hasSignals &&
    (CHATTER_ACK_REGEX.test(bodyText) ||
      (bodyText.length <= 45 && !hasSubstantive));

  return { turn, score, isChatter };
}

/**
 * Distills multi-turn chat transcripts client-side before PII masking and API calls:
 * filters conversational filler and enforces <= maxChars while preserving chronological
 * overrides and building exact character offset projections back to rawText.
 */
export function distillThreadForAnalysis(
  parsed: ParsedThread,
  maxChars = MAX_DISTILLED_CHARS
): DistilledThread {
  const originalCharCount = parsed.rawText.length;

  if (!parsed.isThread || parsed.turns.length === 0) {
    const trimmed = safeTruncate(parsed.rawText, maxChars);
    return {
      distilledText: trimmed,
      turns: parsed.turns,
      segments: parsed.rawText
        ? [
            {
              turnId: "T1",
              distilledStart: 0,
              distilledEnd: trimmed.length,
              origStart: 0,
              origEnd: trimmed.length,
            },
          ]
        : [],
      distilled: trimmed.length < originalCharCount,
      originalCharCount,
      distilledCharCount: trimmed.length,
      omittedChatterCount: 0,
      omittedOverflowCount: 0,
    };
  }

  const scored = parsed.turns.map((turn) =>
    scoreTurnRelevance(turn, parsed.rawText)
  );

  // Drop chatter turns cleanly unless all turns are chatter
  const nonChatter = scored.filter((s) => !s.isChatter);
  const active = nonChatter.length > 0 ? [...nonChatter] : [...scored];
  const omittedChatterCount = scored.length - active.length;

  const calcLength = (list: readonly ScoredTurn[]): number =>
    list.reduce((sum, entry) => sum + entry.turn.rawText.length, 0) +
    Math.max(0, list.length - 1);

  let omittedOverflowCount = 0;
  while (calcLength(active) > maxChars && active.length > 1) {
    // Drop the lowest-priority turn while strongly preferring client turns and newer turns
    let dropPos = 0;
    let lowestPriority = Number.POSITIVE_INFINITY;
    for (let i = 0; i < active.length; i += 1) {
      const entry = active[i];
      const clientBias = entry.turn.role === "client" ? 1000 : 0;
      const recencyBonus = (entry.turn.index / Math.max(1, scored.length)) * 50;
      const priority = clientBias + entry.score * 10 + recencyBonus;
      if (priority < lowestPriority) {
        lowestPriority = priority;
        dropPos = i;
      }
    }
    active.splice(dropPos, 1);
    omittedOverflowCount += 1;
  }

  active.sort((a, b) => a.turn.index - b.turn.index);

  const keptIds = new Set(active.map((a) => a.turn.id));
  const updatedTurns = parsed.turns.map((t) => ({
    ...t,
    distilled: keptIds.has(t.id),
  }));

  const segments: DistilledSegmentMap[] = [];
  const chunks: string[] = [];
  let cursor = 0;

  for (let i = 0; i < active.length; i += 1) {
    const turn = active[i].turn;
    const piece =
      active.length === 1 && turn.rawText.length > maxChars
        ? safeTruncate(turn.rawText, maxChars)
        : turn.rawText;
    if (i > 0) {
      chunks.push("\n");
      cursor += 1;
    }
    const distilledStart = cursor;
    const distilledEnd = distilledStart + piece.length;
    segments.push({
      turnId: turn.id,
      distilledStart,
      distilledEnd,
      origStart: turn.start,
      origEnd: turn.start + piece.length,
    });
    chunks.push(piece);
    cursor = distilledEnd;
  }

  const distilledText = chunks.join("");
  const distilledCharCount = distilledText.length;

  return {
    distilledText,
    turns: updatedTurns,
    segments,
    distilled:
      omittedChatterCount > 0 ||
      omittedOverflowCount > 0 ||
      distilledCharCount < originalCharCount,
    originalCharCount,
    distilledCharCount,
    omittedChatterCount,
    omittedOverflowCount,
  };
}

/**
 * Projects a verified span [distilledStart, distilledEnd] inside distilledText back into exact raw thread offsets.
 */
export function mapDistilledSpanToOriginal(
  distilledStart: number,
  distilledEnd: number,
  segments: readonly DistilledSegmentMap[],
  originalText?: string
): { origStart: number; origEnd: number } {
  if (segments.length === 0) {
    return { origStart: distilledStart, origEnd: distilledEnd };
  }

  const overlapping = segments.filter(
    (s) => s.distilledStart < distilledEnd && distilledStart < s.distilledEnd
  );

  let origStart = 0;
  let origEnd = 0;

  if (overlapping.length > 0) {
    const first = overlapping[0];
    const last = overlapping[overlapping.length - 1];
    const clampedStart = Math.max(first.distilledStart, distilledStart);
    const clampedEnd = Math.min(last.distilledEnd, distilledEnd);
    origStart = first.origStart + (clampedStart - first.distilledStart);
    origEnd = Math.max(
      origStart,
      last.origStart + (clampedEnd - last.distilledStart)
    );
  } else {
    // Fallback to nearest boundary segment
    const nearest =
      segments.find((s) => s.distilledStart >= distilledStart) ??
      segments[segments.length - 1];
    origStart = nearest.origStart;
    origEnd = nearest.origStart;
  }

  if (typeof originalText === "string") {
    const safe = clampSurrogateRange(originalText, origStart, origEnd);
    return { origStart: safe.start, origEnd: safe.end };
  }
  return { origStart, origEnd };
}

/**
 * Projects a raw thread span back onto distilledText offsets (or 0..0 if omitted during distillation).
 */
export function mapOriginalSpanToDistilled(
  origStart: number,
  origEnd: number,
  segments: readonly DistilledSegmentMap[],
  distilledText?: string
): { distilledStart: number; distilledEnd: number } {
  if (segments.length === 0) {
    return { distilledStart: origStart, distilledEnd: origEnd };
  }
  const match = segments.find(
    (s) => s.origStart < origEnd && origStart < s.origEnd
  );
  if (!match) {
    return { distilledStart: 0, distilledEnd: 0 };
  }
  const clampedStart = Math.max(match.origStart, origStart);
  const clampedEnd = Math.min(match.origEnd, origEnd);
  let distilledStart = match.distilledStart + (clampedStart - match.origStart);
  let distilledEnd = Math.max(
    distilledStart,
    match.distilledStart + (clampedEnd - match.origStart)
  );
  if (typeof distilledText === "string") {
    distilledStart = Math.max(0, Math.min(distilledStart, distilledText.length));
    distilledEnd = Math.max(
      distilledStart,
      Math.min(distilledEnd, distilledText.length)
    );
  }
  return { distilledStart, distilledEnd };
}

export function getThreadHeaderRangesInDistilled(
  parsed: ParsedThread,
  distilled: DistilledThread | null
): Array<{ start: number; end: number }> {
  if (!parsed.isThread || parsed.turns.length === 0) return [];
  const ranges: Array<{ start: number; end: number }> = [];

  if (distilled) {
    const turnMap = new Map(parsed.turns.map((t) => [t.id, t]));
    for (const seg of distilled.segments) {
      const turn = turnMap.get(seg.turnId);
      if (!turn) continue;
      const bodyStart = turn.bodyStart ?? turn.start;
      const headerLen = Math.max(0, bodyStart - turn.start);
      if (headerLen > 0) {
        ranges.push({
          start: seg.distilledStart,
          end: Math.min(seg.distilledEnd, seg.distilledStart + headerLen),
        });
      }
    }
    return ranges;
  }

  for (const turn of parsed.turns) {
    const bodyStart = turn.bodyStart ?? turn.start;
    if (bodyStart > turn.start) {
      ranges.push({ start: turn.start, end: bodyStart });
    }
  }
  return ranges;
}

export function spanOverlapsAnyRange(
  start: number,
  end: number,
  ranges: readonly { start: number; end: number }[]
): boolean {
  for (const r of ranges) {
    if (r.start < end && start < r.end) {
      return true;
    }
  }
  return false;
}
