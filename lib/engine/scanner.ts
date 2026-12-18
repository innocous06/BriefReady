import * as chrono from "chrono-node";
import type { FieldId, ScanHint } from "@/lib/types/brief";
import { VAGUE_SCAN_PATTERNS } from "@/lib/rules/lexicons";

const MONEY_REGEX =
  /(?:(?:[$\u20AC\u00A3\u20B9]|(?:Rs\.?|INR|USD|EUR|GBP))\s?\d[\d,]*(?:\.\d+)?(?:\s?[kKmM])?|\b\d[\d,]*(?:\.\d+)?\s?(?:USD|INR|EUR|GBP|dollars|rupees|bucks)\b)/gi;

const PAGE_COUNT_REGEX = /\b\d+\s+(?:pages?|sections?|screens?)\b/gi;
const REVISION_COUNT_REGEX =
  /\b\d+\s+(?:rounds?\s+of\s+revisions?|revisions?)\b/gi;
export const ANCHORED_REVISIONS_REGEX =
  /^\d+\s+(?:rounds?\s+of\s+)?revisions?$/i;

function scanRegexHints(
  text: string,
  regex: RegExp,
  type: ScanHint["type"],
  fieldId?: FieldId
): ScanHint[] {
  const hints: ScanHint[] = [];
  regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    hints.push({
      type,
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
      fieldId,
    });
    if (match[0].length === 0) regex.lastIndex += 1;
  }
  return hints;
}

function formatChronoDate(res: chrono.ParsedResult): string | undefined {
  const y = res.start.get("year");
  const m = res.start.get("month");
  const d = res.start.get("day");
  if (
    typeof y === "number" &&
    typeof m === "number" &&
    typeof d === "number" &&
    y >= 1000 &&
    y <= 9999 &&
    m >= 1 &&
    m <= 12 &&
    d >= 1 &&
    d <= 31
  ) {
    return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  try {
    const parsedDate = res.start.date();
    if (!Number.isNaN(parsedDate.getTime())) {
      return `${String(parsedDate.getFullYear()).padStart(4, "0")}-${String(parsedDate.getMonth() + 1).padStart(2, "0")}-${String(parsedDate.getDate()).padStart(2, "0")}`;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function scanMaskedText(maskedText: string): ScanHint[] {
  const hints: ScanHint[] = [];

  for (const res of chrono.parse(maskedText)) {
    const start = res.index;
    const end = start + res.text.length;
    if (
      /^may$/i.test(res.text.trim()) &&
      !res.start.isCertain("day") &&
      !res.start.isCertain("year")
    ) {
      const before = maskedText.slice(Math.max(0, start - 16), start);
      if (!/\b(?:in|by|on|until|before|after|for|of)\s+$/i.test(before)) {
        continue;
      }
    }
    hints.push({
      type: "date",
      text: res.text,
      start,
      end,
      fieldId: "deadline",
      normalized: formatChronoDate(res),
    });
  }

  hints.push(...scanRegexHints(maskedText, MONEY_REGEX, "money", "budget"));
  hints.push(
    ...scanRegexHints(maskedText, PAGE_COUNT_REGEX, "number", "pages_sections")
  );
  hints.push(
    ...scanRegexHints(maskedText, REVISION_COUNT_REGEX, "number", "revisions")
  );

  for (const entry of VAGUE_SCAN_PATTERNS) {
    entry.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = entry.regex.exec(maskedText)) !== null) {
      hints.push({
        type: "vague_term",
        text: match[0],
        start: match.index,
        end: match.index + match[0].length,
        fieldId: entry.fieldId,
        normalized: entry.normalized,
      });
      if (match[0].length === 0) entry.regex.lastIndex += 1;
    }
  }

  hints.sort((a, b) => a.start - b.start || a.end - b.end);
  return hints;
}
