import { describe, expect, it } from "vitest";
import {
  clampSurrogateRange,
  evidenceSupportsClaim,
  sliceContextClause,
  splitsSurrogate,
  verifyQuoteInMaskedText,
} from "@/lib/engine/verifier";

describe("verifier", () => {
  it("passes exact verbatim quotes and rejects non-verbatim paraphrases", () => {
    const masked = "We want 5 pages and it should be live by 10 May.";

    const ok = verifyQuoteInMaskedText(masked, "5 pages");
    expect(ok).not.toBeNull();
    expect(ok?.matchedText).toBe("5 pages");

    const bad = verifyQuoteInMaskedText(masked, "five pages");
    expect(bad).toBeNull();

    const badFuzzy = verifyQuoteInMaskedText(masked, "5 pages live 10 May");
    expect(badFuzzy).toBeNull();
  });

  it("matches smart quotes, en/em dashes, ellipsis, and NBSP via CHAR_MAP and maps back to exact raw offsets", () => {
    const formatted =
      "We don\u2019t need \u201Cblog\u201D\u00A0\u2014 launch\u2026 May\u201310";

    const quoteMatch = verifyQuoteInMaskedText(
      formatted,
      'don\'t need "blog" - launch... May-10'
    );
    expect(quoteMatch).not.toBeNull();
    expect(formatted.slice(quoteMatch!.start, quoteMatch!.end)).toBe(
      "don\u2019t need \u201Cblog\u201D\u00A0\u2014 launch\u2026 May\u201310"
    );

    const blogOnly = verifyQuoteInMaskedText(formatted, '"blog"');
    expect(blogOnly).not.toBeNull();
    expect(blogOnly!.matchedText).toBe("\u201Cblog\u201D");
  });

  it("guards UTF-16 emoji surrogate pairs against split slices", () => {
    const rocket = String.fromCodePoint(0x1f680);
    const text = `Launch ${rocket} site by May 10`;
    const emojiStart = text.indexOf(rocket);
    expect(splitsSurrogate(text, emojiStart + 1, emojiStart + 4)).toBe(true);
    expect(splitsSurrogate(text, emojiStart, emojiStart + 2)).toBe(false);

    const clamped = clampSurrogateRange(text, emojiStart + 1, emojiStart + 2);
    expect(splitsSurrogate(text, clamped.start, clamped.end)).toBe(false);
    expect(text.slice(clamped.start, clamped.end)).toBe(rocket);

    const matched = verifyQuoteInMaskedText(text, `Launch ${rocket} site`);
    expect(matched).not.toBeNull();
    expect(matched!.matchedText).toBe(`Launch ${rocket} site`);
  });

  it("blocks trivial stopword/pronoun-only citations unless lexical/numeric overlap or >= 8 words", () => {
    expect(evidenceSupportsClaim("Fixed $3,000 budget", "we")).toBe(false);
    expect(evidenceSupportsClaim("Booking calendar", "it")).toBe(false);
    expect(evidenceSupportsClaim("Landing page", "this")).toBe(false);
    expect(evidenceSupportsClaim("CMS setup", "yes")).toBe(false);

    expect(evidenceSupportsClaim("WordPress CMS", "WordPress")).toBe(true);
    expect(evidenceSupportsClaim("2 revisions", "2")).toBe(true);
    expect(
      evidenceSupportsClaim(
        "Client approval flow",
        "we are sure that we will do it"
      )
    ).toBe(true);
    expect(evidenceSupportsClaim("Site link", "[URL_1]")).toBe(true);
  });

  it("matches comma-formatted numbers against unformatted numbers while rejecting mismatched digits", () => {
    expect(evidenceSupportsClaim("4200", "$4,200")).toBe(true);
    expect(evidenceSupportsClaim("250000", "Rs. 2,50,000")).toBe(true);
    expect(evidenceSupportsClaim("250000", "2,50,000")).toBe(true);
    expect(evidenceSupportsClaim("1250000", "1,250,000")).toBe(true);

    expect(evidenceSupportsClaim("4200", "$4,500")).toBe(false);
    expect(evidenceSupportsClaim("15", "25")).toBe(false);
  });

  it("disambiguates duplicate substrings using claimedRanges", () => {
    const masked = "Need 5 pages initially. Maybe 5 pages is enough.";
    const first = verifyQuoteInMaskedText(masked, "5 pages", []);
    expect(first).not.toBeNull();
    expect(first?.start).toBe(5);

    const second = verifyQuoteInMaskedText(masked, "5 pages", [
      { start: first!.start, end: first!.end },
    ]);
    expect(second).not.toBeNull();
    expect(second?.start).toBe(30);
  });

  it("isolates bullet lines on newlines so negation never bleeds across lines", () => {
    const masked = "- Home page\n- No blog\n- Contact form";

    const home = verifyQuoteInMaskedText(masked, "Home page");
    const contact = verifyQuoteInMaskedText(masked, "Contact form");

    expect(home).not.toBeNull();
    expect(contact).not.toBeNull();

    const homeClause = sliceContextClause(masked, home!.start, home!.end);
    const contactClause = sliceContextClause(
      masked,
      contact!.start,
      contact!.end
    );

    expect(homeClause).toBe("- Home page");
    expect(homeClause.toLowerCase()).not.toContain("no blog");

    expect(contactClause).toBe("- Contact form");
    expect(contactClause.toLowerCase()).not.toContain("no blog");
  });
});
