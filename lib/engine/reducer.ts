import {
  FIELD_IDS,
  type AuditorBackend,
  type AuditorSource,
  type AuditorSummary,
  type AuditVerdictItem,
  type BriefAnalysis,
  type ClientQuestion,
  type FieldAudit,
  type FieldId,
  type SourceRole,
  type ThreadSpeaker,
  type VerifiedItem,
} from "@/lib/types/brief";
import { FIELD_META_BY_ID } from "@/lib/rules/schema";
import { mapOriginalSpanToMasked } from "@/lib/engine/masker";
import {
  applyThreadGovernanceToFields,
  deriveFieldStatus,
  hasSafetyFlags,
} from "@/lib/engine/guards";
import { isAuditableItem } from "@/lib/engine/auditor";
import { isUsableQuestion } from "@/lib/engine/questions";
import {
  distillThreadForAnalysis,
  mapOriginalSpanToDistilled,
  MAX_DISTILLED_CHARS,
} from "@/lib/engine/threadDistiller";
import { parseMessageThread } from "@/lib/engine/threadParser";
import {
  DEFAULT_EMAIL_COPY,
  type EmailTone,
  type QuestionScope,
} from "@/lib/engine/exportFormat";
import {
  buildPrioritizedQuestions,
  calculateReadiness,
} from "@/lib/engine/readiness";
import {
  collectVerifiedOriginalRanges,
  findUncoveredSentences,
} from "@/lib/engine/uncovered";

export type WorkspaceTab = "brief" | "deliverables" | "questions";
export type { QuestionScope };

export interface WorkspaceState {
  analysis: BriefAnalysis | null;
  fallbackReason?: string;
  priorFieldSnapshots: Partial<Record<FieldId, FieldAudit>>;
  checklistChecked: Record<string, boolean>;
  activeTab: WorkspaceTab;
  activeItemId: string | null;
  focusedQuestionId: string | null;
  questionScope: QuestionScope;
  dismissedGapChipIds: string[];
  emailTone: EmailTone;
  emailOpening: string;
  emailClosing: string;
  lastMergeUndoSnapshot?: {
    analysis: BriefAnalysis;
    priorFieldSnapshots: Partial<Record<FieldId, FieldAudit>>;
    activeItemId: string | null;
  } | null;
}

export const initialWorkspaceState: WorkspaceState = {
  analysis: null,
  fallbackReason: undefined,
  priorFieldSnapshots: {},
  checklistChecked: {},
  activeTab: "brief",
  activeItemId: null,
  focusedQuestionId: null,
  questionScope: "full_intake",
  dismissedGapChipIds: [],
  emailTone: "professional",
  emailOpening: DEFAULT_EMAIL_COPY.professional.opening,
  emailClosing: DEFAULT_EMAIL_COPY.professional.closing,
  lastMergeUndoSnapshot: null,
};

export type WorkspaceAction =
  | { type: "SET_ANALYSIS"; analysis: BriefAnalysis; fallbackReason?: string }
  | { type: "CLEAR_ANALYSIS" }
  | { type: "ACCEPT_AS_DELIVERABLE"; fieldId: FieldId; itemId: string }
  | { type: "CONFIRM_OUT_OF_SCOPE"; fieldId: FieldId; itemId: string }
  | { type: "DOWNGRADE_TO_UNCLEAR"; fieldId: FieldId; itemId: string }
  | { type: "DISMISS_ITEM"; fieldId: FieldId; itemId: string }
  | { type: "EDIT_ITEM_VALUE"; fieldId: FieldId; itemId: string; value: string }
  | { type: "RESTORE_ITEM_VALUE"; fieldId: FieldId; itemId: string }
  | { type: "MARK_FIELD_NA"; fieldId: FieldId }
  | { type: "SET_MANUAL_FIELD_VALUE"; fieldId: FieldId; value: string }
  | {
      type: "ADD_ITEM_FROM_UNCOVERED";
      fieldId: FieldId;
      text: string;
      start: number;
      end: number;
      messageId?: string;
    }
  | { type: "DISMISS_GAP_CHIP"; chipId: string }
  | { type: "ADD_GAP_QUESTION"; chipId: string; fieldId: FieldId; text: string }
  | { type: "TOGGLE_QUESTION"; id: string }
  | { type: "EDIT_QUESTION"; id: string; text: string }
  | { type: "REORDER_QUESTION"; id: string; direction: "up" | "down" }
  | { type: "ADD_CUSTOM_QUESTION"; text: string; fieldId?: FieldId }
  | { type: "FOCUS_QUESTION_FOR_ITEM"; fieldId: FieldId; itemId: string }
  | {
      type: "SET_EMAIL_PREFS";
      tone?: EmailTone;
      opening?: string;
      closing?: string;
    }
  | { type: "SET_ACTIVE_TAB"; tab: WorkspaceTab }
  | { type: "SET_ACTIVE_ITEM"; itemId: string | null }
  | { type: "TOGGLE_CHECKLIST_ITEM"; itemId: string }
  | { type: "SET_QUESTION_SCOPE"; scope: QuestionScope }
  | { type: "CONFIRM_ALL_CLEAN_FALLBACK" }
  | {
      type: "SET_AUDITOR_STATUS";
      status: AuditorSummary["status"];
      source?: AuditorSource;
      notice?: string;
    }
  | {
      type: "APPLY_AUDITOR_VERDICTS";
      verdicts: readonly AuditVerdictItem[];
      source: AuditorSource;
      backend?: AuditorBackend;
      status?: AuditorSummary["status"];
      durationMs?: number;
      notice?: string;
    }
  | { type: "OVERRIDE_AUDITOR_KEEP"; fieldId: FieldId; itemId: string }
  | { type: "UPDATE_SPEAKER_ROLE"; speaker: string; role: SourceRole }
  | {
      type: "APPLY_REPLY_MERGE";
      mergedAnalysis: BriefAnalysis;
      retiredQuestionIds?: readonly string[];
      focusItemId?: string | null;
    }
  | { type: "UNDO_LAST_MERGE" };

export function countCleanFallbackHits(
  analysis: BriefAnalysis | null
): number {
  if (!analysis) return 0;
  let count = 0;
  for (const fieldId of FIELD_IDS) {
    const field = analysis.fields[fieldId];
    if (field.status === "na") continue;
    for (const item of field.items) {
      if (
        item.status === "detected_needs_review" &&
        !hasSafetyFlags(item.flags) &&
        item.polarity !== "exclude"
      ) {
        count += 1;
      }
    }
  }
  return count;
}

function syncQuestions(
  fields: Record<FieldId, FieldAudit>,
  existingQuestions: readonly ClientQuestion[]
): ClientQuestion[] {
  const freshAuto = buildPrioritizedQuestions(fields);
  const freshById = new Map(freshAuto.map((q) => [q.id, q]));

  const preserved: ClientQuestion[] = [];
  const seenIds = new Set<string>();

  for (const prev of existingQuestions) {
    if (prev.id.startsWith("q_custom_")) {
      preserved.push(prev);
      seenIds.add(prev.id);
      continue;
    }

    const updated = freshById.get(prev.id);
    if (!updated) {
      continue;
    }

    preserved.push({
      ...updated,
      text: prev.text,
      selected: prev.selected,
    });
    seenIds.add(prev.id);
  }

  for (const fresh of freshAuto) {
    if (!seenIds.has(fresh.id)) {
      preserved.push(fresh);
    }
  }

  return preserved;
}

function recountAuditorSummary(
  fields: Record<FieldId, FieldAudit>,
  prev?: AuditorSummary
): AuditorSummary | undefined {
  if (!prev) return undefined;
  let downgradedCount = 0;
  let keptCount = 0;
  for (const fieldId of FIELD_IDS) {
    for (const item of fields[fieldId].items) {
      if (item.isSuperseded) continue;
      if (item.auditorVerdict === "downgrade") {
        downgradedCount += 1;
      } else if (item.auditorVerdict === "keep") {
        keptCount += 1;
      }
    }
  }
  return {
    ...prev,
    checkedCount: downgradedCount + keptCount,
    downgradedCount,
    keptCount,
  };
}

function filterFieldsForM1Coverage(
  fields: Record<FieldId, FieldAudit>
): Record<FieldId, FieldAudit> {
  const out = {} as Record<FieldId, FieldAudit>;
  for (const fieldId of FIELD_IDS) {
    const audit = fields[fieldId];
    out[fieldId] = {
      fieldId,
      status: audit.status,
      items: audit.items.filter(
        (i) => !i.sourceMessageId || !/^M([2-9]|\d{2,})$/.test(i.sourceMessageId)
      ),
    };
  }
  return out;
}

function recomputeAfterFieldChange(
  state: WorkspaceState,
  nextFields: Record<FieldId, FieldAudit>,
  extra?: Partial<WorkspaceState>
): WorkspaceState {
  if (!state.analysis) return state;
  const { readinessScore, weightedEarned, weightedTotal } =
    calculateReadiness(nextFields);
  const nextQuestions = syncQuestions(nextFields, state.analysis.questions);
  const coverageFields =
    state.analysis.messages && state.analysis.messages.length > 1
      ? filterFieldsForM1Coverage(nextFields)
      : nextFields;
  const uncoveredSentences = findUncoveredSentences(
    state.analysis.originalText,
    collectVerifiedOriginalRanges(coverageFields)
  );

  return {
    ...state,
    ...extra,
    analysis: {
      ...state.analysis,
      fields: nextFields,
      readinessScore,
      weightedEarned,
      weightedTotal,
      questions: nextQuestions,
      uncoveredSentences,
    },
  };
}

function updateItemInField(
  fields: Record<FieldId, FieldAudit>,
  fieldId: FieldId,
  itemId: string,
  updater: (item: VerifiedItem) => VerifiedItem
): Record<FieldId, FieldAudit> {
  const current = fields[fieldId];
  const nextItems = current.items.map((item) =>
    item.id === itemId ? updater(item) : item
  );
  return {
    ...fields,
    [fieldId]: {
      fieldId,
      status: deriveFieldStatus(nextItems),
      items: nextItems,
    },
  };
}

export function briefReducer(
  state: WorkspaceState,
  action: WorkspaceAction
): WorkspaceState {
  switch (action.type) {
    case "SET_ANALYSIS":
      return {
        ...initialWorkspaceState,
        analysis: action.analysis,
        fallbackReason: action.fallbackReason,
        emailTone: state.emailTone,
        emailOpening: state.emailOpening,
        emailClosing: state.emailClosing,
      };

    case "CLEAR_ANALYSIS":
      return initialWorkspaceState;

    case "SET_ACTIVE_TAB":
      return { ...state, activeTab: action.tab };

    case "SET_ACTIVE_ITEM":
      return { ...state, activeItemId: action.itemId };

    case "SET_QUESTION_SCOPE": {
      if (!state.analysis || action.scope === "full_intake") {
        return { ...state, questionScope: action.scope };
      }
      let msgSelected = 0;
      const updatedQuestions = state.analysis.questions.map((q) => {
        if (q.status === "missing" && !q.id.startsWith("q_custom_")) {
          return q;
        }
        if (msgSelected < 7) {
          msgSelected += 1;
          return { ...q, selected: true };
        }
        return q;
      });
      return {
        ...state,
        questionScope: action.scope,
        analysis: {
          ...state.analysis,
          questions: updatedQuestions,
        },
      };
    }

    case "TOGGLE_CHECKLIST_ITEM":
      return {
        ...state,
        checklistChecked: {
          ...state.checklistChecked,
          [action.itemId]: !state.checklistChecked[action.itemId],
        },
      };

    case "ACCEPT_AS_DELIVERABLE": {
      if (!state.analysis) return state;
      const currentField = state.analysis.fields[action.fieldId];
      const meta = FIELD_META_BY_ID[action.fieldId];
      const resolveContradiction =
        meta.cardinality === "single" &&
        currentField.items.some((i) => i.status === "contradiction");

      const nextItems = currentField.items.map((item) => {
        if (item.id === action.itemId) {
          const wasAuditorDowngrade = item.auditorVerdict === "downgrade";
          return {
            ...item,
            status: "confirmed" as const,
            polarity: "include" as const,
            isOutOfScope: false,
            flags: [],
            preAuditStatus: undefined,
            auditorVerdict: wasAuditorDowngrade
              ? ("keep" as const)
              : item.auditorVerdict,
            auditorOverriddenByUser: wasAuditorDowngrade
              ? true
              : item.auditorOverriddenByUser,
          };
        }
        if (resolveContradiction && item.status === "contradiction") {
          return {
            ...item,
            status: "na" as const,
            flags: item.flags.filter((f) => f !== "conflicting_values"),
          };
        }
        return item;
      });

      const nextFields = {
        ...state.analysis.fields,
        [action.fieldId]: {
          fieldId: action.fieldId,
          status: deriveFieldStatus(nextItems),
          items: nextItems,
        },
      };
      const updated = recomputeAfterFieldChange(state, nextFields);
      if (!updated.analysis?.auditor) return updated;
      return {
        ...updated,
        analysis: {
          ...updated.analysis,
          auditor: recountAuditorSummary(nextFields, updated.analysis.auditor),
        },
      };
    }

    case "DISMISS_ITEM": {
      if (!state.analysis) return state;
      const currentField = state.analysis.fields[action.fieldId];
      const meta = FIELD_META_BY_ID[action.fieldId];
      let nextItems = currentField.items.filter(
        (item) => item.id !== action.itemId
      );

      if (meta.cardinality === "single") {
        const remainingContradictions = nextItems.filter(
          (i) => i.status === "contradiction"
        );
        if (remainingContradictions.length === 1) {
          nextItems = nextItems.map((item) => {
            if (item.status !== "contradiction") return item;
            const cleanedFlags = item.flags.filter(
              (f) => f !== "conflicting_values"
            );
            const restoredStatus =
              cleanedFlags.length > 0 || item.polarity === "exclude"
                ? ("unclear" as const)
                : ("confirmed" as const);
            return {
              ...item,
              status: restoredStatus,
              flags: cleanedFlags,
            };
          });
        }
      }

      const nextFields = {
        ...state.analysis.fields,
        [action.fieldId]: {
          fieldId: action.fieldId,
          status: deriveFieldStatus(nextItems),
          items: nextItems,
        },
      };
      return recomputeAfterFieldChange(state, nextFields);
    }

    case "CONFIRM_OUT_OF_SCOPE": {
      if (!state.analysis) return state;
      const nextFields = updateItemInField(
        state.analysis.fields,
        action.fieldId,
        action.itemId,
        (item) => ({
          ...item,
          status: "confirmed",
          polarity: "exclude",
          isOutOfScope: true,
          flags: [],
        })
      );
      return recomputeAfterFieldChange(state, nextFields);
    }

    case "DOWNGRADE_TO_UNCLEAR": {
      if (!state.analysis) return state;
      const fallbackQ = FIELD_META_BY_ID[action.fieldId].defaultQuestion;
      const nextFields = updateItemInField(
        state.analysis.fields,
        action.fieldId,
        action.itemId,
        (item) => ({
          ...item,
          status: "unclear",
          question: item.question || fallbackQ,
        })
      );
      return recomputeAfterFieldChange(state, nextFields);
    }

    case "EDIT_ITEM_VALUE": {
      if (!state.analysis) return state;
      const nextValue = action.value;
      const nextFields = updateItemInField(
        state.analysis.fields,
        action.fieldId,
        action.itemId,
        (item) => {
          const baseline = item.originalValue ?? item.value;
          const edited = nextValue !== baseline;
          return {
            ...item,
            value: nextValue,
            originalValue: edited ? baseline : undefined,
            userEdited: edited ? true : undefined,
          };
        }
      );
      return recomputeAfterFieldChange(state, nextFields);
    }

    case "RESTORE_ITEM_VALUE": {
      if (!state.analysis) return state;
      const nextFields = updateItemInField(
        state.analysis.fields,
        action.fieldId,
        action.itemId,
        (item) => {
          if (item.originalValue === undefined) return item;
          return {
            ...item,
            value: item.originalValue,
            originalValue: undefined,
            userEdited: undefined,
          };
        }
      );
      return recomputeAfterFieldChange(state, nextFields);
    }

    case "MARK_FIELD_NA": {
      if (!state.analysis) return state;
      const current = state.analysis.fields[action.fieldId];

      if (current.status === "na") {
        const snapshot = state.priorFieldSnapshots[action.fieldId];
        const restored: FieldAudit = snapshot
          ? {
              ...snapshot,
              status: deriveFieldStatus(snapshot.items),
            }
          : {
              fieldId: action.fieldId,
              status: "missing",
              items: [],
            };
        const nextSnapshots = { ...state.priorFieldSnapshots };
        delete nextSnapshots[action.fieldId];
        const nextFields = {
          ...state.analysis.fields,
          [action.fieldId]: restored,
        };
        return recomputeAfterFieldChange(state, nextFields, {
          priorFieldSnapshots: nextSnapshots,
        });
      }

      const snapshotCopy: FieldAudit = {
        fieldId: current.fieldId,
        status: current.status,
        items: current.items.map((item) => ({
          ...item,
          flags: [...item.flags],
        })),
      };
      const naItems = current.items.map((item) => ({
        ...item,
        status: "na" as const,
      }));
      const nextFields = {
        ...state.analysis.fields,
        [action.fieldId]: {
          fieldId: action.fieldId,
          status: "na" as const,
          items: naItems,
        },
      };
      return recomputeAfterFieldChange(state, nextFields, {
        priorFieldSnapshots: {
          ...state.priorFieldSnapshots,
          [action.fieldId]: snapshotCopy,
        },
      });
    }

    case "SET_MANUAL_FIELD_VALUE": {
      if (!state.analysis) return state;
      const trimmed = action.value.trim();
      if (!trimmed) return state;
      const current = state.analysis.fields[action.fieldId];
      const existingManual = current.items.find((i) =>
        i.flags.includes("manual_user_entry")
      );
      const manualItem: VerifiedItem = existingManual
        ? {
            ...existingManual,
            value: trimmed,
            status: "confirmed",
            polarity: "include",
            isOutOfScope: false,
          }
        : {
            id: `manual_${action.fieldId}_${current.items.length + 1}`,
            fieldId: action.fieldId,
            value: trimmed,
            polarity: "include",
            status: "confirmed",
            evidenceSpan: "",
            maskedStart: 0,
            maskedEnd: 0,
            origStart: 0,
            origEnd: 0,
            contextClause: "",
            flags: ["manual_user_entry"],
            isOutOfScope: false,
          };

      const nextItems = existingManual
        ? current.items.map((i) => (i.id === existingManual.id ? manualItem : i))
        : [...current.items, manualItem];

      const nextFields = {
        ...state.analysis.fields,
        [action.fieldId]: {
          fieldId: action.fieldId,
          status: deriveFieldStatus(nextItems),
          items: nextItems,
        },
      };
      return recomputeAfterFieldChange(state, nextFields);
    }

    case "TOGGLE_QUESTION": {
      if (!state.analysis) return state;
      return {
        ...state,
        analysis: {
          ...state.analysis,
          questions: state.analysis.questions.map((q) =>
            q.id === action.id ? { ...q, selected: !q.selected } : q
          ),
        },
      };
    }

    case "EDIT_QUESTION": {
      if (!state.analysis) return state;
      return {
        ...state,
        analysis: {
          ...state.analysis,
          questions: state.analysis.questions.map((q) =>
            q.id === action.id ? { ...q, text: action.text } : q
          ),
        },
      };
    }

    case "REORDER_QUESTION": {
      if (!state.analysis) return state;
      const questions = [...state.analysis.questions];
      const index = questions.findIndex((q) => q.id === action.id);
      if (index === -1) return state;
      const targetIndex = action.direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= questions.length) return state;

      const [moved] = questions.splice(index, 1);
      questions.splice(targetIndex, 0, moved);

      return {
        ...state,
        analysis: {
          ...state.analysis,
          questions,
        },
      };
    }

    case "ADD_CUSTOM_QUESTION": {
      if (!state.analysis) return state;
      const trimmed = action.text.trim();
      if (!trimmed) return state;
      const fieldId = action.fieldId ?? FIELD_IDS[0];
      const customId = `q_custom_${state.analysis.questions.length + 1}_${Date.now()}`;
      const customQuestion: ClientQuestion = {
        id: customId,
        fieldId,
        priority: FIELD_META_BY_ID[fieldId].priority,
        status: "unclear",
        text: trimmed,
        selected: true,
      };
      return {
        ...state,
        focusedQuestionId: customId,
        analysis: {
          ...state.analysis,
          questions: [...state.analysis.questions, customQuestion],
        },
      };
    }

    case "FOCUS_QUESTION_FOR_ITEM": {
      if (!state.analysis) return state;
      const qId = `q_${action.fieldId}`;
      const meta = FIELD_META_BY_ID[action.fieldId];
      const currentField = state.analysis.fields[action.fieldId];
      const targetItem = currentField.items.find((i) => i.id === action.itemId);

      const nextFields =
        targetItem && targetItem.status === "confirmed"
          ? updateItemInField(
              state.analysis.fields,
              action.fieldId,
              action.itemId,
              (item) => ({
                ...item,
                status: "unclear",
                question: item.question || meta.defaultQuestion,
              })
            )
          : state.analysis.fields;

      const recomputed = recomputeAfterFieldChange(state, nextFields, {
        activeTab: "questions",
        focusedQuestionId: qId,
      });

      if (!recomputed.analysis) return recomputed;

      const hasQuestion = recomputed.analysis.questions.some(
        (q) => q.id === qId
      );
      const nextQuestions = hasQuestion
        ? recomputed.analysis.questions.map((q) =>
            q.id === qId ? { ...q, selected: true } : q
          )
        : [
            ...recomputed.analysis.questions,
            {
              id: qId,
              fieldId: action.fieldId,
              priority: meta.priority,
              status: "unclear" as const,
              text: targetItem?.question || meta.defaultQuestion,
              selected: true,
            },
          ];

      return {
        ...recomputed,
        analysis: {
          ...recomputed.analysis,
          questions: nextQuestions,
        },
      };
    }

    case "CONFIRM_ALL_CLEAN_FALLBACK": {
      if (!state.analysis) return state;
      const nextFields = { ...state.analysis.fields };
      let changed = false;

      for (const fieldId of FIELD_IDS) {
        const field = nextFields[fieldId];
        if (field.status === "na") continue;
        let fieldChanged = false;
        const nextItems = field.items.map((item) => {
          if (
            item.status === "detected_needs_review" &&
            !hasSafetyFlags(item.flags) &&
            item.polarity !== "exclude"
          ) {
            fieldChanged = true;
            changed = true;
            return {
              ...item,
              status: "confirmed" as const,
            };
          }
          return item;
        });
        if (fieldChanged) {
          nextFields[fieldId] = {
            ...field,
            status: deriveFieldStatus(nextItems),
            items: nextItems,
          };
        }
      }

      if (!changed) return state;
      return recomputeAfterFieldChange(state, nextFields);
    }

    case "ADD_ITEM_FROM_UNCOVERED": {
      if (!state.analysis) return state;
      const trimmed = action.text.trim();
      if (!trimmed) return state;
      const current = state.analysis.fields[action.fieldId];
      const msgPrefix =
        action.messageId && action.messageId !== "M1"
          ? `${action.messageId}_`
          : "";
      const itemId = `uncovered_${msgPrefix}${action.fieldId}_${action.start}_${action.end}`;
      if (current.items.some((i) => i.id === itemId)) {
        return { ...state, activeItemId: itemId };
      }

      let maskedStart = 0;
      let maskedEnd = 0;
      const targetMsgRecord =
        action.messageId && action.messageId !== "M1"
          ? state.analysis.messages?.find((m) => m.id === action.messageId)
          : undefined;
      const matchingTurn =
        !targetMsgRecord && state.analysis.thread?.isThread
          ? state.analysis.thread.turns.find(
              (t) => action.start < t.end && t.start < action.end
            )
          : undefined;

      if (targetMsgRecord) {
        const mapped = mapOriginalSpanToMasked(
          action.start,
          action.end,
          targetMsgRecord.replacements,
          targetMsgRecord.maskedText
        );
        maskedStart = mapped.maskedStart;
        maskedEnd = mapped.maskedEnd;
      } else if (state.analysis.thread?.isThread) {
        const roleOverrides: Record<string, SourceRole> = {};
        for (const sp of state.analysis.thread.speakers) {
          roleOverrides[sp.name] = sp.role;
        }
        const reparsed = parseMessageThread(
          state.analysis.originalText,
          roleOverrides
        );
        const distilled = distillThreadForAnalysis(
          reparsed,
          MAX_DISTILLED_CHARS
        );
        const dSpan = mapOriginalSpanToDistilled(
          action.start,
          action.end,
          distilled.segments,
          distilled.distilledText
        );
        if (dSpan.distilledEnd > dSpan.distilledStart) {
          const mapped = mapOriginalSpanToMasked(
            dSpan.distilledStart,
            dSpan.distilledEnd,
            state.analysis.replacements,
            state.analysis.maskedText
          );
          maskedStart = mapped.maskedStart;
          maskedEnd = mapped.maskedEnd;
        }
      } else {
        const mapped = mapOriginalSpanToMasked(
          action.start,
          action.end,
          state.analysis.replacements,
          state.analysis.maskedText
        );
        maskedStart = mapped.maskedStart;
        maskedEnd = mapped.maskedEnd;
      }

      const promotedItem: VerifiedItem = {
        id: itemId,
        fieldId: action.fieldId,
        value: trimmed,
        polarity: "include",
        status: "confirmed",
        evidenceSpan: trimmed,
        maskedStart,
        maskedEnd,
        origStart: action.start,
        origEnd: action.end,
        contextClause: trimmed,
        flags: ["manual_user_promotion"],
        isOutOfScope: false,
        ...(targetMsgRecord
          ? {
              sourceMessageId: targetMsgRecord.id,
              sourceSpeaker: "Client",
              sourceRole: "client" as const,
            }
          : matchingTurn
            ? {
                sourceMessageId: matchingTurn.id,
                sourceSpeaker: matchingTurn.speaker,
                sourceRole: matchingTurn.role,
              }
            : state.analysis.messages && state.analysis.messages.length > 0
              ? {
                  sourceMessageId: "M1",
                  sourceSpeaker: "Client",
                  sourceRole: "client" as const,
                }
              : {}),
      };
      const nextItems = [...current.items, promotedItem];
      const nextFields = {
        ...state.analysis.fields,
        [action.fieldId]: {
          fieldId: action.fieldId,
          status: deriveFieldStatus(nextItems),
          items: nextItems,
        },
      };
      return recomputeAfterFieldChange(state, nextFields, {
        activeItemId: itemId,
      });
    }

    case "DISMISS_GAP_CHIP": {
      if (state.dismissedGapChipIds.includes(action.chipId)) {
        return state;
      }
      return {
        ...state,
        dismissedGapChipIds: [...state.dismissedGapChipIds, action.chipId],
      };
    }

    case "ADD_GAP_QUESTION": {
      if (!state.analysis) return state;
      const trimmed = action.text.trim();
      if (!trimmed) return state;
      const customId = `q_custom_gap_${action.chipId}`;
      const alreadyExists = state.analysis.questions.some(
        (q) => q.id === customId || q.text.toLowerCase() === trimmed.toLowerCase()
      );
      const nextDismissed = state.dismissedGapChipIds.includes(action.chipId)
        ? state.dismissedGapChipIds
        : [...state.dismissedGapChipIds, action.chipId];
      if (alreadyExists) {
        return {
          ...state,
          dismissedGapChipIds: nextDismissed,
        };
      }
      const newQuestion: ClientQuestion = {
        id: customId,
        fieldId: action.fieldId,
        priority: FIELD_META_BY_ID[action.fieldId].priority,
        status: "unclear",
        text: trimmed,
        selected: true,
      };
      return {
        ...state,
        dismissedGapChipIds: nextDismissed,
        analysis: {
          ...state.analysis,
          questions: [...state.analysis.questions, newQuestion],
        },
      };
    }

    case "SET_EMAIL_PREFS": {
      const nextTone = action.tone ?? state.emailTone;
      const prevDefaults = DEFAULT_EMAIL_COPY[state.emailTone];
      const nextDefaults = DEFAULT_EMAIL_COPY[nextTone];
      const nextOpening =
        action.opening !== undefined
          ? action.opening
          : state.emailOpening === prevDefaults.opening
          ? nextDefaults.opening
          : state.emailOpening;
      const nextClosing =
        action.closing !== undefined
          ? action.closing
          : state.emailClosing === prevDefaults.closing
          ? nextDefaults.closing
          : state.emailClosing;
      return {
        ...state,
        emailTone: nextTone,
        emailOpening: nextOpening,
        emailClosing: nextClosing,
      };
    }

    case "SET_AUDITOR_STATUS": {
      if (!state.analysis) return state;
      const prev = state.analysis.auditor;
      return {
        ...state,
        analysis: {
          ...state.analysis,
          auditor: {
            status: action.status,
            source: action.source ?? prev?.source,
            checkedCount: prev?.checkedCount ?? 0,
            downgradedCount: prev?.downgradedCount ?? 0,
            keptCount: prev?.keptCount ?? 0,
            durationMs: prev?.durationMs,
            notice: action.notice,
          },
        },
      };
    }

    case "APPLY_AUDITOR_VERDICTS": {
      if (!state.analysis) return state;
      const verdictMap = new Map<string, AuditVerdictItem>();
      for (const v of action.verdicts) {
        if (!verdictMap.has(v.itemId)) {
          verdictMap.set(v.itemId, v);
        }
      }

      let checkedCount = 0;
      let downgradedCount = 0;
      let keptCount = 0;
      let anyMutated = false;

      const nextFields = { ...state.analysis.fields };
      for (const fieldId of FIELD_IDS) {
        const field = state.analysis.fields[fieldId];
        if (field.status === "na") continue;

        let fieldMutated = false;
        const nextItems = field.items.map((item) => {
          if (!isAuditableItem(item)) {
            return item;
          }
          const verdict = verdictMap.get(item.id);
          if (!verdict) {
            return item;
          }

          checkedCount += 1;
          fieldMutated = true;
          anyMutated = true;

          if (verdict.verdict === "downgrade") {
            downgradedCount += 1;
            const rawTag = (verdict.assumptionTag || "implicit_scope")
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9_]+/g, "_")
              .replace(/^_+|_+$/g, "");
            const auditFlag = `auditor_implicit_assumption:${rawTag || "implicit_scope"}`;
            const nextFlags = item.flags.includes(auditFlag)
              ? item.flags
              : [...item.flags, auditFlag];
            const nextQuestion = isUsableQuestion(verdict.suggestedQuestion)
              ? verdict.suggestedQuestion!.trim()
              : item.question;

            return {
              ...item,
              preAuditStatus: item.preAuditStatus ?? item.status,
              status: "unclear" as const,
              flags: nextFlags,
              auditorVerdict: "downgrade" as const,
              auditorReason: verdict.reason,
              auditorSource: action.source,
              auditorConfidence: verdict.auditorConfidence,
              auditorBackend: action.backend,
              question: nextQuestion,
            };
          }

          keptCount += 1;
          return {
            ...item,
            auditorVerdict: "keep" as const,
            auditorSource: action.source,
            auditorReason: verdict.reason || item.auditorReason,
            auditorConfidence: verdict.auditorConfidence,
            auditorBackend: action.backend,
          };
        });

        if (fieldMutated) {
          nextFields[fieldId] = {
            ...field,
            status: deriveFieldStatus(nextItems),
            items: nextItems,
          };
        }
      }

      const baseSummary: AuditorSummary = {
        status: action.status ?? "done",
        source: action.source,
        backend: action.backend,
        checkedCount,
        downgradedCount,
        keptCount,
        durationMs: action.durationMs,
        notice: action.notice,
      };
      const auditorSummary: AuditorSummary =
        !anyMutated &&
        state.analysis.auditor &&
        state.analysis.auditor.checkedCount > 0 &&
        action.status === "skipped"
          ? {
              ...state.analysis.auditor,
              status: "done",
            }
          : recountAuditorSummary(nextFields, baseSummary) ?? baseSummary;

      if (!anyMutated) {
        return {
          ...state,
          analysis: {
            ...state.analysis,
            auditor: auditorSummary,
          },
        };
      }

      const updated = recomputeAfterFieldChange(state, nextFields);
      if (!updated.analysis) return updated;
      return {
        ...updated,
        analysis: {
          ...updated.analysis,
          auditor: auditorSummary,
        },
      };
    }

    case "OVERRIDE_AUDITOR_KEEP": {
      if (!state.analysis) return state;
      const currentField = state.analysis.fields[action.fieldId];
      let changed = false;
      const nextItems = currentField.items.map((item) => {
        if (item.id !== action.itemId) return item;
        changed = true;
        return {
          ...item,
          status: "confirmed" as const,
          polarity: "include" as const,
          isOutOfScope: false,
          flags: item.flags.filter(
            (f) => !f.startsWith("auditor_implicit_assumption")
          ),
          preAuditStatus: undefined,
          auditorVerdict: "keep" as const,
          userEdited: true,
          auditorOverriddenByUser: true,
        };
      });

      if (!changed) return state;

      const nextFields = {
        ...state.analysis.fields,
        [action.fieldId]: {
          fieldId: action.fieldId,
          status: deriveFieldStatus(nextItems),
          items: nextItems,
        },
      };
      const updated = recomputeAfterFieldChange(state, nextFields);
      if (!updated.analysis) return updated;
      return {
        ...updated,
        analysis: {
          ...updated.analysis,
          auditor: recountAuditorSummary(nextFields, updated.analysis.auditor),
        },
      };
    }

    case "UPDATE_SPEAKER_ROLE": {
      if (!state.analysis?.thread?.isThread) return state;
      const targetKey = action.speaker.trim().toLowerCase();
      if (!targetKey) return state;

      let matchedSpeaker = false;
      const nextTurns = state.analysis.thread.turns.map((turn) => {
        if (turn.speaker.trim().toLowerCase() !== targetKey) {
          return turn;
        }
        matchedSpeaker = true;
        return {
          ...turn,
          role: action.role,
        };
      });
      if (!matchedSpeaker) return state;

      const speakerMap = new Map<string, ThreadSpeaker>();
      for (const sp of state.analysis.thread.speakers) {
        const key = sp.name.trim().toLowerCase();
        speakerMap.set(key, {
          ...sp,
          role: key === targetKey ? action.role : sp.role,
        });
      }

      const governedFields = applyThreadGovernanceToFields(
        state.analysis.fields,
        nextTurns,
        state.analysis.mode
      );

      const updated = recomputeAfterFieldChange(state, governedFields);
      if (!updated.analysis) return updated;

      return {
        ...updated,
        analysis: {
          ...updated.analysis,
          thread: {
            ...updated.analysis.thread!,
            turns: nextTurns,
            speakers: Array.from(speakerMap.values()),
          },
          auditor: recountAuditorSummary(
            governedFields,
            updated.analysis.auditor
          ),
        },
      };
    }

    case "APPLY_REPLY_MERGE": {
      if (!state.analysis) return state;
      const retiredSet = new Set(action.retiredQuestionIds ?? []);
      const nextFocusedQuestionId =
        state.focusedQuestionId && retiredSet.has(state.focusedQuestionId)
          ? null
          : state.focusedQuestionId;

      return {
        ...state,
        lastMergeUndoSnapshot: {
          analysis: state.analysis,
          priorFieldSnapshots: { ...state.priorFieldSnapshots },
          activeItemId: state.activeItemId,
        },
        analysis: action.mergedAnalysis,
        activeItemId:
          action.focusItemId !== undefined
            ? action.focusItemId
            : state.activeItemId,
        focusedQuestionId: nextFocusedQuestionId,
      };
    }

    case "UNDO_LAST_MERGE": {
      if (!state.lastMergeUndoSnapshot) return state;
      const snapshot = state.lastMergeUndoSnapshot;
      return {
        ...state,
        analysis: snapshot.analysis,
        priorFieldSnapshots: snapshot.priorFieldSnapshots,
        activeItemId: snapshot.activeItemId,
        focusedQuestionId: null,
        lastMergeUndoSnapshot: null,
      };
    }

    default:
      return state;
  }
}
