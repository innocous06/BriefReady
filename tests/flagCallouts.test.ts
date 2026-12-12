import { describe, expect, it } from "vitest";
import { getFlagCallout, getPrimaryCallout } from "@/lib/engine/flagCallouts";
import type { VerifiedItem } from "@/lib/types/brief";

function makeItem(overrides: Partial<VerifiedItem> = {}): VerifiedItem {
  return {
    id: "item_1",
    fieldId: "budget",
    value: "flexible",
    polarity: "include",
    status: "unclear",
    evidenceSpan: "flexible",
    maskedStart: 0,
    maskedEnd: 8,
    origStart: 0,
    origEnd: 8,
    contextClause: "Budget is flexible",
    flags: ["vague_term:flexible"],
    ...overrides,
  };
}

describe("flagCallouts Risk / Decide mapping", () => {
  it("maps vague_term, check_negation, third_party_reference, contradiction, and weak_evidence flags into Risk and Decide copy", () => {
    const vague = getFlagCallout("vague_term:modern", makeItem({ fieldId: "design_references" }));
    expect(vague?.risk.toLowerCase()).toContain("modern");
    expect(vague?.decide.toLowerCase()).toContain("reference url");

    const neg = getFlagCallout("check_negation:don't");
    expect(neg?.title).toContain("Negated clause");
    expect(neg?.decide).toContain("Out of Scope");

    const thirdParty = getFlagCallout("third_party_reference:competitor's");
    expect(thirdParty?.title).toContain("External reference");
    expect(thirdParty?.risk.toLowerCase()).toContain("competitor");

    const conflict = getFlagCallout("conflicting_values");
    expect(conflict?.title).toContain("Conflicting");

    const weak = getFlagCallout("weak_evidence");
    const weakCitation = getFlagCallout("weak_evidence_citation");
    expect(weak?.title).toContain("Weak");
    expect(weakCitation?.title).toContain("Weak");

    const injection = getFlagCallout("prompt_injection:ignore");
    expect(injection?.title).toContain("blocked");

    const broad = getFlagCallout("scope_too_broad:pages_sections");
    expect(broad?.decide.toLowerCase()).toContain("named pages");

    const causal = getFlagCallout("causal_schedule_conflict");
    expect(causal?.title).toContain("conflicts with launch date");
  });

  it("returns null primary callout for confirmed items and highest-priority callout for multi-flagged unclear items", () => {
    const confirmed = makeItem({ status: "confirmed", flags: [] });
    expect(getPrimaryCallout(confirmed)).toBeNull();

    const multi = makeItem({
      status: "contradiction",
      flags: ["vague_term:fast", "third_party_reference:competitor's", "causal_schedule_conflict"],
    });
    const top = getPrimaryCallout(multi);
    expect(top?.flag).toBe("causal_schedule_conflict");
  });
});
