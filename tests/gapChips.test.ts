import { describe, expect, it } from "vitest";
import { detectGapChips } from "@/lib/engine/gapChips";
import { runRuleOnlyFallback } from "@/lib/engine/fallback";
import { SAMPLE_REQUESTS } from "@/lib/rules/samples";

describe("gapChips detection", () => {
  it("suppresses Hosting / DNS and Responsive / Browser QA on R04 which mentions Cloudflare DNS and mobile responsive", () => {
    const r04 = SAMPLE_REQUESTS.find((s) => s.id === "R04")!;
    const analysis = runRuleOnlyFallback(r04.text);
    const chips = detectGapChips(analysis.originalText, analysis.fields);
    const ids = chips.map((c) => c.id);

    expect(ids).not.toContain("hosting_dns");
    expect(ids).not.toContain("responsive_qa");
    expect(ids).toContain("ssl_cert");
    expect(ids).toContain("basic_seo");
    expect(ids).toContain("analytics");
  });

  it("surfaces all 5 opt-in chips on a minimal vague request like R11 and respects dismissedIds", () => {
    const r11 = SAMPLE_REQUESTS.find((s) => s.id === "R11")!;
    const analysis = runRuleOnlyFallback(r11.text);
    const allChips = detectGapChips(analysis.originalText, analysis.fields);
    expect(allChips).toHaveLength(5);

    const filtered = detectGapChips(analysis.originalText, analysis.fields, [
      "ssl_cert",
      "analytics",
    ]);
    expect(filtered.map((c) => c.id)).toEqual([
      "hosting_dns",
      "basic_seo",
      "responsive_qa",
    ]);
  });

  it("ignores superseded items when deciding whether a gap chip is already covered", () => {
    const r11 = SAMPLE_REQUESTS.find((s) => s.id === "R11")!;
    const analysis = runRuleOnlyFallback(r11.text);
    analysis.fields.core_features.items.push({
      id: "sup_ga4",
      fieldId: "core_features",
      value: "GA4 analytics tracking",
      polarity: "include",
      status: "confirmed",
      evidenceSpan: "GA4 analytics tracking",
      maskedStart: 0,
      maskedEnd: 0,
      origStart: 0,
      origEnd: 0,
      contextClause: "GA4 analytics tracking",
      flags: [],
      isSuperseded: true,
      supersededByMessageId: "T2",
    });

    const chips = detectGapChips(analysis.originalText, analysis.fields);
    expect(chips.map((c) => c.id)).toContain("analytics");
  });
});
