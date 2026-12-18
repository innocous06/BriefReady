import {
  FIELD_IDS,
  type BriefAnalysis,
  type ClientQuestion,
  type FieldAudit,
  type FieldId,
  type ItemStatus,
  type MergedMessageRecord,
  type MergeDiffAction,
  type MergeDiffEntry,
  type MergeHistoryEntry,
  type VerifiedItem,
} from "@/lib/types/brief";
import { FIELD_META_BY_ID } from "@/lib/rules/schema";
import { maskPII } from "@/lib/engine/masker";
import {
  deriveFieldStatus,
  hasSafetyFlags,
  itemsShareCapabilityTarget,
} from "@/lib/engine/guards";
import {
  buildPrioritizedQuestions,
  calculateReadiness,
} from "@/lib/engine/readiness";
import {
  collectVerifiedOriginalRanges,
  findUncoveredSentences,
} from "@/lib/engine/uncovered";

export const SINGLE_CARDINALITY_MERGE_FIELDS = new Set<FieldId>([
  "project_goal_audience",
  "deadline",
  "budget",
  "content_provider",
  "definition_of_done",
  "revisions",
  "post_launch_support",
]);

export interface ReplyMergePreview {
  nextMessageId: string;
  replyMessageRecord: MergedMessageRecord;
  mergedAnalysis: BriefAnalysis;
  diffs: MergeDiffEntry[];
  retiredQuestions: ClientQuestion[];
  lockedFieldIds: FieldId[];
  newlyConfirmedItemIds: string[];
  beforeReadiness: number;
  afterReadiness: number;
  beforePoints: number;
  afterPoints: number;
  deltaPoints: number;
  deltaPercent: number;
  historyEntry: MergeHistoryEntry;
}

export interface ComputeReplyMergeOptions {
  unlockFields?: readonly FieldId[];
}

function summarizeFieldValue(audit: FieldAudit | undefined): string | undefined {
  if (!audit) return undefined;
  const active = audit.items.filter((i) => !i.isSuperseded && i.status !== "na");
  if (active.length === 0) {
    return audit.status === "na" ? "N/A" : undefined;
  }
  if (active.length === 1) return active[0].value;
  return `${active[0].value} (+${active.length - 1})`;
}

function hasManualItemEditLock(items: readonly VerifiedItem[]): boolean {
  return items.some(
    (item) =>
      !item.isSuperseded &&
      item.status !== "na" &&
      (item.userEdited === true || item.auditorOverriddenByUser === true)
  );
}

function isManualNaField(audit: FieldAudit): boolean {
  if (audit.status !== "na") return false;
  if (audit.items.length === 0) return true;
  // Automatic thread superseding leaves every item marked isSuperseded; manual N/A leaves non-superseded na items
  return audit.items.some((i) => !i.isSuperseded);
}

function isBareFallbackNoise(item: VerifiedItem, mode: "hybrid" | "fallback"): boolean {
  if (mode !== "fallback") return false;
  return (
    item.status === "detected_needs_review" &&
    !hasSafetyFlags(item.flags) &&
    item.polarity !== "exclude"
  );
}

function isCleanPromotionItem(item: VerifiedItem): boolean {
  return (
    item.status === "confirmed" &&
    !item.isOutOfScope &&
    item.polarity !== "exclude" &&
    !hasSafetyFlags(item.flags)
  );
}

function isSameCapability(a: VerifiedItem, b: VerifiedItem): boolean {
  return itemsShareCapabilityTarget(a, b);
}

function isNegatedItem(item: VerifiedItem): boolean {
  return (
    item.polarity === "exclude" ||
    item.flags.some((f) => f.startsWith("check_negation:"))
  );
}

function buildInitialMessages(current: BriefAnalysis): MergedMessageRecord[] {
  if (current.messages && current.messages.length > 0) {
    return [...current.messages];
  }
  return [
    {
      id: "M1",
      label: current.thread?.isThread ? "Original Thread" : "Original Request",
      originalText: current.originalText,
      maskedText: current.maskedText,
      replacements: current.replacements,
      mode: current.mode,
      createdAt: Date.now(),
    },
  ];
}

function filterItemsForM1Coverage(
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

/**
 * Builds a concise, PII-masked read-only summary (<= 1,800 chars) of open questions
 * and settled fields so Hybrid AI can resolve short client answers without exposing raw PII.
 */
export function buildReplyPriorContext(currentAnalysis: BriefAnalysis): string {
  const lines: string[] = [];

  const settled: string[] = [];
  for (const fieldId of FIELD_IDS) {
    const audit = currentAnalysis.fields[fieldId];
    if (!audit) continue;
    if (audit.status === "confirmed") {
      const val = summarizeFieldValue(audit);
      settled.push(
        `${FIELD_META_BY_ID[fieldId].label}${val ? ` (${val})` : ""}`
      );
    } else if (audit.status === "na") {
      settled.push(`${FIELD_META_BY_ID[fieldId].label} (N/A)`);
    }
  }
  if (settled.length > 0) {
    lines.push(`Settled fields: ${settled.join("; ")}.`);
  }

  const openQuestions = currentAnalysis.questions.filter((q) => q.selected);
  if (openQuestions.length > 0) {
    lines.push("Open questions awaiting client confirmation:");
    for (const q of openQuestions) {
      const label = FIELD_META_BY_ID[q.fieldId]?.label ?? q.fieldId;
      lines.push(`- [${label}] ${q.text}`);
    }
  } else {
    const missingOrUnclear: string[] = [];
    for (const fieldId of FIELD_IDS) {
      const status = currentAnalysis.fields[fieldId]?.status ?? "missing";
      if (status !== "confirmed" && status !== "na") {
        missingOrUnclear.push(`${FIELD_META_BY_ID[fieldId].label} (${status})`);
      }
    }
    if (missingOrUnclear.length > 0) {
      lines.push(`Open fields: ${missingOrUnclear.join(", ")}.`);
    }
  }

  const rawSummary = lines.join("\n");
  const { maskedText } = maskPII(rawSummary);
  if (maskedText.length <= 1800) {
    return maskedText;
  }
  return `${maskedText.slice(0, 1797)}...`;
}

/**
 * Pure, deterministic merge + diff planner combining an existing BriefAnalysis
 * with a verified client reply analysis while strictly honoring human edit locks.
 */
export function computeReplyMergePreview(
  currentAnalysis: BriefAnalysis,
  replyAnalysis: BriefAnalysis,
  options: ComputeReplyMergeOptions = {}
): ReplyMergePreview {
  const existingMessages = buildInitialMessages(currentAnalysis);
  const nextIndex = existingMessages.length + 1;
  const nextMessageId = `M${nextIndex}`;
  const now = Date.now();

  const replyMessageRecord: MergedMessageRecord = {
    id: nextMessageId,
    label: `Client Reply (${nextMessageId})`,
    originalText: replyAnalysis.originalText,
    maskedText: replyAnalysis.maskedText,
    replacements: replyAnalysis.replacements,
    mode: replyAnalysis.mode,
    createdAt: now,
  };

  const unlockSet = new Set<FieldId>(options.unlockFields ?? []);
  const mergedFields = {} as Record<FieldId, FieldAudit>;
  const diffs: MergeDiffEntry[] = [];
  const lockedFieldIds: FieldId[] = [];
  const newlyConfirmedItemIds: string[] = [];
  const usedIds = new Set<string>();

  for (const fieldId of FIELD_IDS) {
    for (const item of currentAnalysis.fields[fieldId]?.items ?? []) {
      usedIds.add(item.id);
    }
  }

  for (const fieldId of FIELD_IDS) {
    const currentAudit = currentAnalysis.fields[fieldId];
    const replyAudit = replyAnalysis.fields[fieldId];

    const baseItems: VerifiedItem[] = currentAudit.items.map((item) =>
      item.sourceMessageId ? item : { ...item, sourceMessageId: "M1" }
    );

    const incomingCandidates: VerifiedItem[] = [];
    for (const rItem of replyAudit?.items ?? []) {
      if (
        rItem.status === "na" ||
        rItem.status === "missing" ||
        rItem.isSuperseded
      ) {
        continue;
      }
      let nextId = `${nextMessageId}_${rItem.id}`;
      let suffix = 2;
      while (usedIds.has(nextId)) {
        nextId = `${nextMessageId}_${rItem.id}_${suffix}`;
        suffix += 1;
      }
      usedIds.add(nextId);

      incomingCandidates.push({
        ...rItem,
        id: nextId,
        sourceMessageId: nextMessageId,
        sourceSpeaker: rItem.sourceSpeaker ?? "Client",
        sourceRole: rItem.sourceRole ?? "client",
      });
    }

    const beforeStatus: ItemStatus = currentAudit.status;
    const beforeValue = summarizeFieldValue(currentAudit);

    if (incomingCandidates.length === 0) {
      mergedFields[fieldId] = {
        fieldId,
        status: beforeStatus,
        items: baseItems,
      };
      diffs.push({
        fieldId,
        beforeStatus,
        afterStatus: beforeStatus,
        beforeValue,
        afterValue: beforeValue,
        sourceMessageId: nextMessageId,
        action: "unchanged",
      });
      continue;
    }

    const unlocked = unlockSet.has(fieldId);
    const hasManualEdit =
      hasManualItemEditLock(baseItems) || isManualNaField(currentAudit);
    const isSingleCardinality = SINGLE_CARDINALITY_MERGE_FIELDS.has(fieldId);

    // Single-cardinality lock protection (100% human edit & manual N/A lock unless unlocked)
    if (isSingleCardinality && hasManualEdit && !unlocked) {
      lockedFieldIds.push(fieldId);
      mergedFields[fieldId] = {
        fieldId,
        status: beforeStatus,
        items: baseItems,
      };
      diffs.push({
        fieldId,
        beforeStatus,
        afterStatus: beforeStatus,
        beforeValue,
        afterValue: beforeValue,
        sourceMessageId: nextMessageId,
        lockedByUserEdit: true,
        action: "locked",
      });
      continue;
    }

    // Multi-cardinality manual-N/A field lock unless unlocked
    if (!isSingleCardinality && isManualNaField(currentAudit) && !unlocked) {
      lockedFieldIds.push(fieldId);
      mergedFields[fieldId] = {
        fieldId,
        status: beforeStatus,
        items: baseItems,
      };
      diffs.push({
        fieldId,
        beforeStatus,
        afterStatus: beforeStatus,
        beforeValue,
        afterValue: beforeValue,
        sourceMessageId: nextMessageId,
        lockedByUserEdit: true,
        action: "locked",
      });
      continue;
    }

    if (isSingleCardinality) {
      // Filter bare fallback noise if field already has a clean confirmed value
      const filteredIncoming =
        beforeStatus === "confirmed"
          ? incomingCandidates.filter(
              (c) => !isBareFallbackNoise(c, replyAnalysis.mode)
            )
          : incomingCandidates;

      if (filteredIncoming.length === 0) {
        mergedFields[fieldId] = {
          fieldId,
          status: beforeStatus,
          items: baseItems,
        };
        diffs.push({
          fieldId,
          beforeStatus,
          afterStatus: beforeStatus,
          beforeValue,
          afterValue: beforeValue,
          sourceMessageId: nextMessageId,
          action: "unchanged",
        });
        continue;
      }

      const allIncomingCleanConfirmed = filteredIncoming.every(
        isCleanPromotionItem
      );

      // Avoid adding duplicate identical clean confirmation when value matches existing confirmed item
      const activeExistingClean = baseItems.filter(
        (i) => !i.isSuperseded && isCleanPromotionItem(i)
      );
      if (
        allIncomingCleanConfirmed &&
        filteredIncoming.length === 1 &&
        activeExistingClean.length === 1 &&
        activeExistingClean[0].value.trim().toLowerCase() ===
          filteredIncoming[0].value.trim().toLowerCase()
      ) {
        mergedFields[fieldId] = {
          fieldId,
          status: beforeStatus,
          items: baseItems,
        };
        diffs.push({
          fieldId,
          beforeStatus,
          afterStatus: beforeStatus,
          beforeValue,
          afterValue: beforeValue,
          sourceMessageId: nextMessageId,
          action: "unchanged",
        });
        continue;
      }

      let nextItems: VerifiedItem[];
      let action: MergeDiffAction;

      if (allIncomingCleanConfirmed) {
        // Clean reply value supersedes any earlier unedited/unlocked items on single-cardinality field
        nextItems = [
          ...baseItems.map((item) => {
            if (item.isSuperseded || item.status === "na") return item;
            if (
              !unlocked &&
              (item.userEdited === true ||
                item.auditorOverriddenByUser === true)
            ) {
              return item;
            }
            return {
              ...item,
              preAuthorityStatus: item.preAuthorityStatus ?? item.status,
              status: "na" as const,
              isSuperseded: true,
              supersededByMessageId: nextMessageId,
            };
          }),
          ...filteredIncoming,
        ];
        action = beforeStatus === "confirmed" ? "superseded" : "promoted";
      } else {
        // Flagged/unclear/contradiction/needs-review incoming items must never silently confirm
        // or delete existing confirmed clean commitments; append for human sign-off.
        const activeKeys = new Set(
          baseItems
            .filter((i) => !i.isSuperseded && i.status !== "na")
            .map((i) => `${i.value.trim().toLowerCase()}::${i.polarity}`)
        );
        const dedupedIncoming = filteredIncoming.filter(
          (c) => !activeKeys.has(`${c.value.trim().toLowerCase()}::${c.polarity}`)
        );
        if (dedupedIncoming.length === 0) {
          mergedFields[fieldId] = {
            fieldId,
            status: beforeStatus,
            items: baseItems,
          };
          diffs.push({
            fieldId,
            beforeStatus,
            afterStatus: beforeStatus,
            beforeValue,
            afterValue: beforeValue,
            sourceMessageId: nextMessageId,
            action: "unchanged",
          });
          continue;
        }
        // Only supersede earlier UNCLEAR/MISSING/NEEDS_REVIEW unedited items if non-flagged fallback/update arrives
        nextItems = [...baseItems, ...dedupedIncoming];
        action = "flagged";
      }

      for (const added of filteredIncoming) {
        if (added.status === "confirmed" && !added.isOutOfScope) {
          newlyConfirmedItemIds.push(added.id);
        }
      }

      // If unlocked manual N/A had zero items before, keep status computed purely from nextItems
      const nextStatus = deriveFieldStatus(nextItems);
      const nextAudit: FieldAudit = {
        fieldId,
        status: nextStatus,
        items: nextItems,
      };
      mergedFields[fieldId] = nextAudit;

      diffs.push({
        fieldId,
        beforeStatus,
        afterStatus: nextStatus,
        beforeValue,
        afterValue: summarizeFieldValue(nextAudit),
        sourceMessageId: nextMessageId,
        action,
        newItemIds: filteredIncoming.map((i) => i.id),
      });
    } else {
      // Multi-cardinality field: preserve userEdited/auditorOverridden items untouched, append non-duplicates,
      // and handle unedited cross-message capability reversals cleanly.
      let workingItems = [...baseItems];
      const appendedItems: VerifiedItem[] = [];
      let hadProtectedCollision = false;

      for (const rItem of incomingCandidates) {
        const rNorm = rItem.value.trim().toLowerCase();
        const alreadyActive = workingItems.some(
          (e) =>
            !e.isSuperseded &&
            e.status !== "na" &&
            e.value.trim().toLowerCase() === rNorm &&
            e.polarity === rItem.polarity
        );
        if (alreadyActive) continue;

        const rIsNeg = isNegatedItem(rItem);
        const rIsThirdParty = rItem.flags.some((f) =>
          f.startsWith("third_party_reference:")
        );

        let blockedByLockedItem = false;
        if (!rIsThirdParty) {
          workingItems = workingItems.map((eItem) => {
            if (eItem.isSuperseded || eItem.status === "na") return eItem;
            if (!isSameCapability(eItem, rItem)) return eItem;
            const eIsNeg = isNegatedItem(eItem);
            if (eIsNeg === rIsNeg) return eItem;

            if (
              !unlocked &&
              (eItem.userEdited === true ||
                eItem.auditorOverriddenByUser === true)
            ) {
              blockedByLockedItem = true;
              return eItem;
            }

            // Reversal: supersede unedited earlier exclusion on clean M2 inclusion,
            // or supersede unedited earlier inclusion on explicit M2 exclusion.
            if (eIsNeg && !rIsNeg && !hasSafetyFlags(rItem.flags)) {
              return {
                ...eItem,
                preAuthorityStatus: eItem.preAuthorityStatus ?? eItem.status,
                status: "na" as const,
                isSuperseded: true,
                supersededByMessageId: nextMessageId,
              };
            }
            if (!eIsNeg && rIsNeg) {
              return {
                ...eItem,
                preAuthorityStatus: eItem.preAuthorityStatus ?? eItem.status,
                status: "na" as const,
                isSuperseded: true,
                supersededByMessageId: nextMessageId,
              };
            }
            return eItem;
          });
        }

        if (blockedByLockedItem) {
          hadProtectedCollision = true;
          continue;
        }

        workingItems.push(rItem);
        appendedItems.push(rItem);
        if (rItem.status === "confirmed" && !rItem.isOutOfScope) {
          newlyConfirmedItemIds.push(rItem.id);
        }
      }

      const nextStatus = deriveFieldStatus(workingItems);
      const nextAudit: FieldAudit = {
        fieldId,
        status: nextStatus,
        items: workingItems,
      };
      mergedFields[fieldId] = nextAudit;

      if (appendedItems.length === 0) {
        if (hadProtectedCollision) {
          lockedFieldIds.push(fieldId);
        }
        diffs.push({
          fieldId,
          beforeStatus,
          afterStatus: beforeStatus,
          beforeValue,
          afterValue: beforeValue,
          sourceMessageId: nextMessageId,
          ...(hadProtectedCollision ? { lockedByUserEdit: true } : {}),
          action: hadProtectedCollision ? "locked" : "unchanged",
        });
      } else {
        const hasAnyConfirmed = appendedItems.some(
          (i) => i.status === "confirmed" && !i.isOutOfScope
        );
        const action: MergeDiffAction =
          nextStatus === "confirmed" && beforeStatus !== "confirmed"
            ? "promoted"
            : appendedItems.every(
                  (i) => i.status !== "confirmed" && i.status !== "na"
                ) || !hasAnyConfirmed
              ? "flagged"
              : "appended";

        diffs.push({
          fieldId,
          beforeStatus,
          afterStatus: nextStatus,
          beforeValue,
          afterValue: summarizeFieldValue(nextAudit),
          sourceMessageId: nextMessageId,
          ...(hadProtectedCollision ? { lockedByUserEdit: true } : {}),
          action,
          newItemIds: appendedItems.map((i) => i.id),
        });
      }
    }
  }

  // Reconcile cross-field scope capability reversals across pages_sections and core_features
  const scopePairs: ReadonlyArray<[FieldId, FieldId]> = [
    ["pages_sections", "core_features"],
    ["core_features", "pages_sections"],
  ];
  for (const [incomingField, peerField] of scopePairs) {
    const incomingAudit = mergedFields[incomingField];
    const peerAudit = mergedFields[peerField];
    if (!incomingAudit || !peerAudit || unlockSet.has(peerField)) continue;

    const newFromReply = incomingAudit.items.filter(
      (i) => i.sourceMessageId === nextMessageId && !i.isSuperseded && i.status !== "na"
    );
    if (newFromReply.length === 0) continue;

    let peerChanged = false;
    const nextPeerItems = peerAudit.items.map((peerItem) => {
      if (peerItem.isSuperseded || peerItem.status === "na") return peerItem;
      if (peerItem.sourceMessageId === nextMessageId) return peerItem;
      if (peerItem.userEdited || peerItem.auditorOverriddenByUser) return peerItem;

      const peerNeg = isNegatedItem(peerItem);
      const reversingReply = newFromReply.find((rItem) => {
        if (!isSameCapability(peerItem, rItem)) return false;
        const rIsThirdParty = rItem.flags.some((f) =>
          f.startsWith("third_party_reference:")
        );
        if (rIsThirdParty) return false;
        const rNeg = isNegatedItem(rItem);
        if (peerNeg && !rNeg && !hasSafetyFlags(rItem.flags)) return true;
        if (!peerNeg && rNeg) return true;
        return false;
      });
      if (!reversingReply) return peerItem;

      peerChanged = true;
      return {
        ...peerItem,
        preAuthorityStatus: peerItem.preAuthorityStatus ?? peerItem.status,
        status: "na" as const,
        isSuperseded: true,
        supersededByMessageId: nextMessageId,
      };
    });

    if (peerChanged) {
      const updatedPeerAudit: FieldAudit = {
        fieldId: peerField,
        status: deriveFieldStatus(nextPeerItems),
        items: nextPeerItems,
      };
      mergedFields[peerField] = updatedPeerAudit;
      const diffIdx = diffs.findIndex((d) => d.fieldId === peerField);
      if (diffIdx !== -1) {
        const prevDiff = diffs[diffIdx];
        diffs[diffIdx] = {
          ...prevDiff,
          afterStatus: updatedPeerAudit.status,
          afterValue: summarizeFieldValue(updatedPeerAudit),
          action: prevDiff.action === "unchanged" ? "superseded" : prevDiff.action,
        };
      }
    }
  }

  const beforeScoreObj = calculateReadiness(currentAnalysis.fields);
  const afterScoreObj = calculateReadiness(mergedFields);

  // Build updated questions while carrying over surviving custom questions and user selections
  const generatedQuestions = buildPrioritizedQuestions(mergedFields);
  const prevById = new Map(currentAnalysis.questions.map((q) => [q.id, q]));

  const survivingCustom = currentAnalysis.questions.filter((q) => {
    if (!q.id.startsWith("q_custom_")) return false;
    const fStatus = mergedFields[q.fieldId]?.status ?? "missing";
    return fStatus !== "confirmed" && fStatus !== "na";
  });

  const mergedQuestions: ClientQuestion[] = [
    ...generatedQuestions.map((q) => {
      const prev = prevById.get(q.id);
      return prev ? { ...q, selected: prev.selected } : q;
    }),
    ...survivingCustom,
  ];

  const mergedQuestionIdSet = new Set(mergedQuestions.map((q) => q.id));
  const retiredQuestions = currentAnalysis.questions.filter((q) => {
    if (mergedQuestionIdSet.has(q.id)) return false;
    const targetStatus = mergedFields[q.fieldId]?.status ?? "missing";
    return targetStatus === "confirmed" || targetStatus === "na";
  });

  const m1Fields = filterItemsForM1Coverage(mergedFields);
  const uncoveredSentences = findUncoveredSentences(
    currentAnalysis.originalText,
    collectVerifiedOriginalRanges(m1Fields)
  );

  const historyEntry: MergeHistoryEntry = {
    messageId: nextMessageId,
    appliedAt: now,
    beforeReadiness: beforeScoreObj.readinessScore,
    afterReadiness: afterScoreObj.readinessScore,
    deltaPoints:
      Math.round((afterScoreObj.weightedEarned - beforeScoreObj.weightedEarned) * 10) /
      10,
    diffs: diffs.filter((d) => d.action !== "unchanged"),
    retiredQuestionIds: retiredQuestions.map((q) => q.id),
    retiredQuestionTexts: retiredQuestions.map((q) => q.text),
    lockedFieldIds,
    newlyConfirmedCount: newlyConfirmedItemIds.length,
  };

  const mergedAnalysis: BriefAnalysis = {
    ...currentAnalysis,
    fields: mergedFields,
    questions: mergedQuestions,
    readinessScore: afterScoreObj.readinessScore,
    weightedEarned: afterScoreObj.weightedEarned,
    weightedTotal: afterScoreObj.weightedTotal,
    uncoveredSentences,
    messages: [...existingMessages, replyMessageRecord],
    mergeHistory: [...(currentAnalysis.mergeHistory ?? []), historyEntry],
  };

  return {
    nextMessageId,
    replyMessageRecord,
    mergedAnalysis,
    diffs,
    retiredQuestions,
    lockedFieldIds,
    newlyConfirmedItemIds,
    beforeReadiness: beforeScoreObj.readinessScore,
    afterReadiness: afterScoreObj.readinessScore,
    beforePoints: beforeScoreObj.weightedEarned,
    afterPoints: afterScoreObj.weightedEarned,
    deltaPoints: historyEntry.deltaPoints,
    deltaPercent: afterScoreObj.readinessScore - beforeScoreObj.readinessScore,
    historyEntry,
  };
}
