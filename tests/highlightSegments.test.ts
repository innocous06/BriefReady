import { describe, expect, it } from "vitest";
import { buildHybridAnalysis } from "@/lib/engine/pipeline";
import { buildHighlightSegments } from "@/lib/engine/highlightSegments";
import type { RawExtractionItem } from "@/lib/types/brief";

describe("highlightSegments", () => {
  it("concatenates back to originalText identically across overlapping spans and multi-line PII text", () => {
    const text = [
      "Contact maya@brightstudio.io or https://stripe.com.",
      "Build a modern 5-page website by May 10.",
      "- Home page",
      "- Contact form",
    ].join("\n");

    const rawItems: RawExtractionItem[] = [
      {
        fieldId: "design_references",
        value: "https://stripe.com",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "[URL_1]",
      },
      {
        fieldId: "design_references",
        value: "modern",
        polarity: "include",
        proposedStatus: "unclear",
        evidenceSpan: "modern",
      },
      {
        fieldId: "pages_sections",
        value: "5-page website",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "modern 5-page website",
      },
      {
        fieldId: "deadline",
        value: "May 10",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "May 10",
      },
      {
        fieldId: "core_features",
        value: "Contact form",
        polarity: "include",
        proposedStatus: "confirmed",
        evidenceSpan: "Contact form",
      },
    ];

    const analysis = buildHybridAnalysis(text, rawItems);
    const segments = buildHighlightSegments(text, analysis.fields);

    expect(segments.map((s) => s.text).join("")).toBe(text);

    const modernSeg = segments.find((s) => s.text === "modern");
    expect(modernSeg).toBeDefined();
    expect(modernSeg!.items).toHaveLength(2);
    expect(modernSeg!.dominantStatus).toBe("unclear");

    const urlSeg = segments.find((s) => s.text === "https://stripe.com");
    expect(urlSeg).toBeDefined();
    expect(urlSeg!.dominantStatus).toBe("confirmed");
  });
});
