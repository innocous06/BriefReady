import type { VerifiedItem } from "@/lib/types/brief";

export interface FlagCallout {
  flag: string;
  severity: number;
  title: string;
  risk: string;
  decide: string;
}

type CalloutItemContext = Pick<
  VerifiedItem,
  | "fieldId"
  | "value"
  | "status"
  | "auditorReason"
  | "sourceSpeaker"
  | "sourceRole"
  | "supersededByMessageId"
>;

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

interface FlagCalloutRule {
  test: (flag: string) => boolean;
  severity: number;
  build: (
    flag: string,
    item?: CalloutItemContext
  ) => Omit<FlagCallout, "flag" | "severity"> | null;
}

const FLAG_CALLOUT_RULES: readonly FlagCalloutRule[] = [
  {
    test: (f) => f === "manual_user_entry" || f === "manual_user_promotion",
    severity: 30,
    build: () => null,
  },
  {
    test: (f) => f.startsWith("prompt_injection"),
    severity: 100,
    build: () => ({
      title: "Instruction-like text blocked",
      risk: "Meta-instructions pasted inside client messages cannot override scope rules.",
      decide: "Ignore the instruction phrase and verify only genuine project requirements.",
    }),
  },
  {
    test: (f) => f === "causal_schedule_conflict",
    severity: 90,
    build: () => ({
      title: "Asset handoff conflicts with launch date",
      risk: "Client copy/assets arrive on or after the stated launch deadline, blocking delivery.",
      decide: "Ask which date moves so launch allows build and QA after asset handoff.",
    }),
  },
  {
    test: (f) => f.startsWith("conflicting_capability:"),
    severity: 90,
    build: (f) => {
      const cap = f.slice("conflicting_capability:".length) || "feature";
      return {
        title: `Capability conflict (${cap})`,
        risk: `"${cap}" is both requested and excluded in the same client message.`,
        decide: `Confirm whether "${cap}" belongs in Phase 1 deliverables or Out of Scope.`,
      };
    },
  },
  {
    test: (f) => f === "conflicting_values" || f === "contradiction",
    severity: 90,
    build: () => ({
      title: "Conflicting statements in same field",
      risk: "Two incompatible values exist for this field; guessing wrong triggers mid-project rework.",
      decide: "Accept the winning value (dismiss the superseded hit) or confirm with the client.",
    }),
  },
  {
    test: (f) => f.startsWith("non_client_speaker:"),
    severity: 85,
    build: (f, item) => {
      const speaker =
        item?.sourceSpeaker ||
        f.slice("non_client_speaker:".length).trim() ||
        "non-client";
      const roleLabel = item?.sourceRole ?? "freelancer";
      return {
        title: `Non-client suggestion (${speaker} - ${roleLabel})`,
        risk: `Spoken by ${speaker} (${roleLabel}), not the client -- cannot confirm billable scope without client sign-off.`,
        decide: `Confirm with the client, or switch ${speaker}'s speaker role to Client if misattributed.`,
      };
    },
  },
  {
    test: (f) => f.startsWith("check_negation:"),
    severity: 80,
    build: (f) => {
      const cue = f.slice("check_negation:".length).trim();
      return {
        title: cue ? `Negated clause (${cue})` : "Negated clause",
        risk: "Client explicitly deferred or rejected this item; shipping it as deliverables causes scope disputes.",
        decide: "Click Confirm Out of Scope to log the exclusion safely outside Deliverables.",
      };
    },
  },
  {
    test: (f) => f.startsWith("third_party_reference:"),
    severity: 70,
    build: (f) => {
      const ref = f.slice("third_party_reference:".length).trim();
      return {
        title: ref ? `External reference (${ref})` : "Third-party reference",
        risk: "Mentions a competitor site or past agency -- does not confirm your own scope or pricing.",
        decide: "Ask if this referenced feature or figure applies to your build and budget.",
      };
    },
  },
  {
    test: (f) => f.startsWith("conditional_hedging:"),
    severity: 68,
    build: (f) => {
      const cue = f.slice("conditional_hedging:".length).trim();
      return {
        title: cue ? `Conditional / tentative phrasing (${cue})` : "Conditional phrasing",
        risk: "Depends on an unconfirmed future condition or tentative phrasing rather than a firm commitment.",
        decide: "Confirm whether this requirement is locked for Phase 1 or deferred out of scope.",
      };
    },
  },
  {
    test: (f) => f.startsWith("auditor_implicit_assumption"),
    severity: 65,
    build: (_f, item) => ({
      title: "Hidden implementation assumption (Auditor)",
      risk:
        item?.auditorReason ||
        "Confirmed requirement implies unstated implementation scope or acceptance logic.",
      decide:
        "Keep Unclear to confirm details with the client, or click Override Auditor if already bounded.",
    }),
  },
  {
    test: (f) => f.startsWith("scope_too_broad:"),
    severity: 60,
    build: () => ({
      title: "High-level concept, not page list",
      risk: "Describes the overall product type instead of buildable pages or sections.",
      decide: "Ask for explicit named pages (Home, Pricing, Checkout, etc.) before estimating.",
    }),
  },
  {
    test: (f) => f === "weak_evidence_citation" || f === "weak_evidence",
    severity: 55,
    build: () => ({
      title: "Weak supporting phrase",
      risk: "The matched quote is too generic or pronoun-heavy to prove a firm scope commitment.",
      decide: "Keep Unclear and ask the client to state the exact requirement explicitly.",
    }),
  },
  {
    test: (f) => f.startsWith("vague_term:"),
    severity: 50,
    build: (f, item) => {
      const term = f.slice("vague_term:".length).trim();
      return {
        title: term ? `Subjective term ("${term}")` : "Vague scope language",
        risk: `Term "${term || "unclear"}" can mean very different effort levels between you and the client.`,
        decide:
          (item?.fieldId && VAGUE_DECIDE_BY_FIELD[item.fieldId]) ||
          "Define measurable expectations or examples in writing before starting.",
      };
    },
  },
  {
    test: (f) => f.startsWith("superseded_earlier_turn:"),
    severity: 25,
    build: (f, item) => {
      const newerId =
        item?.supersededByMessageId ||
        f.slice("superseded_earlier_turn:".length).trim() ||
        "later turn";
      return {
        title: `Superseded by ${newerId}`,
        risk: `Replaced chronologically by a later client update (${newerId}) so it does not trigger a false conflict.`,
        decide: "No action needed unless you intentionally want to revert to this earlier value.",
      };
    },
  },
  {
    test: (f) => f === "fallback_mode",
    severity: 20,
    build: () => ({
      title: "Matched via local rules (Offline)",
      risk: "Detected locally without semantic nuance parsing; double-check surrounding wording.",
      decide: "Verify the highlighted slice below and click Confirm if it is an explicit commitment.",
    }),
  },
];

export function getFlagCallout(
  flag: string,
  item?: CalloutItemContext
): FlagCallout | null {
  for (const rule of FLAG_CALLOUT_RULES) {
    if (!rule.test(flag)) continue;
    const body = rule.build(flag, item);
    return body ? { flag, severity: rule.severity, ...body } : null;
  }

  return {
    flag,
    severity: 30,
    title: flag.replace(/_/g, " "),
    risk: "Flagged for human verification before entering finalized deliverables.",
    decide: "Review the exact source slice and confirm, clarify, or mark N/A.",
  };
}

function getItemCallouts(item: VerifiedItem): FlagCallout[] {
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
  return getItemCallouts(item)[0] ?? null;
}
