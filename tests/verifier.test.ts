import { describe, expect, it } from "vitest";
import {
  sliceContextClause,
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
