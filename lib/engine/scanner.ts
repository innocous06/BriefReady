import * as chrono from "chrono-node";
import { FIELD_IDS, type FieldId, type ScanHint } from "@/lib/types/brief";
import { VAGUE_TERMS_BY_FIELD } from "@/lib/rules/lexicons";

const MONEY_REGEX =
  /(?:(?:[$\u20AC\u00A3\u20B9]|(?:Rs\.?|INR|USD|EUR|GBP))\s?\d[\d,]*(?:\.\d+)?(?:\s?[kKmM])?|\b\d[\d,]*(?:\.\d+)?\s?(?:USD|INR|EUR|GBP|dollars|rupees|bucks)\b)/gi;

const PAGE_COUNT_REGEX = /\b\d+\s+(?:pages?|sections?|screens?)\b/gi;
const REVISION_COUNT_REGEX =
  /\b\d+\s+(?:rounds?\s+of\s+revisions?|revisions?)\b/gi;
export const ANCHORED_REVISIONS_REGEX =
  /^\d+\s+(?:rounds?\s+of\s+)?revisions?$/i;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function scanRegexHints(
  text: string,
  regex: RegExp,
  type: ScanHint["type"],
  fieldId?: FieldId
): ScanHint[] {
  const hints: ScanHint[] = [];
  const re = new RegExp(regex.source, regex.flags);
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    hints.push({
      type,
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
      fieldId,
    });
  }
  return hints;
}

export function scanMaskedText(maskedText: string): ScanHint[] {
  const hints: ScanHint[] = [];

  const chronoResults = chrono.parse(maskedText);
  for (const res of chronoResults) {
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
    let normalized: string | undefined;
    try {
      const parsedDate = res.start.date();
      if (!Number.isNaN(parsedDate.getTime())) {
        normalized = parsedDate.toISOString().slice(0, 10);
      }
    } catch {
      // Ignore out-of-range chrono-node dates whose toISOString() throws RangeError
      normalized = undefined;
    }
    hints.push({
      type: "date",
      text: res.text,
      start,
      end,
      fieldId: "deadline",
      normalized,
    });
  }

  hints.push(...scanRegexHints(maskedText, MONEY_REGEX, "money", "budget"));
  hints.push(
    ...scanRegexHints(maskedText, PAGE_COUNT_REGEX, "number", "pages_sections")
  );
  hints.push(
    ...scanRegexHints(maskedText, REVISION_COUNT_REGEX, "number", "revisions")
  );

  for (const fieldId of FIELD_IDS) {
    const terms = VAGUE_TERMS_BY_FIELD[fieldId];
    for (const term of terms) {
      const pattern = new RegExp(
        `(?<=^|[^a-z0-9_])${escapeRegex(term).replace(/\s+/g, "\\s+")}(?=$|[^a-z0-9_])`,
        "gi"
      );
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(maskedText)) !== null) {
        hints.push({
          type: "vague_term",
          text: match[0],
          start: match.index,
          end: match.index + match[0].length,
          fieldId,
          normalized: term.toLowerCase(),
        });
      }
    }
  }

  hints.sort((a, b) => a.start - b.start || a.end - b.end);
  return hints;
}
