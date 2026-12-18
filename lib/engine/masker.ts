import type { OffsetReplacement } from "@/lib/types/brief";
import { clampSurrogateRange, splitsSurrogate } from "@/lib/engine/verifier";

export { splitsSurrogate };

interface RawMatch {
  type: "EMAIL" | "PHONE" | "URL";
  original: string;
  origStart: number;
  origEnd: number;
  priority: number;
}

interface PiiRule {
  regex: RegExp;
  type: "EMAIL" | "PHONE" | "URL";
  priority: number;
  stripPunct?: boolean;
  isPhone?: boolean;
}

const DATE_LIKE_REGEX =
  /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})$/;

const PII_RULES: readonly PiiRule[] = [
  {
    regex: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    type: "EMAIL",
    priority: 3,
  },
  { regex: /https?:\/\/[^\s<>"')\]}]+/gi, type: "URL", priority: 2, stripPunct: true },
  {
    regex: /\bwww\.[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s<>"')\]}]*)?/gi,
    type: "URL",
    priority: 2,
    stripPunct: true,
  },
  {
    regex: /\b(?:wa\.me|t\.me|bit\.ly|tinyurl\.com|loom\.com|youtu\.be)\/[^\s<>"')\]}]+/gi,
    type: "URL",
    priority: 2,
    stripPunct: true,
  },
  {
    regex: /(?<![\w$\u20B9\u20AC\u00A3])(?:\+\d{1,3}[\s.-]?)?\(\d{2,4}\)[\s.-]?\d{3,4}[\s.-]?\d{3,4}(?!\d)/g,
    type: "PHONE",
    priority: 1,
    isPhone: true,
  },
  {
    regex: /(?<![\w$\u20B9\u20AC\u00A3])\+\d{1,3}(?:[\s.-]?\d{2,5}){2,4}(?!\d)/g,
    type: "PHONE",
    priority: 1,
    isPhone: true,
  },
  { regex: /(?<![\w$\u20B9\u20AC\u00A3])\+\d{8,15}(?!\d)/g, type: "PHONE", priority: 1, isPhone: true },
  {
    regex: /(?<![\w$\u20B9\u20AC\u00A3./-])\d{3}[\s.-]\d{3}[\s.-]\d{4}(?![\w/-]|\.\d)/g,
    type: "PHONE",
    priority: 1,
    isPhone: true,
  },
  {
    regex: /(?<![\w$\u20B9\u20AC\u00A3./-])(?:0\d{3,4}[\s.-]\d{6,7}|0\d{2,4}[\s.-]\d{3,4}[\s.-]\d{3,4}|[6-9]\d{4}[\s.-]\d{5})(?![\w/-]|\.\d)/g,
    type: "PHONE",
    priority: 1,
    isPhone: true,
  },
];

function isLikelyPhone(candidate: string, input: string, start: number): boolean {
  if (DATE_LIKE_REGEX.test(candidate)) return false;
  if (start > 0 && /[$\u20AC\u00A3\u20B9]/.test(input[start - 1])) return false;
  const digits = candidate.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

function collectRuleMatches(input: string, rule: PiiRule): RawMatch[] {
  const results: RawMatch[] = [];
  rule.regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = rule.regex.exec(input)) !== null) {
    const cleaned = rule.stripPunct
      ? match[0].replace(/[.,;:!?]+$/, "")
      : match[0];
    if (!cleaned) continue;
    const origStart = match.index;
    const origEnd = origStart + cleaned.length;
    if (splitsSurrogate(input, origStart, origEnd)) continue;
    if (rule.isPhone && !isLikelyPhone(cleaned, input, origStart)) continue;
    results.push({
      type: rule.type,
      original: cleaned,
      origStart,
      origEnd,
      priority: rule.priority,
    });
  }
  return results;
}

export function maskPII(input: string): {
  maskedText: string;
  replacements: OffsetReplacement[];
} {
  const candidates = PII_RULES.flatMap((rule) => collectRuleMatches(input, rule));

  candidates.sort((a, b) => {
    if (a.origStart !== b.origStart) return a.origStart - b.origStart;
    if (a.priority !== b.priority) return b.priority - a.priority;
    return b.origEnd - a.origEnd;
  });

  const accepted: RawMatch[] = [];
  let cursor = 0;
  for (const c of candidates) {
    if (c.origStart < cursor) continue;
    accepted.push(c);
    cursor = c.origEnd;
  }

  const counters: Record<"EMAIL" | "PHONE" | "URL", number> = {
    EMAIL: 0,
    PHONE: 0,
    URL: 0,
  };

  let maskedText = "";
  let origCursor = 0;
  const replacements: OffsetReplacement[] = [];

  for (const match of accepted) {
    if (match.origStart > origCursor) {
      maskedText += input.slice(origCursor, match.origStart);
    }
    counters[match.type] += 1;
    const token = `[${match.type}_${counters[match.type]}]`;
    const maskedStart = maskedText.length;
    maskedText += token;
    const maskedEnd = maskedText.length;

    replacements.push({
      token,
      type: match.type,
      original: match.original,
      origStart: match.origStart,
      origEnd: match.origEnd,
      maskedStart,
      maskedEnd,
    });

    origCursor = match.origEnd;
  }

  if (origCursor < input.length) {
    maskedText += input.slice(origCursor);
  }

  return { maskedText, replacements };
}

function mapSingleOffset(
  pos: number,
  isEnd: boolean,
  direction: "maskedToOrig" | "origToMasked",
  replacements: readonly OffsetReplacement[]
): number {
  let delta = 0;
  const toOrig = direction === "maskedToOrig";
  for (const r of replacements) {
    const srcStart = toOrig ? r.maskedStart : r.origStart;
    const srcEnd = toOrig ? r.maskedEnd : r.origEnd;
    const dstStart = toOrig ? r.origStart : r.maskedStart;
    const dstEnd = toOrig ? r.origEnd : r.maskedEnd;

    if (pos < srcStart) return Math.max(0, pos + delta);
    if (pos === srcStart) return dstStart;
    if (pos < srcEnd) return isEnd ? dstEnd : dstStart;
    delta += dstEnd - dstStart - (srcEnd - srcStart);
    if (pos === srcEnd) return dstEnd;
  }
  return Math.max(0, pos + delta);
}

export function mapMaskedSpanToOriginal(
  maskedStart: number,
  maskedEnd: number,
  replacements: readonly OffsetReplacement[],
  originalText?: string
): { origStart: number; origEnd: number } {
  const origStart = mapSingleOffset(maskedStart, false, "maskedToOrig", replacements);
  const origEnd = Math.max(
    origStart,
    mapSingleOffset(maskedEnd, true, "maskedToOrig", replacements)
  );
  if (typeof originalText === "string") {
    const safe = clampSurrogateRange(originalText, origStart, origEnd);
    return { origStart: safe.start, origEnd: safe.end };
  }
  return { origStart, origEnd };
}

/**
 * Projects a raw character span from `originalText` back onto `maskedText` offsets.
 */
export function mapOriginalSpanToMasked(
  origStart: number,
  origEnd: number,
  replacements: readonly OffsetReplacement[],
  maskedText?: string
): { maskedStart: number; maskedEnd: number } {
  const maskedStart = mapSingleOffset(origStart, false, "origToMasked", replacements);
  const maskedEnd = Math.max(
    maskedStart,
    mapSingleOffset(origEnd, true, "origToMasked", replacements)
  );
  if (typeof maskedText === "string") {
    const safe = clampSurrogateRange(maskedText, maskedStart, maskedEnd);
    return { maskedStart: safe.start, maskedEnd: safe.end };
  }
  return { maskedStart, maskedEnd };
}

export function unmaskText(
  text: string,
  replacements: readonly OffsetReplacement[]
): string {
  let out = text;
  for (const r of replacements) {
    if (out.includes(r.token)) {
      out = out.split(r.token).join(r.original);
    }
  }
  return out;
}
