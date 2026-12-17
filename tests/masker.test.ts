import { describe, expect, it } from "vitest";
import {
  mapMaskedSpanToOriginal,
  mapOriginalSpanToMasked,
  maskPII,
  unmaskText,
} from "@/lib/engine/masker";

describe("masker", () => {
  it("masks emails, phones, and URLs with sequential tokens", () => {
    const input =
      "Contact maya@brightstudio.io or +1 (415) 555-0194, site: https://brightstudio.io.";
    const { maskedText, replacements } = maskPII(input);

    expect(maskedText).toBe(
      "Contact [EMAIL_1] or [PHONE_1], site: [URL_1]."
    );
    expect(replacements).toHaveLength(3);
    expect(replacements.map((r) => r.token)).toEqual([
      "[EMAIL_1]",
      "[PHONE_1]",
      "[URL_1]",
    ]);
    expect(unmaskText(maskedText, replacements)).toBe(input);
  });

  it("does NOT mask ISO/slash dates, currency amounts, or plain large numbers", () => {
    const input =
      "Launch on 2026-12-10 or 10/05/2026. Budget is $10,000 or \u20B950,000 or 1000000.";
    const { maskedText, replacements } = maskPII(input);

    expect(replacements).toHaveLength(0);
    expect(maskedText).toBe(input);
  });

  it("maps masked spans back to original offsets with 2+ tokens on the same line", () => {
    const input =
      "Email a@example.com or b@example.org for $500 details today.";
    const { maskedText, replacements } = maskPII(input);

    expect(maskedText).toBe(
      "Email [EMAIL_1] or [EMAIL_2] for $500 details today."
    );

    const spanText = "$500 details";
    const mStart = maskedText.indexOf(spanText);
    const mEnd = mStart + spanText.length;
    const { origStart, origEnd } = mapMaskedSpanToOriginal(
      mStart,
      mEnd,
      replacements
    );

    expect(input.slice(origStart, origEnd)).toBe(spanText);

    const token2Start = maskedText.indexOf("[EMAIL_2]");
    const token2End = token2Start + "[EMAIL_2]".length;
    const mappedToken2 = mapMaskedSpanToOriginal(
      token2Start,
      token2End,
      replacements
    );
    expect(input.slice(mappedToken2.origStart, mappedToken2.origEnd)).toBe(
      "b@example.org"
    );
  });

  it("maps original spans back to masked offsets even across PII replacements", () => {
    const input =
      "Reach maya@brightstudio.io today. Users also expect single sign-on via Okta before rollout.";
    const { maskedText, replacements } = maskPII(input);

    const target = "Users also expect single sign-on via Okta before rollout.";
    const origStart = input.indexOf(target);
    const origEnd = origStart + target.length;

    const mapped = mapOriginalSpanToMasked(
      origStart,
      origEnd,
      replacements,
      maskedText
    );
    expect(maskedText.slice(mapped.maskedStart, mapped.maskedEnd)).toBe(target);

    const spanningStart = input.indexOf("Reach");
    const spanningEnd = input.indexOf("today.") + "today.".length;
    const mappedSpan = mapOriginalSpanToMasked(
      spanningStart,
      spanningEnd,
      replacements,
      maskedText
    );
    expect(maskedText.slice(mappedSpan.maskedStart, mappedSpan.maskedEnd)).toBe(
      "Reach [EMAIL_1] today."
    );
  });
});
