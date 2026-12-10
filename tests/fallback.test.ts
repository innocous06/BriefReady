import { describe, expect, it } from "vitest";
import { FIELD_IDS } from "@/lib/types/brief";
import { SAMPLE_REQUESTS } from "@/lib/rules/samples";
import { runRuleOnlyFallback } from "@/lib/engine/fallback";

describe("rule-only fallback engine", () => {
  it("extracts candidate dates, budgets, and features on R09 and R11 without ever confirming", () => {
    const r09 = SAMPLE_REQUESTS.find((s) => s.id === "R09")!;
    const r11 = SAMPLE_REQUESTS.find((s) => s.id === "R11")!;

    const res09 = runRuleOnlyFallback(r09.text);
    const res11 = runRuleOnlyFallback(r11.text);

    expect(res09.mode).toBe("fallback");
    expect(res09.fields.deadline.items.length).toBeGreaterThan(0);
    expect(res09.fields.budget.items.length).toBeGreaterThan(0);
    expect(res09.fields.pages_sections.items.length).toBeGreaterThan(0);
    expect(res09.fields.core_features.items.length).toBeGreaterThan(0);

    for (const res of [res09, res11]) {
      for (const fieldId of FIELD_IDS) {
        expect(res.fields[fieldId].status).not.toBe("confirmed");
        for (const item of res.fields[fieldId].items) {
          expect(item.status).toBe("detected_needs_review");
          expect(
            res.originalText.slice(item.origStart, item.origEnd).toLowerCase()
          ).toBe(item.evidenceSpan.toLowerCase());
        }
      }
    }

    expect(res11.fields.design_references.status).toBe("detected_needs_review");
    expect(res11.fields.deadline.status).toBe("detected_needs_review");
  });

  it("flags negation on 'We don't need a blog yet' in fallback mode", () => {
    const text = "We need a contact form. We don't need a blog yet.";
    const res = runRuleOnlyFallback(text);

    const blogItem = res.fields.pages_sections.items.find(
      (item) => item.evidenceSpan.toLowerCase() === "blog"
    );
    expect(blogItem).toBeDefined();
    expect(blogItem?.status).toBe("detected_needs_review");
    expect(
      blogItem?.flags.some((f) => f.startsWith("check_negation:"))
    ).toBe(true);
    expect(blogItem?.isOutOfScope).toBe(true);

    const formItem = res.fields.core_features.items.find(
      (item) => item.evidenceSpan.toLowerCase() === "contact form"
    );
    expect(formItem).toBeDefined();
    expect(
      formItem?.flags.some((f) => f.startsWith("check_negation:"))
    ).toBe(false);
  });

  it("deduplicates overlapping spans in the same field and unmasks PII in contextClause", () => {
    const text =
      "Our budget is $500 and brand guidelines are at https://stripe.com.";
    const res = runRuleOnlyFallback(text);

    const budgetItems = res.fields.budget.items;
    expect(budgetItems).toHaveLength(1);
    expect(budgetItems[0].evidenceSpan).toBe("$500");

    const designItem = res.fields.design_references.items[0];
    expect(designItem).toBeDefined();
    expect(designItem.contextClause).toContain("https://stripe.com");
    expect(designItem.contextClause).not.toContain("[URL_1]");
  });
});
