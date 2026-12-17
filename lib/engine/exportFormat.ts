import type {
  BriefAnalysis,
  ClientQuestion,
  FieldId,
  VerifiedItem,
} from "@/lib/types/brief";
import { BRIEF_SCHEMA, FIELD_META_BY_ID } from "@/lib/rules/schema";

export type ExportFormat = "plain" | "markdown";
export type EmailTone = "professional" | "friendly" | "concise";
export type QuestionScope = "full_intake" | "this_message_only";

export const DEFAULT_EMAIL_COPY: Record<
  EmailTone,
  { opening: string; closing: string }
> = {
  professional: {
    opening:
      "Thanks for sending over the project details! Before I prepare an accurate timeline and quote, could you confirm a few quick points?",
    closing:
      "Once we confirm these details, I can share a clear deliverables breakdown and fixed timeline.\n\nBest regards,",
  },
  friendly: {
    opening:
      "Thanks so much for reaching out about your project! Before I put together your timeline and estimate, could you clarify a few quick things?",
    closing:
      "Once we lock these in, I will send over a clear deliverables breakdown and launch plan.\n\nLooking forward to working together,",
  },
  concise: {
    opening: "Before finalizing scope and timeline, please confirm:",
    closing:
      "Once confirmed, I will send the deliverables breakdown and schedule.\n\nThanks,",
  },
};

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
  format: ExportFormat,
  includeMessageTags = false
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
    (item) =>
      !item.isSuperseded &&
      item.status !== "na" &&
      !(
        item.status === "confirmed" &&
        (item.isOutOfScope || item.polarity === "exclude")
      )
  );

  if (active.length === 0) {
    return [`- ${bold(meta.label)}: See Explicitly Out of Scope`];
  }

  const lines: string[] = [];
  for (const item of active) {
    const msgTag =
      includeMessageTags && item.sourceMessageId
        ? ` [${item.sourceMessageId}]`
        : "";
    const quotePart = item.evidenceSpan
      ? ` (Source: "${item.evidenceSpan}")`
      : " (Manual entry)";
    if (item.status === "confirmed") {
      lines.push(`- ${bold(meta.label)}: ${item.value}${msgTag}${quotePart}`);
    } else if (item.status === "contradiction") {
      lines.push(
        `- ${bold(meta.label)} [CONTRADICTION]: ${item.value}${msgTag}${quotePart}`
      );
    } else if (item.status === "detected_needs_review") {
      lines.push(
        `- ${bold(meta.label)} [Detected, needs review]: ${item.value}${msgTag}${quotePart}`
      );
    } else {
      lines.push(
        `- ${bold(meta.label)} [Unclear]: ${item.value}${msgTag}${quotePart}`
      );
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
  const includeMessageTags = (analysis.messages?.length ?? 0) > 1;

  const lines: string[] = [
    h1("BriefReady Project Brief"),
    `Readiness: ${analysis.readinessScore}% (${analysis.weightedEarned}/${analysis.weightedTotal} pts) | Mode: ${analysis.mode === "hybrid" ? "Hybrid AI + Code Guards" : "Rule-Only Fallback"}`,
    "",
    h2("Scope & Deliverables"),
  ];

  for (const meta of BRIEF_SCHEMA) {
    if (meta.group === "scope_deliverables") {
      lines.push(
        ...formatFieldItemsLines(meta.id, analysis, format, includeMessageTags)
      );
    }
  }

  const outOfScope = getOutOfScopeItems(analysis);
  lines.push("", h2("Explicitly Out of Scope"));
  if (outOfScope.length === 0) {
    lines.push("- None confirmed");
  } else {
    for (const item of outOfScope) {
      const label = FIELD_META_BY_ID[item.fieldId].label;
      const msgTag =
        includeMessageTags && item.sourceMessageId
          ? ` [${item.sourceMessageId}]`
          : "";
      const quote = item.evidenceSpan ? ` (Source: "${item.evidenceSpan}")` : "";
      lines.push(`- ${label}: ${item.value}${msgTag}${quote}`);
    }
  }

  lines.push("", h2("Commercial & Delivery Terms"));
  for (const meta of BRIEF_SCHEMA) {
    if (meta.group === "commercial_delivery") {
      lines.push(
        ...formatFieldItemsLines(meta.id, analysis, format, includeMessageTags)
      );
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

  const includeMessageTags = (analysis.messages?.length ?? 0) > 1;
  const lines: string[] = [header];
  for (const fieldId of BUILDABLE_DELIVERABLE_FIELDS) {
    const fieldItems = deliverables.filter((item) => item.fieldId === fieldId);
    if (fieldItems.length === 0) continue;
    const label = FIELD_META_BY_ID[fieldId].label;
    lines.push(format === "markdown" ? `## ${label}` : `${label}:`);
    for (const item of fieldItems) {
      const mark = checkedMap[item.id] ? "x" : " ";
      const msgTag =
        includeMessageTags && item.sourceMessageId
          ? ` [${item.sourceMessageId}]`
          : "";
      const quote = item.evidenceSpan ? ` (Source: "${item.evidenceSpan}")` : "";
      lines.push(`- [${mark}] ${item.value}${msgTag}${quote}`);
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

export interface EmailDraftOptions {
  tone?: EmailTone;
  opening?: string;
  closing?: string;
}

export function formatClientQuestionsEmail(
  analysis: BriefAnalysis,
  format: ExportFormat,
  scope: QuestionScope = "full_intake",
  options?: EmailDraftOptions
): string {
  const selected = filterQuestionsByScope(analysis.questions, scope).filter(
    (q) => q.selected
  );
  if (selected.length === 0) {
    return "No client questions selected.";
  }

  const tone: EmailTone = options?.tone ?? "professional";
  const defaults = DEFAULT_EMAIL_COPY[tone];
  const openingText =
    options?.opening !== undefined && options.opening.trim().length > 0
      ? options.opening.trim()
      : defaults.opening;
  const closingText =
    options?.closing !== undefined && options.closing.trim().length > 0
      ? options.closing.trim()
      : defaults.closing;

  const greetingHeader =
    format === "markdown"
      ? `**Subject:** Quick questions before we finalize scope and quote\n\nHi there,\n\n${openingText}`
      : `Subject: Quick questions before we finalize scope and quote\n\nHi there,\n\n${openingText}`;

  const numbered = selected.map((q, idx) => {
    if (format === "markdown") {
      const label = FIELD_META_BY_ID[q.fieldId]?.label ?? q.fieldId;
      return `${idx + 1}. **${label}** (*${q.priority} priority*): ${q.text}`;
    }
    return `${idx + 1}. ${q.text}`;
  });

  return [greetingHeader, "", numbered.join("\n"), "", closingText].join("\n");
}

export function formatAnalysisJson(
  analysis: BriefAnalysis,
  checklistChecked: Record<string, boolean> = {},
  scope: QuestionScope = "full_intake",
  emailOptions?: EmailDraftOptions
): string {
  const deliverables = getDeliverableItems(analysis).map((item) => ({
    ...item,
    completed: Boolean(checklistChecked[item.id]),
  }));
  const outOfScope = getOutOfScopeItems(analysis);
  const scopedQuestions = filterQuestionsByScope(analysis.questions, scope);

  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      mode: analysis.mode,
      readinessScore: analysis.readinessScore,
      weightedEarned: analysis.weightedEarned,
      weightedTotal: analysis.weightedTotal,
      fields: analysis.fields,
      deliverables,
      outOfScope,
      questions: scopedQuestions,
      emailDraft: formatClientQuestionsEmail(analysis, "plain", scope, emailOptions),
      uncoveredSentences: analysis.uncoveredSentences ?? [],
      ...(analysis.messages ? { messages: analysis.messages } : {}),
      ...(analysis.mergeHistory ? { mergeHistory: analysis.mergeHistory } : {}),
    },
    null,
    2
  );
}
