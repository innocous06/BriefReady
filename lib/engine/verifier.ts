export interface TextRange {
  start: number;
  end: number;
}

export interface QuoteMatch {
  start: number;
  end: number;
  matchedText: string;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function rangesOverlap(a: TextRange, b: TextRange): boolean {
  return a.start < b.end && b.start < a.end;
}

function findAllExactMatches(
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
      matches.push({
        start: idx,
        end: idx + trimmed.length,
        matchedText: haystack.slice(idx, idx + trimmed.length),
      });
      from = idx + 1;
    }
    return matches;
  }

  const re = new RegExp(escapeRegex(trimmed), "gi");
  const matches: QuoteMatch[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(haystack)) !== null) {
    matches.push({
      start: match.index,
      end: match.index + match[0].length,
      matchedText: match[0],
    });
    if (match[0].length === 0) re.lastIndex += 1;
  }
  return matches;
}

export function verifyQuoteInMaskedText(
  maskedText: string,
  evidenceSpan: string,
  claimedRanges: readonly TextRange[] = []
): QuoteMatch | null {
  let matches = findAllExactMatches(maskedText, evidenceSpan, true);
  if (matches.length === 0) {
    matches = findAllExactMatches(maskedText, evidenceSpan, false);
  }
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

export function sliceContextClause(
  maskedText: string,
  start: number,
  end: number
): string {
  const safeStart = Math.max(0, Math.min(start, maskedText.length));
  const safeEnd = Math.max(safeStart, Math.min(end, maskedText.length));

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

  return maskedText.slice(left, right).trim();
}
