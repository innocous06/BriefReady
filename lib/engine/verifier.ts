export interface TextRange {
  start: number;
  end: number;
}

export interface QuoteMatch {
  start: number;
  end: number;
  matchedText: string;
}

export const CHAR_MAP: Readonly<Record<string, string>> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201A": "'",
  "\u201B": "'",
  "\u2032": "'",
  "\u02BC": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u201E": '"',
  "\u201F": '"',
  "\u2033": '"',
  "\u2010": "-",
  "\u2011": "-",
  "\u2012": "-",
  "\u2013": "-",
  "\u2014": "-",
  "\u2015": "-",
  "\u2212": "-",
  "\u2026": "...",
  "\u00A0": " ",
  "\u2002": " ",
  "\u2003": " ",
  "\u2007": " ",
  "\u2009": " ",
  "\u200A": " ",
  "\u202F": " ",
  "\u3000": " ",
  "\u200B": "",
  "\u200C": "",
  "\u200D": "",
  "\uFEFF": "",
};

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function isSurrogateSplitBoundary(text: string, pos: number): boolean {
  return (
    pos > 0 &&
    pos < text.length &&
    isHighSurrogate(text.charCodeAt(pos - 1)) &&
    isLowSurrogate(text.charCodeAt(pos))
  );
}

/** Returns true when slicing text[start..end] would cut a UTF-16 surrogate pair in half. */
export function splitsSurrogate(
  text: string,
  start: number,
  end: number
): boolean {
  if (start < 0 || end < start || end > text.length) {
    return true;
  }
  return (
    isSurrogateSplitBoundary(text, start) ||
    isSurrogateSplitBoundary(text, end)
  );
}

export function clampSurrogateRange(
  text: string,
  start: number,
  end: number
): TextRange {
  let safeStart = Math.max(0, Math.min(start, text.length));
  let safeEnd = Math.max(safeStart, Math.min(end, text.length));

  if (isSurrogateSplitBoundary(text, safeStart)) {
    safeStart -= 1;
  }
  if (isSurrogateSplitBoundary(text, safeEnd)) {
    safeEnd += 1;
  }
  return {
    start: Math.max(0, safeStart),
    end: Math.min(text.length, Math.max(safeStart, safeEnd)),
  };
}

export interface NormalizedTextMap {
  normalized: string;
  /** Parallel map: normalized char index -> raw char start offset in source. */
  map: number[];
  /** Parallel map: normalized char index -> raw char exclusive end offset in source. */
  rawEndMap: number[];
}

export function normalizeWithMap(raw: string): NormalizedTextMap {
  let normalized = "";
  const map: number[] = [];
  const rawEndMap: number[] = [];

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const mapped = CHAR_MAP[ch] ?? ch;
    for (let j = 0; j < mapped.length; j += 1) {
      normalized += mapped[j];
      map.push(i);
      rawEndMap.push(i + 1);
    }
  }

  return { normalized, map, rawEndMap };
}

export function normalizeUnicodeText(text: string): string {
  return normalizeWithMap(text).normalized;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function rangesOverlap(a: TextRange, b: TextRange): boolean {
  return a.start < b.end && b.start < a.end;
}

function findRawExactMatches(
  haystack: string,
  needle: string,
  caseSensitive: boolean
): QuoteMatch[] {
  const trimmed = needle.trim();
  if (!trimmed) return [];

  if (caseSensitive) {
    const matches: QuoteMatch[] = [];
    let from = 0;
    while (from <= haystack.length - trimmed.length) {
      const idx = haystack.indexOf(trimmed, from);
      if (idx === -1) break;
      const start = idx;
      const end = idx + trimmed.length;
      if (!splitsSurrogate(haystack, start, end)) {
        matches.push({
          start,
          end,
          matchedText: haystack.slice(start, end),
        });
      }
      from = idx + 1;
    }
    return matches;
  }

  const re = new RegExp(escapeRegex(trimmed), "gi");
  const matches: QuoteMatch[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(haystack)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (!splitsSurrogate(haystack, start, end)) {
      matches.push({
        start,
        end,
        matchedText: haystack.slice(start, end),
      });
    }
    if (match[0].length === 0) re.lastIndex += 1;
  }
  return matches;
}

function findNormalizedExactMatches(
  rawHaystack: string,
  needle: string,
  caseSensitive: boolean
): QuoteMatch[] {
  const normNeedle = normalizeUnicodeText(needle).trim();
  if (!normNeedle) return [];

  const { normalized, map, rawEndMap } = normalizeWithMap(rawHaystack);
  const matches: QuoteMatch[] = [];
  const pushProjected = (normStart: number, normEnd: number) => {
    if (normEnd <= normStart || normStart < 0 || normEnd > normalized.length) {
      return;
    }
    // Reject partial matches inside an expanded multi-char fold (e.g. 1 dot inside single-char ellipsis)
    if (normStart > 0 && map[normStart] === map[normStart - 1]) {
      return;
    }
    if (
      normEnd < normalized.length &&
      map[normEnd] === map[normEnd - 1]
    ) {
      return;
    }
    const rawStart = map[normStart];
    const rawEnd = rawEndMap[normEnd - 1];
    if (splitsSurrogate(rawHaystack, rawStart, rawEnd)) {
      return;
    }
    matches.push({
      start: rawStart,
      end: rawEnd,
      matchedText: rawHaystack.slice(rawStart, rawEnd),
    });
  };

  if (caseSensitive) {
    let from = 0;
    while (from <= normalized.length - normNeedle.length) {
      const idx = normalized.indexOf(normNeedle, from);
      if (idx === -1) break;
      pushProjected(idx, idx + normNeedle.length);
      from = idx + 1;
    }
    return matches;
  }

  const re = new RegExp(escapeRegex(normNeedle), "gi");
  let match: RegExpExecArray | null;
  while ((match = re.exec(normalized)) !== null) {
    pushProjected(match.index, match.index + match[0].length);
    if (match[0].length === 0) re.lastIndex += 1;
  }
  return matches;
}

export function findAllQuoteMatchesInMaskedText(
  maskedText: string,
  evidenceSpan: string
): QuoteMatch[] {
  let matches = findRawExactMatches(maskedText, evidenceSpan, true);
  if (matches.length === 0) {
    matches = findNormalizedExactMatches(maskedText, evidenceSpan, true);
  }
  if (matches.length === 0) {
    matches = findRawExactMatches(maskedText, evidenceSpan, false);
  }
  if (matches.length === 0) {
    matches = findNormalizedExactMatches(maskedText, evidenceSpan, false);
  }
  return matches;
}

export function verifyQuoteInMaskedText(
  maskedText: string,
  evidenceSpan: string,
  claimedRanges: readonly TextRange[] = []
): QuoteMatch | null {
  const matches = findAllQuoteMatchesInMaskedText(maskedText, evidenceSpan);
  if (matches.length === 0) {
    return null;
  }

  const unclaimed = matches.find(
    (m) => !claimedRanges.some((claimed) => rangesOverlap(m, claimed))
  );
  return unclaimed ?? matches[0];
}

function isSentencePeriodAt(text: string, dotIndex: number): boolean {
  const prev = dotIndex > 0 ? text[dotIndex - 1] : "";
  const next = dotIndex + 1 < text.length ? text[dotIndex + 1] : "";

  if (/\d/.test(prev) && /\d/.test(next)) {
    return false;
  }
  if (/[a-zA-Z0-9]/.test(prev) && /[a-zA-Z0-9]/.test(next)) {
    return false;
  }
  const before = text.slice(Math.max(0, dotIndex - 4), dotIndex + 1).toLowerCase();
  if (
    before.endsWith("e.g.") ||
    before.endsWith("i.e.") ||
    before.endsWith("etc.") ||
    before.endsWith("vs.")
  ) {
    return false;
  }
  return next === "" || /[\s\r\n"'()[\]]/.test(next);
}

export interface ContextClauseSlice {
  clause: string;
  clauseStart: number;
  clauseEnd: number;
  relStart: number;
  relEnd: number;
}

export function sliceContextClauseWithOffsets(
  maskedText: string,
  start: number,
  end: number
): ContextClauseSlice {
  const clamped = clampSurrogateRange(maskedText, start, end);
  const safeStart = clamped.start;
  const safeEnd = clamped.end;

  let left = safeStart;
  while (left > 0) {
    const ch = maskedText[left - 1];
    if (ch === "\n" || ch === "\r" || ch === ";" || ch === "!" || ch === "?") {
      break;
    }
    if (ch === "." && isSentencePeriodAt(maskedText, left - 1)) {
      break;
    }
    left -= 1;
  }

  let right = safeEnd;
  while (right < maskedText.length) {
    const ch = maskedText[right];
    if (ch === "\n" || ch === "\r" || ch === ";" || ch === "!" || ch === "?") {
      break;
    }
    if (ch === "." && isSentencePeriodAt(maskedText, right)) {
      right += 1;
      break;
    }
    right += 1;
  }

  const rawSlice = maskedText.slice(left, right);
  const leadingTrim = rawSlice.length - rawSlice.trimStart().length;
  const trailingTrim = rawSlice.length - rawSlice.trimEnd().length;
  const clauseStart = left + leadingTrim;
  const clauseEnd = Math.max(clauseStart, right - trailingTrim);

  return {
    clause: maskedText.slice(clauseStart, clauseEnd),
    clauseStart,
    clauseEnd,
    relStart: Math.max(0, safeStart - clauseStart),
    relEnd: Math.max(0, safeEnd - clauseStart),
  };
}

export function sliceContextClause(
  maskedText: string,
  start: number,
  end: number
): string {
  return sliceContextClauseWithOffsets(maskedText, start, end).clause;
}

const CITATION_STOPWORDS = new Set([
  "a",
  "all",
  "am",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "been",
  "being",
  "but",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "for",
  "from",
  "had",
  "has",
  "have",
  "he",
  "her",
  "here",
  "hers",
  "him",
  "his",
  "i",
  "if",
  "in",
  "is",
  "it",
  "its",
  "just",
  "may",
  "me",
  "might",
  "must",
  "my",
  "no",
  "not",
  "of",
  "ok",
  "okay",
  "on",
  "or",
  "our",
  "ours",
  "really",
  "shall",
  "she",
  "should",
  "so",
  "some",
  "sure",
  "that",
  "the",
  "their",
  "theirs",
  "them",
  "there",
  "these",
  "they",
  "this",
  "those",
  "to",
  "us",
  "very",
  "was",
  "we",
  "well",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "will",
  "with",
  "would",
  "yes",
  "you",
  "your",
  "yours",
]);

const PLACEHOLDER_TOKEN_REGEX = /\[(?:EMAIL|PHONE|URL)_\d+\]/i;

/**
 * Rejects weak pronoun/stopword-only citations (e.g. "we", "it", "this", "yes")
 * unless the quote has real lexical/numeric overlap or at least 8 words.
 */
export function evidenceSupportsClaim(value: string, quote: string): boolean {
  const normQuote = normalizeUnicodeText(quote).trim();
  if (!normQuote) return false;
  if (PLACEHOLDER_TOKEN_REGEX.test(normQuote)) return true;

  const quoteWords = normQuote
    .toLowerCase()
    .match(/[a-z0-9$\u20AC\u00A3\u20B9]+/g) ?? [];
  if (quoteWords.length === 0) return false;
  if (quoteWords.length >= 8) return true;

  const normValue = normalizeUnicodeText(value).toLowerCase();
  const valueTokens = new Set(
    normValue.match(/[a-z0-9]+/g)?.filter((t) => !CITATION_STOPWORDS.has(t)) ??
      []
  );

  const nonStopAlphaTokens = quoteWords.filter((token) => {
    const clean = token.replace(/[^a-z]/g, "");
    return clean.length > 0 && !CITATION_STOPWORDS.has(clean);
  });

  if (nonStopAlphaTokens.length > 0) {
    return true;
  }

  // Quote contains only stopwords or digits: require numeric or multi-char lexical overlap
  const compactQuoteDigits = normQuote.replace(/(\d),(?=\d)/g, "$1");
  const compactValueDigits = normValue.replace(/(\d),(?=\d)/g, "$1");
  const quoteNums = compactQuoteDigits.match(/\d+/g) ?? [];
  const valueNums = new Set(compactValueDigits.match(/\d+/g) ?? []);
  if (quoteNums.some((n) => valueNums.has(n))) {
    return true;
  }

  return quoteWords.some(
    (w) => !CITATION_STOPWORDS.has(w) && valueTokens.has(w)
  );
}
