"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Eye,
  EyeOff,
  MessageSquarePlus,
  Pencil,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  FIELD_IDS,
  type BriefAnalysis,
  type FieldAudit,
  type FieldId,
  type MergedMessageRecord,
  type SourceRole,
  type UncoveredSentence,
  type VerifiedItem,
} from "@/lib/types/brief";
import { BRIEF_SCHEMA, FIELD_META_BY_ID } from "@/lib/rules/schema";
import { buildHighlightSegments } from "@/lib/engine/highlightSegments";
import {
  collectVerifiedOriginalRanges,
  findUncoveredSentences,
} from "@/lib/engine/uncovered";
import { getPrimaryCallout } from "@/lib/engine/flagCallouts";
import type { WorkspaceAction } from "@/lib/engine/reducer";
import {
  getSegmentDisplay,
  OUT_OF_SCOPE_DISPLAY,
  STATUS_DISPLAY,
} from "@/components/statusStyles";
import { StatusTag } from "@/components/StatusTag";
import { Button } from "@/components/ui/button";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

function nextSpeakerRole(role: SourceRole): SourceRole {
  if (role === "client") return "freelancer";
  if (role === "freelancer") return "unknown";
  return "client";
}

function formatSpeakerRole(role: SourceRole): string {
  if (role === "client") return "Client";
  if (role === "freelancer") return "Freelancer";
  return "Unknown";
}

function resolveItemMessageId(item: VerifiedItem): string {
  if (!item.sourceMessageId || /^T\d+$/.test(item.sourceMessageId)) {
    return "M1";
  }
  return item.sourceMessageId;
}

function formatMessageProvenanceLabel(item: VerifiedItem): string | null {
  if (!item.sourceMessageId) return null;
  if (/^T\d+$/.test(item.sourceMessageId)) {
    return `${item.sourceMessageId} - ${item.sourceSpeaker ?? "Speaker"} (${formatSpeakerRole(item.sourceRole ?? "unknown")})`;
  }
  return item.sourceMessageId;
}

interface RedlinerDocumentProps {
  analysis: BriefAnalysis;
  activeItemId: string | null;
  hoveredItemId?: string | null;
  onHoverItem?: (itemId: string | null) => void;
  inspectMaskedSignal?: number;
  dispatch: React.Dispatch<WorkspaceAction>;
}

type PlainOrUncoveredSlice =
  | { kind: "plain"; start: number; end: number; text: string }
  | { kind: "uncovered"; sentence: UncoveredSentence };

function splitUncoveredInPlainSegment(
  segStart: number,
  segText: string,
  uncoveredSentences: readonly UncoveredSentence[]
): PlainOrUncoveredSlice[] {
  const segEnd = segStart + segText.length;
  const overlapping = uncoveredSentences
    .filter((u) => u.start >= segStart && u.end <= segEnd)
    .sort((a, b) => a.start - b.start);

  if (overlapping.length === 0) {
    return [{ kind: "plain", start: segStart, end: segEnd, text: segText }];
  }

  const parts: PlainOrUncoveredSlice[] = [];
  let cursor = segStart;
  for (const sentence of overlapping) {
    if (sentence.start > cursor) {
      parts.push({
        kind: "plain",
        start: cursor,
        end: sentence.start,
        text: segText.slice(cursor - segStart, sentence.start - segStart),
      });
    }
    parts.push({ kind: "uncovered", sentence });
    cursor = sentence.end;
  }
  if (cursor < segEnd) {
    parts.push({
      kind: "plain",
      start: cursor,
      end: segEnd,
      text: segText.slice(cursor - segStart),
    });
  }
  return parts;
}

function guessFieldForSentence(text: string): FieldId {
  const lower = text.toLowerCase();
  if (/\b(?:budget|\$|usd|eur|gbp|inr|rs|price|cost)\b/.test(lower)) return "budget";
  if (/\b(?:launch|deadline|live|date|week|month|may|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\b/.test(lower)) return "deadline";
  if (/\b(?:page|home|about|pricing|blog|faq|contact|footer|header)\b/.test(lower)) return "pages_sections";
  if (/\b(?:webflow|wordpress|shopify|next\.?js|react|cloudflare|vercel|host|dns|cms|ssl|stack)\b/.test(lower)) return "technical_constraints";
  if (/\b(?:copy|text|photos|images|logo|brand|assets|provide|supply)\b/.test(lower)) return "content_provider";
  if (/\b(?:revision|feedback|round)\b/.test(lower)) return "revisions";
  if (/\b(?:support|maintenance|post-launch|warranty)\b/.test(lower)) return "post_launch_support";
  return "core_features";
}

export function RedlinerDocument({
  analysis,
  activeItemId,
  hoveredItemId = null,
  onHoverItem,
  inspectMaskedSignal = 0,
  dispatch,
}: RedlinerDocumentProps) {
  const [showMasked, setShowMasked] = React.useState(false);
  const [highlightMasked, setHighlightMasked] = React.useState(false);
  const [showUnmapped, setShowUnmapped] = React.useState(false);
  const [showOmittedTurns, setShowOmittedTurns] = React.useState(false);
  const [uncoveredSelection, setUncoveredSelection] = React.useState<{
    sentence: UncoveredSentence;
    seenActiveItemId: string | null;
  } | null>(null);
  const [uncoveredTargetField, setUncoveredTargetField] =
    React.useState<FieldId>("core_features");
  const [overlappingIds, setOverlappingIds] = React.useState<string[]>([]);
  const [editingForItemId, setEditingForItemId] = React.useState<string | null>(
    null
  );
  const [messageSelection, setMessageSelection] = React.useState<{
    msgId: string;
    seenActiveItemId: string | null;
  }>({ msgId: "M1", seenActiveItemId: activeItemId });

  const messagesList = React.useMemo<MergedMessageRecord[]>(() => {
    if (analysis.messages && analysis.messages.length > 0) {
      return analysis.messages;
    }
    return [
      {
        id: "M1",
        label: analysis.thread?.isThread ? "Original Thread" : "Original Request",
        originalText: analysis.originalText,
        maskedText: analysis.maskedText,
        replacements: analysis.replacements,
        mode: analysis.mode,
        createdAt: 0,
      },
    ];
  }, [analysis]);

  const activeUncovered =
    uncoveredSelection && uncoveredSelection.seenActiveItemId === activeItemId
      ? uncoveredSelection.sentence
      : null;

  const itemRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const maskedSectionRef = React.useRef<HTMLDivElement | null>(null);

  const allActiveItems = React.useMemo(() => {
    const list: VerifiedItem[] = [];
    for (const fId of FIELD_IDS) {
      const audit = analysis.fields[fId];
      if (audit && audit.status !== "na") {
        list.push(
          ...audit.items.filter(
            (i) => i.status !== "na" || i.id === activeItemId
          )
        );
      }
    }
    return list;
  }, [analysis.fields, activeItemId]);

  const activeItem = React.useMemo(() => {
    if (activeItemId) {
      const exact = allActiveItems.find((i) => i.id === activeItemId);
      if (exact) return exact;
    }
    return (
      allActiveItems.find(
        (i) => i.status !== "confirmed" && i.status !== "na"
      ) ??
      allActiveItems[0] ??
      null
    );
  }, [allActiveItems, activeItemId]);

  const validMessageIds = React.useMemo(
    () => new Set(messagesList.map((m) => m.id)),
    [messagesList]
  );

  const selectedMessageId = React.useMemo(() => {
    if (
      activeItemId !== null &&
      activeItemId !== messageSelection.seenActiveItemId &&
      activeItem
    ) {
      const itemMsgId = resolveItemMessageId(activeItem);
      if (validMessageIds.has(itemMsgId)) {
        return itemMsgId;
      }
    }
    if (validMessageIds.has(messageSelection.msgId)) {
      return messageSelection.msgId;
    }
    return messagesList[0]?.id ?? "M1";
  }, [activeItemId, messageSelection, activeItem, validMessageIds, messagesList]);

  const activeMessage = React.useMemo(
    () =>
      messagesList.find((m) => m.id === selectedMessageId) ??
      messagesList[0],
    [messagesList, selectedMessageId]
  );

  const perMessageHighlightCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const msg of messagesList) {
      counts[msg.id] = 0;
    }
    for (const fId of FIELD_IDS) {
      const audit = analysis.fields[fId];
      if (!audit || audit.status === "na") continue;
      for (const item of audit.items) {
        if (item.status === "na" || item.status === "missing") continue;
        if (item.flags.includes("manual_user_entry")) continue;
        if (item.origEnd <= item.origStart) continue;
        const msgId = resolveItemMessageId(item);
        counts[msgId] = (counts[msgId] ?? 0) + 1;
      }
    }
    return counts;
  }, [analysis.fields, messagesList]);

  const activeMessageFields = React.useMemo(() => {
    if (messagesList.length <= 1) {
      return analysis.fields;
    }
    const scoped = {} as Record<FieldId, FieldAudit>;
    for (const fId of FIELD_IDS) {
      const audit = analysis.fields[fId];
      scoped[fId] = {
        fieldId: fId,
        status: audit.status,
        items: audit.items.filter(
          (i) => resolveItemMessageId(i) === activeMessage.id
        ),
      };
    }
    return scoped;
  }, [analysis.fields, messagesList.length, activeMessage.id]);

  const segments = React.useMemo(
    () => buildHighlightSegments(activeMessage.originalText, activeMessageFields),
    [activeMessage.originalText, activeMessageFields]
  );

  const uncoveredSentences = React.useMemo(() => {
    if (messagesList.length <= 1 && analysis.uncoveredSentences) {
      return analysis.uncoveredSentences;
    }
    return findUncoveredSentences(
      activeMessage.originalText,
      collectVerifiedOriginalRanges(activeMessageFields)
    );
  }, [
    messagesList.length,
    analysis.uncoveredSentences,
    activeMessage.originalText,
    activeMessageFields,
  ]);

  React.useEffect(() => {
    if (!activeItemId) return;
    const raf = window.requestAnimationFrame(() => {
      const el = itemRefs.current[activeItemId];
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeItemId, activeMessage.id]);

  React.useEffect(() => {
    if (inspectMaskedSignal <= 0) return;

    const rafOpen = window.requestAnimationFrame(() => {
      setShowMasked(true);
      setHighlightMasked(true);
    });

    const scrollTimer = window.setTimeout(() => {
      const el = maskedSectionRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const outOfView =
        rect.top < 90 || rect.bottom > window.innerHeight - 24;
      if (outOfView) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 180);

    const clearTimer = window.setTimeout(() => {
      setHighlightMasked(false);
    }, 1050);

    return () => {
      window.cancelAnimationFrame(rafOpen);
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [inspectMaskedSignal]);

  const firstSegmentForItem = React.useMemo(() => {
    const map = new Map<string, number>();
    segments.forEach((seg, idx) => {
      for (const item of seg.items) {
        if (!map.has(item.id)) {
          map.set(item.id, idx);
        }
      }
    });
    return map;
  }, [segments]);

  const activeMeta = activeItem ? FIELD_META_BY_ID[activeItem.fieldId] : null;
  const activeDisplay = activeItem
    ? activeItem.status === "confirmed" &&
      (activeItem.isOutOfScope || activeItem.polarity === "exclude")
      ? OUT_OF_SCOPE_DISPLAY
      : STATUS_DISPLAY[activeItem.status]
    : null;
  const activeCallout = activeItem ? getPrimaryCallout(activeItem) : null;
  const activeHasNegation = activeItem
    ? activeItem.polarity === "exclude" ||
      activeItem.flags.some((f) => f.startsWith("check_negation:"))
    : false;
  const activeRawSlice = React.useMemo(() => {
    if (!activeItem || activeItem.origEnd <= activeItem.origStart) return null;
    const itemMsg =
      messagesList.find((m) => m.id === resolveItemMessageId(activeItem)) ??
      activeMessage;
    if (activeItem.origEnd > itemMsg.originalText.length) return null;
    return itemMsg.originalText.slice(activeItem.origStart, activeItem.origEnd);
  }, [activeItem, messagesList, activeMessage]);

  const overlappingPeers = React.useMemo(() => {
    if (!activeItem || overlappingIds.length < 2) return [];
    if (!overlappingIds.includes(activeItem.id)) return [];
    return overlappingIds
      .map((id) => allActiveItems.find((item) => item.id === id))
      .filter((item): item is VerifiedItem => Boolean(item));
  }, [activeItem, allActiveItems, overlappingIds]);

  const isEditingValue =
    Boolean(activeItem) && editingForItemId === activeItem?.id;

  const handleSegmentClick = (items: readonly VerifiedItem[]) => {
    if (items.length === 0) return;
    setUncoveredSelection(null);
    setOverlappingIds(items.map((i) => i.id));
    dispatch({
      type: "SET_ACTIVE_ITEM",
      itemId: items[0].id,
    });
  };

  const handleUncoveredClick = (sentence: UncoveredSentence) => {
    setOverlappingIds([]);
    setUncoveredSelection({ sentence, seenActiveItemId: activeItemId });
    setUncoveredTargetField(guessFieldForSentence(sentence.text));
  };

  return (
    <div className="paper-card flex flex-col gap-3.5 rounded-2xl p-4 sm:p-6">
      {/* Utility header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] font-medium text-muted-foreground">
          <span className="underline decoration-[2px] decoration-[#2B7A58] underline-offset-4 text-foreground/85 dark:decoration-[#59C39F]">
            Confirmed
          </span>
          <span className="underline decoration-dashed decoration-[2px] decoration-[#21766B] underline-offset-4 text-foreground/85 dark:decoration-[#52BFA9]">
            Out of Scope
          </span>
          <span className="underline decoration-wavy decoration-[1.5px] decoration-[#9E6118] underline-offset-4 text-foreground/85 dark:decoration-[#E0A055]">
            Unclear / Needs Review
          </span>
          <span className="underline decoration-wavy decoration-[2px] decoration-[#B43C3C] underline-offset-4 text-foreground/85 dark:decoration-[#DF7C7F]">
            Contradiction
          </span>
        </div>

        <div className="no-print flex flex-wrap items-center gap-1.5">
          {uncoveredSentences.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setShowUnmapped((prev) => {
                  const next = !prev;
                  if (!next) setUncoveredSelection(null);
                  return next;
                });
              }}
              className={`tactile-press h-7 gap-1.5 rounded-full px-3 text-[11px] font-medium shadow-none ${
                showUnmapped
                  ? "border-slate-500/50 bg-slate-500/12 text-foreground"
                  : "border-border bg-background/70 hover:bg-secondary"
              }`}
            >
              {showUnmapped ? (
                <EyeOff className="size-3" />
              ) : (
                <Eye className="size-3" />
              )}
              Show unmapped ({uncoveredSentences.length})
            </Button>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowMasked((prev) => !prev)}
            className="tactile-press h-7 gap-1.5 rounded-full border-border bg-background/70 px-3 text-[11px] font-medium shadow-none hover:bg-secondary"
          >
            {showMasked ? (
              <>
                <EyeOff className="size-3" />
                Hide Masked Payload
              </>
            ) : (
              <>
                <Eye className="size-3" />
                Inspect Masked Payload
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Multi-Message Selector Strip (when replies have been merged) */}
      {messagesList.length > 1 ? (
        <div
          role="tablist"
          aria-label="Merged client messages"
          className="no-print flex flex-wrap items-center gap-1.5 rounded-xl border border-border/80 bg-secondary/45 px-2.5 py-2"
        >
          {messagesList.map((msg) => {
            const isSelected = msg.id === activeMessage.id;
            const hlCount = perMessageHighlightCounts[msg.id] ?? 0;
            return (
              <button
                key={msg.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  setUncoveredSelection(null);
                  setMessageSelection({
                    msgId: msg.id,
                    seenActiveItemId: activeItemId,
                  });
                }}
                className={`tactile-press cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[10px] font-medium transition-colors ${
                  isSelected
                    ? "border-brand bg-brand/12 text-foreground font-semibold shadow-2xs"
                    : "border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {msg.id}: {msg.label} ({hlCount})
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Thread Engine Bar (multi-turn chats only) */}
      {analysis.thread?.isThread && activeMessage.id === "M1" ? (
        <div
          aria-label="Thread Engine Controls"
          className="no-print flex flex-col gap-2 rounded-xl border border-border/85 bg-secondary/45 px-3 py-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-0.5 font-mono text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Speakers:
              </span>
              {analysis.thread.speakers.map((sp) => {
                const pillStyle =
                  sp.role === "client"
                    ? "border-[#2B7A58]/35 bg-[#2B7A58]/10 text-[#226247] hover:bg-[#2B7A58]/16 dark:border-[#59C39F]/35 dark:bg-[#59C39F]/16 dark:text-[#78D7B6]"
                    : sp.role === "freelancer"
                      ? "border-[#9E6118]/35 bg-[#F4E9D8] text-[#8F5512] hover:brightness-97 dark:border-[#E0A055]/35 dark:bg-[#E0A055]/18 dark:text-[#E0A055]"
                      : "border-border bg-card text-muted-foreground hover:text-foreground";
                return (
                  <button
                    key={sp.name}
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: "UPDATE_SPEAKER_ROLE",
                        speaker: sp.name,
                        role: nextSpeakerRole(sp.role),
                      })
                    }
                    title={`Click to change role for ${sp.name} (Client -> Freelancer -> Unknown)`}
                    className={`tactile-press cursor-pointer rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-medium transition-colors ${pillStyle}`}
                  >
                    {sp.name}: {formatSpeakerRole(sp.role)} ({sp.turnCount})
                  </button>
                );
              })}
            </div>

            {analysis.thread.distilled ? (
              <button
                type="button"
                onClick={() => setShowOmittedTurns((prev) => !prev)}
                aria-expanded={showOmittedTurns}
                className="tactile-press cursor-pointer rounded-full border border-border bg-card px-2.5 py-0.5 font-mono text-[10px] font-medium text-foreground shadow-2xs hover:bg-secondary"
              >
                Distilled {analysis.thread.originalCharCount.toLocaleString()} -&gt;{" "}
                {analysis.thread.distilledCharCount.toLocaleString()} chars -{" "}
                {analysis.thread.omittedChatterCount} chatter turn
                {analysis.thread.omittedChatterCount === 1 ? "" : "s"} omitted
                {analysis.thread.omittedOverflowCount > 0
                  ? `, ${analysis.thread.omittedOverflowCount} overflow`
                  : ""}
              </button>
            ) : null}
          </div>

          {showOmittedTurns && analysis.thread.distilled ? (
            <div className="max-h-36 overflow-y-auto rounded-lg border border-border/75 bg-card/85 px-2.5 py-2 text-[11px] text-muted-foreground">
              <div className="mb-1 font-mono text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Omitted Low-Signal Turns
              </div>
              <ul className="flex flex-col gap-1">
                {analysis.thread.turns
                  .filter((t) => !t.distilled)
                  .map((t) => (
                    <li key={t.id} className="font-mono text-[10px] leading-snug">
                      <span className="font-semibold text-foreground/85">
                        {t.id} - {t.speaker} ({formatSpeakerRole(t.role)}):
                      </span>{" "}
                      <span>
                        {t.rawText.replace(/\s+/g, " ").trim().slice(0, 140)}
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Expandable Masked Payload Inspection */}
      <AnimatePresence initial={false}>
        {showMasked ? (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className="overflow-hidden"
          >
            <div
              ref={maskedSectionRef}
              className={`rounded-xl border p-3.5 transition-colors duration-300 ${
                highlightMasked
                  ? "animate-masked-attention border-brand bg-secondary ring-2 ring-brand/40 shadow-sm"
                  : "border-border bg-secondary/60"
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground">
                  Exact Masked Payload ({activeMessage.id}) Sent to Server (
                  {activeMessage.replacements.length} PII replacement
                  {activeMessage.replacements.length === 1 ? "" : "s"})
                </span>
                <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                  {activeMessage.maskedText.length} chars
                </span>
              </div>
              <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground">
                {activeMessage.maskedText}
              </pre>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Editorial Client Quote Canvas (bounded scroll on >=1280px sticky dock) */}
      <div className="print-full-scroll px-1 py-1 font-sans text-[15px] leading-[1.85] text-foreground whitespace-pre-wrap break-words sm:px-2 sm:text-[16px] sm:leading-[1.85] xl:max-h-[34vh] xl:overflow-y-auto">
        {segments.map((seg, idx) => {
          if (seg.items.length === 0) {
            if (!showUnmapped || uncoveredSentences.length === 0) {
              return <span key={`${seg.start}-${seg.end}`}>{seg.text}</span>;
            }
            const subParts = splitUncoveredInPlainSegment(
              seg.start,
              seg.text,
              uncoveredSentences
            );
            return (
              <React.Fragment key={`${seg.start}-${seg.end}`}>
                {subParts.map((part) => {
                  if (part.kind === "plain") {
                    return (
                      <span key={`${part.start}-${part.end}`}>{part.text}</span>
                    );
                  }
                  const s = part.sentence;
                  const isActiveUnc =
                    activeUncovered !== null &&
                    activeUncovered.start === s.start &&
                    activeUncovered.end === s.end;
                  return (
                    <button
                      key={`unc-${s.start}-${s.end}`}
                      type="button"
                      onClick={() => handleUncoveredClick(s)}
                      className={`mark-clone inline cursor-pointer rounded-[2px] py-0.5 text-left underline decoration-dashed decoration-[1.5px] decoration-slate-400/90 underline-offset-[5px] transition-colors hover:bg-slate-500/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:decoration-slate-500 dark:hover:bg-slate-400/18 ${
                        isActiveUnc
                          ? "bg-slate-500/16 ring-1 ring-slate-500/40 dark:bg-slate-400/20"
                          : ""
                      }`}
                    >
                      {s.text}
                    </button>
                  );
                })}
              </React.Fragment>
            );
          }

          const display = getSegmentDisplay(seg.items, seg.dominantStatus);
          const segKey = `${seg.start}-${seg.end}`;
          const isHighlighted =
            !activeUncovered &&
            activeItem !== null &&
            seg.items.some((item) => item.id === activeItem.id);
          const isCrossHovered =
            hoveredItemId !== null &&
            seg.items.some((item) => item.id === hoveredItemId);

          return (
            <button
              key={segKey}
              ref={(node) => {
                for (const item of seg.items) {
                  if (firstSegmentForItem.get(item.id) === idx) {
                    itemRefs.current[item.id] = node;
                  }
                }
              }}
              type="button"
              onClick={() => handleSegmentClick(seg.items)}
              onMouseEnter={() => onHoverItem?.(seg.items[0].id)}
              onMouseLeave={() => onHoverItem?.(null)}
              className={`mark-clone inline scroll-mt-24 cursor-pointer rounded-[2px] py-0.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                display?.underlineClass ?? ""
              } ${isHighlighted ? display?.activeHighlightClass ?? "" : ""} ${
                isCrossHovered && !isHighlighted
                  ? "bg-brand/15 ring-1 ring-brand/45"
                  : ""
              }`}
            >
              {seg.text}
            </button>
          );
        })}
      </div>

      {/* Single Anchored Bottom Inspector Bar (replaces floating popover + thin strip) */}
      <div className="no-print">
        <AnimatePresence mode="wait" initial={false}>
          {activeUncovered ? (
            <motion.div
              key={`uncovered-${activeUncovered.start}-${activeUncovered.end}`}
              initial={{ opacity: 0, transform: "translateY(4px)" }}
              animate={{ opacity: 1, transform: "translateY(0px)" }}
              exit={{ opacity: 0, transform: "translateY(-3px)" }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
              className="flex flex-col gap-2.5 rounded-xl border border-slate-500/35 bg-[#FAF8F4] p-3.5 dark:bg-secondary/80"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-500/30 bg-slate-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-foreground uppercase">
                    Unmapped Sentence
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    slice[{activeUncovered.start}..{activeUncovered.end}]
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setUncoveredSelection(null)}
                  aria-label="Close unmapped sentence inspector"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>

              <div className="rounded-lg border border-border/80 bg-background/70 px-2.5 py-1.5 font-mono text-[11px] text-foreground break-words">
                &quot;{activeUncovered.text}&quot;
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <label
                    htmlFor="uncovered-field-select"
                    className="text-[11px] text-muted-foreground"
                  >
                    Target field:
                  </label>
                  <select
                    id="uncovered-field-select"
                    value={uncoveredTargetField}
                    onChange={(e) =>
                      setUncoveredTargetField(e.target.value as FieldId)
                    }
                    className="h-7 rounded-lg border border-input bg-card px-2 text-[11px] text-foreground focus:outline-none focus:ring-2 focus:ring-ring/25"
                  >
                    {BRIEF_SCHEMA.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      dispatch({
                        type: "ADD_ITEM_FROM_UNCOVERED",
                        fieldId: uncoveredTargetField,
                        text: activeUncovered.text,
                        start: activeUncovered.start,
                        end: activeUncovered.end,
                        messageId: activeMessage.id,
                      });
                      toast.success(
                        `Added to ${FIELD_META_BY_ID[uncoveredTargetField].label}`
                      );
                      setUncoveredSelection(null);
                    }}
                    className="tactile-press h-7 gap-1 rounded-lg border-border bg-card px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary"
                  >
                    <Plus className="size-3" />
                    Add to Brief
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      dispatch({
                        type: "ADD_CUSTOM_QUESTION",
                        fieldId: uncoveredTargetField,
                        text: `Could you clarify what you meant by "${activeUncovered.text}"?`,
                      });
                      dispatch({ type: "SET_ACTIVE_TAB", tab: "questions" });
                      toast.success("Added to Client Email questions");
                      setUncoveredSelection(null);
                    }}
                    className="tactile-press h-7 gap-1 rounded-lg bg-brand px-3 text-[11px] font-semibold text-brand-foreground hover:brightness-110"
                  >
                    <MessageSquarePlus className="size-3" />
                    Turn into Question
                  </Button>
                </div>
              </div>
            </motion.div>
          ) : activeItem && activeMeta && activeDisplay ? (
            <motion.div
              key={activeItem.id}
              initial={{ opacity: 0, transform: "translateY(4px)" }}
              animate={{ opacity: 1, transform: "translateY(0px)" }}
              exit={{ opacity: 0, transform: "translateY(-3px)" }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
              className="flex flex-col gap-2.5 rounded-xl border border-border bg-[#FAF8F4] p-3.5 dark:bg-secondary/80"
            >
              {/* Inspector Header: Field badge, status, edited indicator, sibling pills */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    {activeMeta.label}
                  </span>
                  <StatusTag display={activeDisplay} />
                  {formatMessageProvenanceLabel(activeItem) ? (
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
                        activeItem.sourceRole === "freelancer"
                          ? "border-[#9E6118]/35 bg-[#F4E9D8] text-[#8F5512] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/18 dark:text-[#E0A055]"
                          : "border-border bg-card text-muted-foreground"
                      }`}
                    >
                      {formatMessageProvenanceLabel(activeItem)}
                    </span>
                  ) : null}
                  {activeItem.isSuperseded ? (
                    <span className="inline-flex items-center rounded-full border border-border bg-secondary px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                      Superseded
                      {activeItem.supersededByMessageId
                        ? ` by ${activeItem.supersededByMessageId}`
                        : ""}
                    </span>
                  ) : activeItem.userEdited ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 font-mono text-[10px] font-medium text-brand">
                      Edited by you
                    </span>
                  ) : activeItem.auditorVerdict === "downgrade" ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#9E6118]/35 bg-[#F4E9D8] px-2 py-0.5 font-mono text-[10px] font-medium text-[#8F5512] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/18 dark:text-[#E0A055]">
                      Auditor downgraded (Pass 1 Confirmed -&gt; Unclear
                      {typeof activeItem.auditorConfidence === "number"
                        ? ` | ${Math.round(activeItem.auditorConfidence * 100)}% conf`
                        : ""}
                      )
                    </span>
                  ) : activeItem.status === "confirmed" &&
                    activeItem.auditorVerdict === "keep" ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#2B7A58]/30 bg-[#2B7A58]/10 px-2 py-0.5 font-mono text-[10px] font-medium text-[#2B7A58] dark:border-[#59C39F]/35 dark:bg-[#59C39F]/16 dark:text-[#59C39F]">
                      Audit verified
                    </span>
                  ) : null}
                  {activeItem.userEdited && activeItem.originalValue ? (
                    <button
                      type="button"
                      onClick={() => {
                        dispatch({
                          type: "RESTORE_ITEM_VALUE",
                          fieldId: activeItem.fieldId,
                          itemId: activeItem.id,
                        });
                        toast.success("Restored original extracted value");
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      <RotateCcw className="size-3" />
                      Restore
                    </button>
                  ) : null}
                </div>

                {overlappingPeers.length > 1 ? (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="font-mono text-[10px] text-muted-foreground">
                      Overlaps:
                    </span>
                    {overlappingPeers.map((peer) => (
                      <button
                        key={peer.id}
                        type="button"
                        onClick={() =>
                          dispatch({ type: "SET_ACTIVE_ITEM", itemId: peer.id })
                        }
                        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                          peer.id === activeItem.id
                            ? "border-brand bg-brand/12 text-foreground font-semibold"
                            : "border-border bg-card text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {FIELD_META_BY_ID[peer.fieldId].label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Gate-1 Slice Proof + Inline Value Toggle */}
              <div className="flex flex-col gap-1.5 rounded-lg border border-border/80 bg-background/75 px-2.5 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono text-muted-foreground">
                    {activeRawSlice !== null
                      ? `slice[${activeItem.origStart}..${activeItem.origEnd}]: "${activeRawSlice}"`
                      : `manual_entry: "${activeItem.value}"`}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingForItemId((prev) =>
                        prev === activeItem.id ? null : activeItem.id
                      )
                    }
                    className="inline-flex shrink-0 items-center gap-1 font-medium text-muted-foreground hover:text-foreground"
                  >
                    <Pencil className="size-3" />
                    {isEditingValue ? "Close editor" : "Edit value"}
                  </button>
                </div>

                {isEditingValue ? (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <input
                      type="text"
                      value={activeItem.value}
                      aria-label={`Edit ${activeMeta.label} value`}
                      onChange={(e) =>
                        dispatch({
                          type: "EDIT_ITEM_VALUE",
                          fieldId: activeItem.fieldId,
                          itemId: activeItem.id,
                          value: e.target.value,
                        })
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") setEditingForItemId(null);
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-input bg-card px-2.5 py-1 font-mono text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/25"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setEditingForItemId(null)}
                      className="h-7 rounded-lg border-border bg-card px-2.5 text-[11px]"
                    >
                      Done
                    </Button>
                  </div>
                ) : (
                  <div className="text-xs font-medium text-foreground">
                    Extracted: {activeItem.value}
                  </div>
                )}
              </div>

              {/* Human-Readable Risk / Decide Callout */}
              {activeCallout ? (
                <div className="flex flex-col gap-0.5 rounded-lg border border-border/70 bg-card/85 px-2.5 py-2 text-[11px] leading-relaxed">
                  <div>
                    <span className="font-semibold text-[#9E6118] dark:text-[#E0A055]">
                      Risk:{" "}
                    </span>
                    <span className="text-foreground/90">
                      {activeCallout.risk}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-foreground">
                      Decide:{" "}
                    </span>
                    <span className="text-muted-foreground">
                      {activeCallout.decide}
                    </span>
                  </div>
                </div>
              ) : null}

              {/* All Inspector Actions */}
              <div className="flex flex-wrap items-center gap-1.5">
                {activeItem.auditorVerdict === "downgrade" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="tactile-press h-7 rounded-lg border-brand/45 bg-brand/10 px-2.5 text-[11px] font-medium text-brand hover:bg-brand/18"
                    onClick={() => {
                      dispatch({
                        type: "OVERRIDE_AUDITOR_KEEP",
                        fieldId: activeItem.fieldId,
                        itemId: activeItem.id,
                      });
                      toast.success(`Overrode Auditor: kept ${activeMeta.label}`);
                    }}
                  >
                    Override Auditor
                  </Button>
                ) : null}

                <Button
                  type="button"
                  size="sm"
                  variant={activeHasNegation ? "outline" : "default"}
                  className={`tactile-press h-7 rounded-lg px-2.5 text-[11px] ${
                    !activeHasNegation
                      ? "bg-brand text-brand-foreground hover:brightness-110"
                      : "border-border bg-card"
                  }`}
                  onClick={() => {
                    dispatch({
                      type: "ACCEPT_AS_DELIVERABLE",
                      fieldId: activeItem.fieldId,
                      itemId: activeItem.id,
                    });
                    toast.success(`Confirmed ${activeMeta.label}`);
                  }}
                >
                  Confirm
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant={activeHasNegation ? "default" : "outline"}
                  className={`tactile-press h-7 rounded-lg px-2.5 text-[11px] ${
                    activeHasNegation
                      ? "bg-[#21766B] text-white hover:brightness-110 dark:bg-[#52BFA9] dark:text-[#111]"
                      : "border-border bg-card"
                  }`}
                  onClick={() => {
                    dispatch({
                      type: "CONFIRM_OUT_OF_SCOPE",
                      fieldId: activeItem.fieldId,
                      itemId: activeItem.id,
                    });
                    toast.success(`Marked ${activeMeta.label} as Out of Scope`);
                  }}
                >
                  Confirm Out of Scope
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="tactile-press h-7 rounded-lg border-border bg-card px-2.5 text-[11px]"
                  onClick={() =>
                    dispatch({
                      type: "DOWNGRADE_TO_UNCLEAR",
                      fieldId: activeItem.fieldId,
                      itemId: activeItem.id,
                    })
                  }
                >
                  Downgrade
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="tactile-press h-7 rounded-lg border-border bg-card px-2.5 text-[11px]"
                  onClick={() => {
                    dispatch({
                      type: "MARK_FIELD_NA",
                      fieldId: activeItem.fieldId,
                    });
                    toast.success(`Marked ${activeMeta.label} N/A`);
                  }}
                >
                  Mark N/A
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="tactile-press h-7 gap-1 rounded-lg px-2.5 text-[11px] text-brand hover:bg-brand/10"
                  onClick={() =>
                    dispatch({
                      type: "FOCUS_QUESTION_FOR_ITEM",
                      fieldId: activeItem.fieldId,
                      itemId: activeItem.id,
                    })
                  }
                >
                  <MessageSquarePlus className="size-3" />
                  Add Question
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="tactile-press h-7 rounded-lg px-2.5 text-[11px] text-muted-foreground hover:text-destructive"
                  onClick={() =>
                    dispatch({
                      type: "DISMISS_ITEM",
                      fieldId: activeItem.fieldId,
                      itemId: activeItem.id,
                    })
                  }
                >
                  Dismiss Hit
                </Button>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <p className="no-print text-[11px] text-muted-foreground">
        Click any underlined phrase to inspect exact source slices, edit values,
        or log exclusions. Unmentioned fields remain marked{" "}
        <span className="font-medium text-foreground">To be confirmed</span>.
      </p>
    </div>
  );
}
