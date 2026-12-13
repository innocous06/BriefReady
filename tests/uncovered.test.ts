import { describe, expect, it } from "vitest";
import { runRuleOnlyFallback } from "@/lib/engine/fallback";
import { buildHybridAnalysis } from "@/lib/engine/pipeline";
import { findUncoveredSentences } from "@/lib/engine/uncovered";
import type { RawExtractionItem } from "@/lib/types/brief";

describe("findUncoveredSentences", () => {
  it("returns raw non-greeting clauses with >=4 words not covered by any verified range", () => {
    const text = [
      "Hi team, hope you are well!",
      "- Home page",
      "We need a 5-page website for our clinic.",
      "Every appointment slot must sync directly with our clinic calendar.",
      "Best regards, Maya",
    ].join("\n");

    const coveredSpan = "5-page website";
    const start = text.indexOf(coveredSpan);
    const uncovered = findUncoveredSentences(text, [
      { start, end: start + coveredSpan.length },
    ]);

    expect(uncovered).toHaveLength(1);
    expect(uncovered[0].text).toBe(
      "Every appointment slot must sync directly with our clinic calendar."
    );
    expect(text.slice(uncovered[0].start, uncovered[0].end)).toBe(
      uncovered[0].text
    );
  });

  it("attaches uncoveredSentences cleanly on both fallback and hybrid analysis results", () => {
    const text =
      "We need a Contact form. Every invoice record must sync nightly to our accounting ledger.";
    const fb = runRuleOnlyFallback(text);
    expect(Array.isArray(fb.uncoveredSentences)).toBe(true);
    expect(
      fb.uncoveredSentences?.some((u) =>
        u.text.includes("accounting ledger")
      )
    ).toBe(true);

    const raw: RawExtractionItem[] = [
      {
        fieldId: "core_features",
        value: "Contact form",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "Contact form",
      },
    ];
    const hybrid = buildHybridAnalysis(text, raw);
    expect(hybrid.uncoveredSentences).toHaveLength(1);
    expect(hybrid.uncoveredSentences?.[0].text).toBe(
      "Every invoice record must sync nightly to our accounting ledger."
    );
  });

  it("does not split periods inside emails, URLs, or domains into mid-token fragments", () => {
    const text =
      "Please migrate accounts from user@acme.co.uk and legacy.example.com without downtime. We need a Contact form.";
    const span = "Contact form";
    const start = text.indexOf(span);
    const uncovered = findUncoveredSentences(text, [
      { start, end: start + span.length },
    ]);

    expect(uncovered).toHaveLength(1);
    expect(uncovered[0].text).toBe(
      "Please migrate accounts from user@acme.co.uk and legacy.example.com without downtime."
    );
  });
});
