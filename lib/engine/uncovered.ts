import {
  FIELD_IDS,
  type FieldAudit,
  type FieldId,
  type UncoveredSentence,
} from "@/lib/types/brief";
import { isSentencePeriodAt, type TextRange } from "@/lib/engine/verifier";

const PURE_GREETING_PREFIX =
  /^(?:hi|hello|hey|dear|good\s+(?:morning|afternoon|evening))\b/i;
const PURE_SIGNOFF_PREFIX =
  /^(?:thanks(?:\s+a\s+lot|\s+so\s+much|\s+in\s+advance)?|thank\s+you|best(?:\s+regards)?|kind\s+regards|warm\s+regards|regards|warmly|sincerely|cheers|talk\s+soon|looking\s+forward)\b/i;
const PROJECT_SIGNAL_WORDS =
  /\b(?:website|site|web|app|page|pages|section|sections|feature|features|design|budget|deadline|launch|due|deliver|copy|content|photos|images|screenshots|webflow|shopify|wordpress|next\.?js|vercel|cloudflare|figma|stripe|booking|form|revisions?|support|maintenance|cms|domain|hosting|seo|blog|need|want|build|create|looking\s+for)\b/i;

function isGreetingOrSignoffOnly(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (!trimmed) return true;
  if (PROJECT_SIGNAL_WORDS.test(trimmed)) return false;
  return (
    PURE_GREETING_PREFIX.test(trimmed) || PURE_SIGNOFF_PREFIX.test(trimmed)
  );
}

export function collectVerifiedOriginalRanges(
  fields: Record<FieldId, FieldAudit>
): TextRange[] {
  const ranges: TextRange[] = [];
  for (const fieldId of FIELD_IDS) {
    const audit = fields[fieldId];
    if (!audit || audit.status === "na") continue;
    for (const item of audit.items) {
      if (item.isSuperseded || item.status === "na") continue;
      if (item.origEnd > item.origStart) {
        ranges.push({ start: item.origStart, end: item.origEnd });
      }
    }
  }
  return ranges;
}

function iterRawSentences(text: string): Array<{ raw: string; index: number }> {
  const results: Array<{ raw: string; index: number }> = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\n") {
      if (i > start) {
        results.push({ raw: text.slice(start, i), index: start });
      }
      start = i + 1;
      continue;
    }
    const isTerminalPunct =
      ch === "!" ||
      ch === "?" ||
      (ch === "." && isSentencePeriodAt(text, i));
    if (isTerminalPunct) {
      results.push({ raw: text.slice(start, i + 1), index: start });
      start = i + 1;
    }
  }
  if (start < text.length) {
    results.push({ raw: text.slice(start), index: start });
  }
  return results;
}

/**
 * Inverted span check returning non-greeting sentences with >= minWords words
 * that do not overlap any verified highlight range in originalText.
 */
export function findUncoveredSentences(
  rawText: string,
  verifiedRanges: readonly TextRange[],
  minWords = 4
): UncoveredSentence[] {
  const uncovered: UncoveredSentence[] = [];

  for (const seg of iterRawSentences(rawText)) {
    const rawSegment = seg.raw;
    const lead = rawSegment.length - rawSegment.trimStart().length;
    const trimmed = rawSegment.trim();
    if (!trimmed) continue;

    const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
    if (wordCount < minWords) continue;
    if (isGreetingOrSignoffOnly(trimmed)) continue;

    const start = seg.index + lead;
    const end = start + trimmed.length;
    const overlaps = verifiedRanges.some(
      (range) => range.start < end && start < range.end
    );
    if (!overlaps) {
      uncovered.push({ text: trimmed, start, end });
    }
  }

  return uncovered;
}
