import { describe, expect, it } from "vitest";
import { scanMaskedText } from "@/lib/engine/scanner";

describe("scanner", () => {
  it("detects natural-language dates via chrono-node with exact offsets", () => {
    const text = "Please launch by next Friday or at latest 10 May.";
    const hints = scanMaskedText(text);

    const dateHints = hints.filter((h) => h.type === "date");
    const texts = dateHints.map((h) => h.text);
    expect(texts).toContain("next Friday");
    expect(texts).toContain("10 May");

    for (const h of dateHints) {
      expect(text.slice(h.start, h.end)).toBe(h.text);
      expect(h.fieldId).toBe("deadline");
      expect(h.normalized).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("detects currency and category-scoped vague terms", () => {
    const text =
      "Need a modern site with 5 pages ASAP and a $3,500 budget.";
    const hints = scanMaskedText(text);

    expect(
      hints.some((h) => h.type === "money" && h.text === "$3,500")
    ).toBe(true);
    expect(
      hints.some(
        (h) =>
          h.type === "number" &&
          h.fieldId === "pages_sections" &&
          h.text === "5 pages"
      )
    ).toBe(true);
    expect(
      hints.some(
        (h) =>
          h.type === "vague_term" &&
          h.fieldId === "design_references" &&
          h.text.toLowerCase() === "modern"
      )
    ).toBe(true);
    expect(
      hints.some(
        (h) =>
          h.type === "vague_term" &&
          h.fieldId === "deadline" &&
          h.text.toLowerCase() === "asap"
      )
    ).toBe(true);
  });

  it("does not treat bare modal 'may' as a May deadline", () => {
    const text = "We may need a contact form.";
    const hints = scanMaskedText(text);
    const dateHints = hints.filter((h) => h.type === "date");
    expect(dateHints).toHaveLength(0);

    const explicitMonth = scanMaskedText("Target launch is in May.");
    expect(explicitMonth.some((h) => h.type === "date")).toBe(true);
  });
});
