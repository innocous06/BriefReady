import { describe, expect, it } from "vitest";
import { formatClientQuestionsEmail } from "@/lib/engine/exportFormat";
import { runRuleOnlyFallback } from "@/lib/engine/fallback";

describe("exportFormat", () => {
  it("formats Markdown client email distinctly from plain text", () => {
    const analysis = runRuleOnlyFallback(
      "We want a modern website with Home page."
    );

    const plain = formatClientQuestionsEmail(analysis, "plain", "full_intake");
    const markdown = formatClientQuestionsEmail(
      analysis,
      "markdown",
      "full_intake"
    );

    expect(plain).toContain("Subject: Quick questions");
    expect(plain).not.toContain("**Subject:**");
    expect(markdown).toContain("**Subject:** Quick questions");
    expect(markdown).toMatch(/1\. \*\*[^*]+\*\* \(\*(?:high|medium|low) priority\*\): /);
    expect(markdown).not.toBe(plain);
  });
});
