import type { VerifiedItem } from "@/lib/types/brief";

export interface FlagCallout {
  flag: string;
  severity: number;
  title: string;
  risk: string;
  decide: string;
}

const VAGUE_DECIDE_BY_FIELD: Partial<Record<VerifiedItem["fieldId"], string>> = {
  design_references:
    "Ask for 2-3 reference URLs and specific layout/typography likes before quoting.",
  deadline:
    "Confirm an exact calendar launch date and any hard external milestones.",
  budget:
    "Get a firm budget ceiling or bracket before committing to scope.",
  core_features:
    "Break subjective feature labels into concrete behaviors and acceptance checks.",
  pages_sections:
    "Confirm the exact named list of pages and key sections on each.",
  revisions:
    "Define exact revision rounds and what qualifies as out-of-scope rework.",
  post_launch_support:
    "Set exact duration (e.g., 14 or 30 days) and bug-only boundaries.",
};

function priorityForFlag(flag: string): number {
  if (flag.startsWith("prompt_injection")) return 100;
  if (flag.startsWith("non_client_speaker:")) return 85;
  if (
    flag === "conflicting_values" ||
    flag === "contradiction" ||
    flag.startsWith("conflicting_capability:") ||
    flag === "causal_schedule_conflict"
  ) {
    return 90;
  }
  if (flag.startsWith("superseded_earlier_turn:")) return 25;
  if (flag.startsWith("check_negation:")) return 80;
  if (flag.startsWith("third_party_reference:")) return 70;
  if (flag.startsWith("conditional_hedging:")) return 68;
  if (flag.startsWith("scope_too_broad:")) return 60;
  if (flag === "weak_evidence_citation" || flag === "weak_evidence") return 55;
  if (flag.startsWith("auditor_implicit_assumption")) return 65;
  if (flag.startsWith("vague_term:")) return 50;
  if (flag === "fallback_mode") return 20;
  return 30;
}

export function getFlagCallout(
  flag: string,
  item?: Pick<
    VerifiedItem,
    | "fieldId"
    | "value"
    | "status"
    | "auditorReason"
    | "sourceSpeaker"
    | "sourceRole"
    | "supersededByMessageId"
  >
): FlagCallout | null {
  const severity = priorityForFlag(flag);

  if (flag.startsWith("non_client_speaker:")) {
    const speaker =
      item?.sourceSpeaker ||
      flag.slice("non_client_speaker:".length).trim() ||
      "non-client";
    const roleLabel = item?.sourceRole ?? "freelancer";
    return {
      flag,
      severity,
      title: `Non-client suggestion (${speaker} - ${roleLabel})`,
      risk: `Spoken by ${speaker} (${roleLabel}), not the client -- cannot confirm billable scope without client sign-off.`,
      decide: `Confirm with the client, or switch ${speaker}'s speaker role to Client if misattributed.`,
    };
  }

  if (flag.startsWith("superseded_earlier_turn:")) {
    const newerId =
      item?.supersededByMessageId ||
      flag.slice("superseded_earlier_turn:".length).trim() ||
      "later turn";
    return {
      flag,
      severity,
      title: `Superseded by ${newerId}`,
      risk: `Replaced chronologically by a later client update (${newerId}) so it does not trigger a false conflict.`,
      decide: "No action needed unless you intentionally want to revert to this earlier value.",
    };
  }

  if (flag.startsWith("prompt_injection")) {
    return {
      flag,
      severity,
      title: "Instruction-like text blocked",
      risk: "Meta-instructions pasted inside client messages cannot override scope rules.",
      decide: "Ignore the instruction phrase and verify only genuine project requirements.",
    };
  }

  if (flag === "causal_schedule_conflict") {
    return {
      flag,
      severity,
      title: "Asset handoff conflicts with launch date",
      risk: "Client copy/assets arrive on or after the stated launch deadline, blocking delivery.",
      decide: "Ask which date moves so launch allows build and QA after asset handoff.",
    };
  }

  if (flag.startsWith("conflicting_capability:")) {
    const cap = flag.slice("conflicting_capability:".length) || "feature";
    return {
      flag,
      severity,
      title: `Capability conflict (${cap})`,
      risk: `"${cap}" is both requested and excluded in the same client message.`,
      decide: `Confirm whether "${cap}" belongs in Phase 1 deliverables or Out of Scope.`,
    };
  }

  if (flag === "conflicting_values" || flag === "contradiction") {
    return {
      flag,
      severity,
      title: "Conflicting statements in same field",
      risk: "Two incompatible values exist for this field; guessing wrong triggers mid-project rework.",
      decide: "Accept the winning value (dismiss the superseded hit) or confirm with the client.",
    };
  }

  if (flag.startsWith("check_negation:")) {
    const cue = flag.slice("check_negation:".length).trim();
    return {
      flag,
      severity,
      title: cue ? `Negated clause (${cue})` : "Negated clause",
      risk: "Client explicitly deferred or rejected this item; shipping it as deliverables causes scope disputes.",
      decide: "Click Confirm Out of Scope to log the exclusion safely outside Deliverables.",
    };
  }

  if (flag.startsWith("third_party_reference:")) {
    const ref = flag.slice("third_party_reference:".length).trim();
    return {
      flag,
      severity,
      title: ref ? `External reference (${ref})` : "Third-party reference",
      risk: "Mentions a competitor site or past agency -- does not confirm your own scope or pricing.",
      decide: "Ask if this referenced feature or figure applies to your build and budget.",
    };
  }

  if (flag.startsWith("conditional_hedging:")) {
    const cue = flag.slice("conditional_hedging:".length).trim();
    return {
      flag,
      severity,
      title: cue ? `Conditional / tentative phrasing (${cue})` : "Conditional phrasing",
      risk: "Depends on an unconfirmed future condition or tentative phrasing rather than a firm commitment.",
      decide: "Confirm whether this requirement is locked for Phase 1 or deferred out of scope.",
    };
  }

  if (flag.startsWith("scope_too_broad:")) {
    return {
      flag,
      severity,
      title: "High-level concept, not page list",
      risk: "Describes the overall product type instead of buildable pages or sections.",
      decide: "Ask for explicit named pages (Home, Pricing, Checkout, etc.) before estimating.",
    };
  }

  if (flag.startsWith("auditor_implicit_assumption")) {
    return {
      flag,
      severity,
      title: "Hidden implementation assumption (Auditor)",
      risk:
        item?.auditorReason ||
        "Confirmed requirement implies unstated implementation scope or acceptance logic.",
      decide:
        "Keep Unclear to confirm details with the client, or click Override Auditor if already bounded.",
    };
  }

  if (flag === "weak_evidence_citation" || flag === "weak_evidence") {
    return {
      flag,
      severity,
      title: "Weak supporting phrase",
      risk: "The matched quote is too generic or pronoun-heavy to prove a firm scope commitment.",
      decide: "Keep Unclear and ask the client to state the exact requirement explicitly.",
    };
  }

  if (flag.startsWith("vague_term:")) {
    const term = flag.slice("vague_term:".length).trim();
    return {
      flag,
      severity,
      title: term ? `Subjective term ("${term}")` : "Vague scope language",
      risk: `Term "${term || "unclear"}" can mean very different effort levels between you and the client.`,
      decide:
        (item?.fieldId && VAGUE_DECIDE_BY_FIELD[item.fieldId]) ||
        "Define measurable expectations or examples in writing before starting.",
    };
  }

  if (flag === "fallback_mode") {
    return {
      flag,
      severity,
      title: "Matched via local rules (Offline)",
      risk: "Detected locally without semantic nuance parsing; double-check surrounding wording.",
      decide: "Verify the highlighted slice below and click Confirm if it is an explicit commitment.",
    };
  }

  if (flag === "manual_user_entry" || flag === "manual_user_promotion") {
    return null;
  }

  return {
    flag,
    severity,
    title: flag.replace(/_/g, " "),
    risk: "Flagged for human verification before entering finalized deliverables.",
    decide: "Review the exact source slice and confirm, clarify, or mark N/A.",
  };
}

export function getItemCallouts(item: VerifiedItem): FlagCallout[] {
  const seen = new Set<string>();
  const callouts: FlagCallout[] = [];

  for (const flag of item.flags) {
    const c = getFlagCallout(flag, item);
    if (c && !seen.has(c.title)) {
      seen.add(c.title);
      callouts.push(c);
    }
  }

  if (item.status === "contradiction" && !seen.has("Conflicting statements in same field")) {
    const c = getFlagCallout("contradiction", item);
    if (c) callouts.push(c);
  } else if (item.status === "detected_needs_review" && callouts.length === 0) {
    const c = getFlagCallout("fallback_mode", item);
    if (c) callouts.push(c);
  } else if (item.status === "unclear" && callouts.length === 0) {
    callouts.push({
      flag: "unclear_status",
      severity: 40,
      title: "Needs client clarification",
      risk: "Ambiguous requirement cannot be safely locked into fixed scope yet.",
      decide: "Turn into a Client Question or confirm only after verifying intent.",
    });
  }

  callouts.sort((a, b) => b.severity - a.severity);
  return callouts;
}

export function getPrimaryCallout(item: VerifiedItem): FlagCallout | null {
  if (item.status === "confirmed") return null;
  const list = getItemCallouts(item);
  return list[0] ?? null;
}
