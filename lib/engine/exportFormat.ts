import type {
  BriefAnalysis,
  ClientQuestion,
  FieldId,
  VerifiedItem,
} from "@/lib/types/brief";
import { BRIEF_SCHEMA, FIELD_META_BY_ID } from "@/lib/rules/schema";

export type ExportFormat = "plain" | "markdown";
export type QuestionScope = "full_intake" | "this_message_only";

export const BUILDABLE_DELIVERABLE_FIELDS: readonly FieldId[] = [
  "pages_sections",
  "core_features",
  "design_references",
  "technical_constraints",
];

export function isDeliverableItem(item: VerifiedItem): boolean {
  return (
    item.status === "confirmed" &&
    !item.isOutOfScope &&
    item.polarity !== "exclude"
  );
}

export function getDeliverableItems(analysis: BriefAnalysis): VerifiedItem[] {
  const items: VerifiedItem[] = [];
  for (const fieldId of BUILDABLE_DELIVERABLE_FIELDS) {
    const audit = analysis.fields[fieldId];
    if (!audit || audit.status === "na") continue;
    for (const item of audit.items) {
      if (isDeliverableItem(item)) {
        items.push(item);
      }
    }
  }
  return items;
}

export function getOutOfScopeItems(analysis: BriefAnalysis): VerifiedItem[] {
  const items: VerifiedItem[] = [];
  for (const meta of BRIEF_SCHEMA) {
    const audit = analysis.fields[meta.id];
    if (!audit || audit.status === "na") continue;
    for (const item of audit.items) {
      if (
        item.status === "confirmed" &&
        (item.isOutOfScope || item.polarity === "exclude")
      ) {
        items.push(item);
      }
    }
  }
  return items;
}

function formatFieldItemsLines(
  fieldId: FieldId,
  analysis: BriefAnalysis,
  format: ExportFormat
): string[] {
  const meta = FIELD_META_BY_ID[fieldId];
  const audit = analysis.fields[fieldId];
  const bold = (s: string) => (format === "markdown" ? `**${s}**` : s);

  if (!audit || audit.status === "missing") {
    return [`- ${bold(meta.label)}: To be confirmed`];
  }
  if (audit.status === "na") {
    return [`- ${bold(meta.label)}: N/A`];
  }

  const active = audit.items.filter(
    (item) => !(item.status === "confirmed" && (item.isOutOfScope || item.polarity === "exclude"))
  );

  if (active.length === 0) {
    return [`- ${bold(meta.label)}: See Explicitly Out of Scope`];
  }

  const lines: string[] = [];
  for (const item of active) {
    const quotePart = item.evidenceSpan
      ? ` (Source: "${item.evidenceSpan}")`
      : " (Manual entry)";
    if (item.status === "confirmed") {
      lines.push(`- ${bold(meta.label)}: ${item.value}${quotePart}`);
    } else if (item.status === "contradiction") {
      lines.push(
        `- ${bold(meta.label)} [CONTRADICTION]: ${item.value}${quotePart}`
      );
    } else if (item.status === "detected_needs_review") {
      lines.push(
        `- ${bold(meta.label)} [Detected, needs review]: ${item.value}${quotePart}`
      );
    } else {
      lines.push(`- ${bold(meta.label)} [Unclear]: ${item.value}${quotePart}`);
    }
  }
  return lines;
}

export function formatFullBrief(
  analysis: BriefAnalysis,
  format: ExportFormat
): string {
  const h1 = (s: string) => (format === "markdown" ? `# ${s}` : s.toUpperCase());
  const h2 = (s: string) => (format === "markdown" ? `## ${s}` : `\n${s.toUpperCase()}`);

  const lines: string[] = [
    h1("BriefReady Project Brief"),
    `Readiness: ${analysis.readinessScore}% (${analysis.weightedEarned}/${analysis.weightedTotal} pts) | Mode: ${analysis.mode === "hybrid" ? "Hybrid AI + Code Guards" : "Rule-Only Fallback"}`,
    "",
    h2("Scope & Deliverables"),
  ];

  for (const meta of BRIEF_SCHEMA) {
    if (meta.group === "scope_deliverables") {
      lines.push(...formatFieldItemsLines(meta.id, analysis, format));
    }
  }

  const outOfScope = getOutOfScopeItems(analysis);
  lines.push("", h2("Explicitly Out of Scope"));
  if (outOfScope.length === 0) {
    lines.push("- None confirmed");
  } else {
    for (const item of outOfScope) {
      const label = FIELD_META_BY_ID[item.fieldId].label;
      const quote = item.evidenceSpan ? ` (Source: "${item.evidenceSpan}")` : "";
      lines.push(`- ${label}: ${item.value}${quote}`);
    }
  }

  lines.push("", h2("Commercial & Delivery Terms"));
  for (const meta of BRIEF_SCHEMA) {
    if (meta.group === "commercial_delivery") {
      lines.push(...formatFieldItemsLines(meta.id, analysis, format));
    }
  }

  const unresolved = BRIEF_SCHEMA.filter((meta) => {
    const status = analysis.fields[meta.id]?.status ?? "missing";
    return status !== "confirmed" && status !== "na";
  });

  lines.push("", h2("Unresolved / To Be Confirmed"));
  if (unresolved.length === 0) {
    lines.push("- All fields resolved");
  } else {
    for (const meta of unresolved) {
      const status = analysis.fields[meta.id].status;
      lines.push(`- ${meta.label}: ${status === "missing" ? "To be confirmed" : status}`);
    }
  }

  return lines.join("\n").trim();
}

export function formatDeliverablesChecklist(
  analysis: BriefAnalysis,
  format: ExportFormat,
  checkedMap: Record<string, boolean> = {}
): string {
  const deliverables = getDeliverableItems(analysis);
  if (deliverables.length === 0) {
    return "No confirmed deliverables yet. BriefReady never invents unconfirmed deliverables.";
  }

  const header =
    format === "markdown"
      ? "# Confirmed Deliverables Checklist\n"
      : "CONFIRMED DELIVERABLES CHECKLIST\n";

  const lines: string[] = [header];
  for (const fieldId of BUILDABLE_DELIVERABLE_FIELDS) {
    const fieldItems = deliverables.filter((item) => item.fieldId === fieldId);
    if (fieldItems.length === 0) continue;
    const label = FIELD_META_BY_ID[fieldId].label;
    lines.push(format === "markdown" ? `## ${label}` : `${label}:`);
    for (const item of fieldItems) {
      const mark = checkedMap[item.id] ? "x" : " ";
      const quote = item.evidenceSpan ? ` (Source: "${item.evidenceSpan}")` : "";
      lines.push(`- [${mark}] ${item.value}${quote}`);
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}

export function filterQuestionsByScope(
  questions: readonly ClientQuestion[],
  scope: QuestionScope
): ClientQuestion[] {
  if (scope === "full_intake") {
    return [...questions];
  }
  return questions.filter(
    (q) => q.id.startsWith("q_custom_") || q.status !== "missing"
  );
}

export function formatClientQuestionsEmail(
  analysis: BriefAnalysis,
  format: ExportFormat,
  scope: QuestionScope = "full_intake"
): string {
  const selected = filterQuestionsByScope(analysis.questions, scope).filter(
    (q) => q.selected
  );
  if (selected.length === 0) {
    return "No client questions selected.";
  }

  const greeting =
    format === "markdown"
      ? "Subject: Quick questions before we finalize scope and quote\n\nHi there,\n\nThanks for sending over the project details! Before I prepare an accurate timeline and quote, could you confirm a few quick points?"
      : "Subject: Quick questions before we finalize scope and quote\n\nHi there,\n\nThanks for sending over the project details! Before I prepare an accurate timeline and quote, could you confirm a few quick points?";

  const numbered = selected.map((q, idx) => `${idx + 1}. ${q.text}`);

  const closing =
    "Once we confirm these details, I can share a clear deliverables breakdown and fixed timeline.\n\nBest regards,";

  return [greeting, "", numbered.join("\n"), "", closing].join("\n");
}
