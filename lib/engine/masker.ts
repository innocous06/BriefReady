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

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_PROTOCOL_REGEX = /https?:\/\/[^\s<>"')\]}]+/gi;
const URL_WWW_REGEX =
  /\bwww\.[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s<>"')\]}]*)?/gi;
const URL_SHORTLINK_REGEX =
  /\b(?:wa\.me|t\.me|bit\.ly|tinyurl\.com|loom\.com|youtu\.be)\/[^\s<>"')\]}]+/gi;

const PHONE_PAREN_REGEX =
  /(?<![\w$\u20B9\u20AC\u00A3])(?:\+\d{1,3}[\s.-]?)?\(\d{2,4}\)[\s.-]?\d{3,4}[\s.-]?\d{3,4}(?!\d)/g;
const PHONE_INTL_SEP_REGEX =
  /(?<![\w$\u20B9\u20AC\u00A3])\+\d{1,3}(?:[\s.-]?\d{2,5}){2,4}(?!\d)/g;
const PHONE_INTL_COMPACT_REGEX =
  /(?<![\w$\u20B9\u20AC\u00A3])\+\d{8,15}(?!\d)/g;
const PHONE_3_3_4_REGEX =
  /(?<![\w$\u20B9\u20AC\u00A3./-])\d{3}[\s.-]\d{3}[\s.-]\d{4}(?![\w/-]|\.\d)/g;
const PHONE_DOMESTIC_LOCAL_REGEX =
  /(?<![\w$\u20B9\u20AC\u00A3./-])(?:0\d{3,4}[\s.-]\d{6,7}|0\d{2,4}[\s.-]\d{3,4}[\s.-]\d{3,4}|[6-9]\d{4}[\s.-]\d{5})(?![\w/-]|\.\d)/g;

const DATE_LIKE_REGEX =
  /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})$/;

function stripTrailingUrlPunctuation(url: string): string {
  return url.replace(/[.,;:!?]+$/, "");
}

function isLikelyPhone(candidate: string, input: string, start: number): boolean {
  if (DATE_LIKE_REGEX.test(candidate)) {
    return false;
  }
  if (start > 0 && /[$\u20AC\u00A3\u20B9]/.test(input[start - 1])) {
    return false;
  }
  const digits = candidate.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

function collectRegexMatches(
  input: string,
  regex: RegExp,
  type: "EMAIL" | "PHONE" | "URL",
  priority: number,
  cleanFn?: (val: string) => string,
  validateFn?: (val: string, start: number) => boolean
): RawMatch[] {
  const results: RawMatch[] = [];
  const re = new RegExp(regex.source, regex.flags);
  let match: RegExpExecArray | null;
  while ((match = re.exec(input)) !== null) {
    const raw = match[0];
    const cleaned = cleanFn ? cleanFn(raw) : raw;
    if (!cleaned) continue;
    const origStart = match.index;
    const origEnd = origStart + cleaned.length;
    if (splitsSurrogate(input, origStart, origEnd)) continue;
    if (validateFn && !validateFn(cleaned, origStart)) continue;
    results.push({ type, original: cleaned, origStart, origEnd, priority });
  }
  return results;
}

export function maskPII(input: string): {
  maskedText: string;
  replacements: OffsetReplacement[];
} {
  const candidates: RawMatch[] = [
    ...collectRegexMatches(input, EMAIL_REGEX, "EMAIL", 3),
    ...collectRegexMatches(
      input,
      URL_PROTOCOL_REGEX,
      "URL",
      2,
      stripTrailingUrlPunctuation
    ),
    ...collectRegexMatches(
      input,
      URL_WWW_REGEX,
      "URL",
      2,
      stripTrailingUrlPunctuation
    ),
    ...collectRegexMatches(
      input,
      URL_SHORTLINK_REGEX,
      "URL",
      2,
      stripTrailingUrlPunctuation
    ),
    ...collectRegexMatches(
      input,
      PHONE_PAREN_REGEX,
      "PHONE",
      1,
      undefined,
      (val, start) => isLikelyPhone(val, input, start)
    ),
    ...collectRegexMatches(
      input,
      PHONE_INTL_SEP_REGEX,
      "PHONE",
      1,
      undefined,
      (val, start) => isLikelyPhone(val, input, start)
    ),
    ...collectRegexMatches(
      input,
      PHONE_INTL_COMPACT_REGEX,
      "PHONE",
      1,
      undefined,
      (val, start) => isLikelyPhone(val, input, start)
    ),
    ...collectRegexMatches(
      input,
      PHONE_3_3_4_REGEX,
      "PHONE",
      1,
      undefined,
      (val, start) => isLikelyPhone(val, input, start)
    ),
    ...collectRegexMatches(
      input,
      PHONE_DOMESTIC_LOCAL_REGEX,
      "PHONE",
      1,
      undefined,
      (val, start) => isLikelyPhone(val, input, start)
    ),
  ];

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

function mapSingleMaskedOffset(
  pos: number,
  isEnd: boolean,
  replacements: readonly OffsetReplacement[]
): number {
  let delta = 0;
  for (const r of replacements) {
    if (pos < r.maskedStart) {
      return Math.max(0, pos - delta);
    }
    if (pos === r.maskedStart) {
      return isEnd ? r.origStart : r.origStart;
    }
    if (pos < r.maskedEnd) {
      return isEnd ? r.origEnd : r.origStart;
    }
    delta += r.maskedEnd - r.maskedStart - (r.origEnd - r.origStart);
    if (pos === r.maskedEnd) {
      return r.origEnd;
    }
  }
  return Math.max(0, pos - delta);
}

export function mapMaskedSpanToOriginal(
  maskedStart: number,
  maskedEnd: number,
  replacements: readonly OffsetReplacement[],
  originalText?: string
): { origStart: number; origEnd: number } {
  const origStart = mapSingleMaskedOffset(maskedStart, false, replacements);
  const origEnd = Math.max(
    origStart,
    mapSingleMaskedOffset(maskedEnd, true, replacements)
  );
  if (typeof originalText === "string") {
    const safe = clampSurrogateRange(originalText, origStart, origEnd);
    return { origStart: safe.start, origEnd: safe.end };
  }
  return { origStart, origEnd };
}

function mapSingleOriginalOffset(
  origPos: number,
  isEnd: boolean,
  replacements: readonly OffsetReplacement[]
): number {
  let delta = 0;
  for (const r of replacements) {
    if (origPos < r.origStart) {
      return Math.max(0, origPos + delta);
    }
    if (origPos === r.origStart) {
      return r.maskedStart;
    }
    if (origPos < r.origEnd) {
      return isEnd ? r.maskedEnd : r.maskedStart;
    }
    delta += r.maskedEnd - r.maskedStart - (r.origEnd - r.origStart);
    if (origPos === r.origEnd) {
      return r.maskedEnd;
    }
  }
  return Math.max(0, origPos + delta);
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
  let maskedStart = mapSingleOriginalOffset(origStart, false, replacements);
  let maskedEnd = Math.max(
    maskedStart,
    mapSingleOriginalOffset(origEnd, true, replacements)
  );
  if (typeof maskedText === "string") {
    maskedStart = Math.max(0, Math.min(maskedStart, maskedText.length));
    maskedEnd = Math.max(maskedStart, Math.min(maskedEnd, maskedText.length));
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
