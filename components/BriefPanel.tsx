"use client";

import * as React from "react";
import {
  Check,
  CheckCheck,
  Copy,
  FileJson,
  Link2,
  Plus,
  Printer,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import type { BriefAnalysis, FieldAudit, FieldId } from "@/lib/types/brief";
import {
  BRIEF_SCHEMA,
  FIELD_META_BY_ID,
  type FieldMetadata,
} from "@/lib/rules/schema";
import {
  BUILDABLE_DELIVERABLE_FIELDS,
  formatAnalysisJson,
  formatDeliverablesChecklist,
  formatFullBrief,
  getDeliverableItems,
  getOutOfScopeItems,
  type EmailDraftOptions,
  type ExportFormat,
  type QuestionScope,
} from "@/lib/engine/exportFormat";
import { copyTextWithFallback } from "@/lib/engine/clipboard";
import { getPrimaryCallout } from "@/lib/engine/flagCallouts";
import { detectGapChips } from "@/lib/engine/gapChips";
import {
  countCleanFallbackHits,
  type WorkspaceAction,
} from "@/lib/engine/reducer";
import {
  OUT_OF_SCOPE_DISPLAY,
  PRIORITY_LABELS,
  STATUS_DISPLAY,
} from "@/components/statusStyles";
import { StatusTag } from "@/components/StatusTag";
import { Button } from "@/components/ui/button";

export type BriefStatusFilter = "all" | "confirmed" | "unclear" | "missing";

const FLAGGED_SEVERITY: Record<string, number> = {
  contradiction: 3,
  unclear: 2,
  detected_needs_review: 1,
};

export function triggerJsonDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function useCopyFeedback() {
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  const copy = React.useCallback(
    async (key: string, text: string, fallbackTitle: string) => {
      const ok = await copyTextWithFallback(text, fallbackTitle);
      if (ok) {
        setCopiedKey(key);
        toast.success("Copied to clipboard");
        setTimeout(() => {
          setCopiedKey((current) => (current === key ? null : current));
        }, 1800);
      }
    },
    []
  );

  return { copiedKey, copy };
}

function CopyPair({
  idPrefix,
  onCopy,
  onExportJson,
  copiedKey,
}: {
  idPrefix: string;
  onCopy: (key: string, format: ExportFormat) => void;
  onExportJson?: () => void;
  copiedKey: string | null;
}) {
  return (
    <div className="no-print flex flex-wrap items-center gap-1.5">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="tactile-press h-7 gap-1 rounded-full border-border bg-card px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary"
        onClick={() => onCopy(`${idPrefix}_plain`, "plain")}
      >
        {copiedKey === `${idPrefix}_plain` ? (
          <>
            <Check className="size-3 text-[#2B7A58] dark:text-[#59C39F]" />
            Copied!
          </>
        ) : (
          <>
            <Copy className="size-3 text-muted-foreground" />
            Copy Plain Text
          </>
        )}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="tactile-press h-7 gap-1 rounded-full border-border bg-card px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary"
        onClick={() => onCopy(`${idPrefix}_md`, "markdown")}
      >
        {copiedKey === `${idPrefix}_md` ? (
          <>
            <Check className="size-3 text-[#2B7A58] dark:text-[#59C39F]" />
            Copied!
          </>
        ) : (
          <>
            <Copy className="size-3 text-muted-foreground" />
            Copy Markdown
          </>
        )}
      </Button>
      {onExportJson ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="tactile-press h-7 gap-1 rounded-full border-border bg-card px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary"
          onClick={onExportJson}
        >
          <FileJson className="size-3 text-muted-foreground" />
          .json
        </Button>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="tactile-press h-7 gap-1 rounded-full border-border bg-card px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary"
        onClick={() => window.print()}
      >
        <Printer className="size-3 text-muted-foreground" />
        Print / PDF
      </Button>
    </div>
  );
}

function matchesStatusFilter(
  status: FieldAudit["status"],
  filter: BriefStatusFilter
): boolean {
  if (filter === "all") return true;
  if (filter === "confirmed") return status === "confirmed";
  if (filter === "unclear") {
    return (
      status === "unclear" ||
      status === "detected_needs_review" ||
      status === "contradiction"
    );
  }
  return status === "missing";
}

function FieldAuditRow({
  meta,
  audit,
  isPulsed,
  dispatch,
  onJumpToItem,
  onHoverItem,
}: {
  meta: FieldMetadata;
  audit: FieldAudit;
  isPulsed: boolean;
  dispatch: React.Dispatch<WorkspaceAction>;
  onJumpToItem: (itemId: string) => void;
  onHoverItem?: (itemId: string | null) => void;
}) {
  const [manualDraft, setManualDraft] = React.useState("");
  const [showManualInput, setShowManualInput] = React.useState(false);

  const statusDisplay = STATUS_DISPLAY[audit.status];

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualDraft.trim()) return;
    dispatch({
      type: "SET_MANUAL_FIELD_VALUE",
      fieldId: meta.id,
      value: manualDraft,
    });
    toast.success(`Saved ${meta.label}`);
    setManualDraft("");
    setShowManualInput(false);
  };

  return (
    <div
      id={`brief-field-${meta.id}`}
      className={`flex scroll-mt-24 flex-col gap-2.5 rounded-xl border-b border-border/75 py-3.5 transition-shadow last:border-b-0 ${
        isPulsed ? "animate-card-pulse bg-secondary/40 px-2.5" : ""
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-medium text-foreground">
            {meta.label}
          </span>
          <span className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">
            {PRIORITY_LABELS[meta.priority]} {meta.weight}pt
          </span>
          <StatusTag display={statusDisplay} />
        </div>

        <div className="no-print flex items-center gap-1">
          {audit.status === "missing" ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="tactile-press h-6 gap-1 rounded-full px-2.5 text-[11px] text-muted-foreground hover:text-foreground"
              onClick={() => setShowManualInput((prev) => !prev)}
            >
              <Plus className="size-3" />
              Fill manually
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="tactile-press h-6 rounded-full px-2.5 text-[11px] text-muted-foreground hover:text-foreground"
            onClick={() =>
              dispatch({ type: "MARK_FIELD_NA", fieldId: meta.id })
            }
          >
            {audit.status === "na" ? "Restore field" : "Mark N/A"}
          </Button>
        </div>
      </div>

      {audit.status === "missing" && showManualInput ? (
        <form
          onSubmit={handleManualSubmit}
          className="no-print flex items-center gap-2"
        >
          <input
            type="text"
            value={manualDraft}
            onChange={(e) => setManualDraft(e.target.value)}
            placeholder={`Enter ${meta.label.toLowerCase()}...`}
            className="flex-1 rounded-xl border border-input bg-card px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/25"
          />
          <Button
            type="submit"
            size="sm"
            className="tactile-press h-7 rounded-full bg-brand px-3.5 text-xs font-medium text-brand-foreground hover:brightness-110"
          >
            Save
          </Button>
        </form>
      ) : null}

      {audit.items.length > 0 && audit.status !== "na" ? (
        <div className="flex flex-col gap-2">
          {[...audit.items]
            .filter((item) => item.status !== "na" || Boolean(item.isSuperseded))
            .sort(
              (a, b) => Number(Boolean(a.isSuperseded)) - Number(Boolean(b.isSuperseded))
            )
            .map((item) => {
              const isConfirmedOut =
                item.status === "confirmed" &&
                (item.isOutOfScope || item.polarity === "exclude");
              const itemDisplay = isConfirmedOut
                ? OUT_OF_SCOPE_DISPLAY
                : STATUS_DISPLAY[item.status];
              const isManual = item.flags.includes("manual_user_promotion") ||
                item.flags.includes("manual_user_entry");
              const callout = getPrimaryCallout(item);
              const roleText =
                item.sourceRole === "client"
                  ? "Client"
                  : item.sourceRole === "freelancer"
                    ? "Freelancer"
                    : "Unknown";

              return (
                <div
                  key={item.id}
                  onMouseEnter={() => onHoverItem?.(item.id)}
                  onMouseLeave={() => onHoverItem?.(null)}
                  className={`flex flex-col gap-2 rounded-xl border p-2.5 transition-colors ${
                    item.isSuperseded
                      ? "border-border/65 bg-secondary/35 opacity-75"
                      : "border-border bg-card/85 hover:bg-card"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={item.value}
                      readOnly={Boolean(item.isSuperseded)}
                      aria-label={`${meta.label} value`}
                      onChange={(e) =>
                        dispatch({
                          type: "EDIT_ITEM_VALUE",
                          fieldId: meta.id,
                          itemId: item.id,
                          value: e.target.value,
                        })
                      }
                      className={`min-w-0 w-full flex-1 rounded-lg border border-input bg-background/65 px-2.5 py-1 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-ring/25 ${
                        item.isSuperseded
                          ? "line-through text-muted-foreground"
                          : "text-foreground"
                      }`}
                    />
                    {item.sourceMessageId ? (
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
                          item.sourceRole === "freelancer"
                            ? "border-[#9E6118]/35 bg-[#F4E9D8] text-[#8F5512] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/18 dark:text-[#E0A055]"
                            : "border-border bg-secondary/75 text-muted-foreground"
                        }`}
                      >
                        {/^T\d+$/.test(item.sourceMessageId)
                          ? `${item.sourceMessageId} - ${item.sourceSpeaker ?? "Speaker"} (${roleText})`
                          : item.sourceMessageId}
                      </span>
                    ) : null}
                    {item.isSuperseded ? (
                      <span className="inline-flex items-center rounded-full border border-border bg-secondary px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                        Superseded
                        {item.supersededByMessageId
                          ? ` by ${item.supersededByMessageId}`
                          : ""}
                      </span>
                    ) : item.userEdited ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 font-mono text-[10px] font-medium text-brand">
                        Edited by you
                      </span>
                    ) : item.auditorVerdict === "downgrade" ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#9E6118]/35 bg-[#F4E9D8] px-2 py-0.5 font-mono text-[10px] font-medium text-[#8F5512] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/18 dark:text-[#E0A055]">
                        Auditor downgraded (Pass 1 Confirmed -&gt; Unclear
                        {typeof item.auditorConfidence === "number"
                          ? ` | ${Math.round(item.auditorConfidence * 100)}% conf`
                          : ""}
                        )
                      </span>
                    ) : item.status === "confirmed" &&
                      item.auditorVerdict === "keep" ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#2B7A58]/30 bg-[#2B7A58]/10 px-2 py-0.5 font-mono text-[10px] font-medium text-[#2B7A58] dark:border-[#59C39F]/35 dark:bg-[#59C39F]/16 dark:text-[#59C39F]">
                        Audit verified
                      </span>
                    ) : null}
                    {!item.isSuperseded &&
                    item.userEdited &&
                    item.originalValue ? (
                      <button
                        type="button"
                        onClick={() =>
                          dispatch({
                            type: "RESTORE_ITEM_VALUE",
                            fieldId: meta.id,
                            itemId: item.id,
                          })
                        }
                        className="no-print inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                      >
                        <RotateCcw className="size-3" />
                        Restore
                      </button>
                    ) : null}
                    {!item.isSuperseded ? (
                      <StatusTag display={itemDisplay} />
                    ) : null}
                  </div>

                  {callout ? (
                    <div className="rounded-lg border border-border/65 bg-secondary/50 px-2.5 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
                      <span className="font-semibold text-[#9E6118] dark:text-[#E0A055]">
                        Risk:{" "}
                      </span>
                      <span className="text-foreground/90">{callout.risk} </span>
                      <span className="font-semibold text-foreground">
                        Decide:{" "}
                      </span>
                      <span>{callout.decide}</span>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    {item.evidenceSpan ? (
                      <button
                        type="button"
                        onClick={() => onJumpToItem(item.id)}
                        className="inline-flex items-center gap-1 text-left text-muted-foreground underline decoration-dotted underline-offset-2 transition-colors hover:text-foreground"
                      >
                        <Link2 className="size-3 shrink-0" />
                        <span>Source: &quot;{item.evidenceSpan}&quot;</span>
                      </button>
                    ) : (
                      <span className="text-muted-foreground">
                        {isManual
                          ? "Manual user entry (no source quote)"
                          : "No source quote"}
                      </span>
                    )}

                    {!item.isSuperseded && item.status !== "confirmed" ? (
                      <div className="no-print flex flex-wrap gap-1.5">
                        {item.auditorVerdict === "downgrade" ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="tactile-press h-6 rounded-full border-brand/45 bg-brand/10 px-2.5 text-[10px] font-medium text-brand shadow-none hover:bg-brand/18"
                            onClick={() =>
                              dispatch({
                                type: "OVERRIDE_AUDITOR_KEEP",
                                fieldId: meta.id,
                                itemId: item.id,
                              })
                            }
                          >
                            Override Auditor
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="tactile-press h-6 rounded-full border-border bg-background px-2.5 text-[10px] font-medium shadow-none hover:bg-secondary"
                          onClick={() =>
                            dispatch({
                              type: "ACCEPT_AS_DELIVERABLE",
                              fieldId: meta.id,
                              itemId: item.id,
                            })
                          }
                        >
                          Confirm
                        </Button>
                        {item.polarity === "exclude" ||
                        item.flags.some((f) =>
                          f.startsWith("check_negation:")
                        ) ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="tactile-press h-6 rounded-full border-border bg-background px-2.5 text-[10px] font-medium shadow-none hover:bg-secondary"
                            onClick={() =>
                              dispatch({
                                type: "CONFIRM_OUT_OF_SCOPE",
                                fieldId: meta.id,
                                itemId: item.id,
                              })
                            }
                          >
                            Confirm Out of Scope
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
        </div>
      ) : null}
    </div>
  );
}

export function BriefAuditToolbar({
  analysis,
  checklistChecked = {},
  questionScope = "full_intake",
  emailOptions,
  dispatch,
}: {
  analysis: BriefAnalysis;
  checklistChecked?: Record<string, boolean>;
  questionScope?: QuestionScope;
  emailOptions?: EmailDraftOptions;
  dispatch: React.Dispatch<WorkspaceAction>;
}) {
  const { copiedKey, copy } = useCopyFeedback();
  const cleanFallbackCount =
    analysis.mode === "fallback" ? countCleanFallbackHits(analysis) : 0;

  return (
    <div className="no-print flex flex-wrap items-center gap-2">
      {cleanFallbackCount > 0 ? (
        <Button
          type="button"
          size="sm"
          className="tactile-press h-7 gap-1.5 rounded-full bg-brand px-3.5 text-xs font-medium text-brand-foreground hover:brightness-110"
          onClick={() => {
            dispatch({ type: "CONFIRM_ALL_CLEAN_FALLBACK" });
            toast.success(`Confirmed ${cleanFallbackCount} clean hits`);
          }}
        >
          <CheckCheck className="size-3.5" />
          Confirm All Clean Hits ({cleanFallbackCount})
        </Button>
      ) : null}
      <CopyPair
        idPrefix="brief"
        copiedKey={copiedKey}
        onCopy={(key, fmt) =>
          void copy(
            key,
            formatFullBrief(analysis, fmt),
            "Copy Full Project Brief"
          )
        }
        onExportJson={() => {
          triggerJsonDownload(
            "briefready-audit.json",
            formatAnalysisJson(
              analysis,
              checklistChecked,
              questionScope,
              emailOptions
            )
          );
          toast.success("Downloaded briefready-audit.json");
        }}
      />
    </div>
  );
}

export function BriefAuditTab({
  analysis,
  statusFilter = "all",
  onResetFilter,
  dismissedGapChipIds = [],
  dispatch,
  onJumpToItem,
  onHoverItem,
  showToolbar = true,
}: {
  analysis: BriefAnalysis;
  statusFilter?: BriefStatusFilter;
  onResetFilter?: () => void;
  dismissedGapChipIds?: readonly string[];
  dispatch: React.Dispatch<WorkspaceAction>;
  onJumpToItem: (itemId: string) => void;
  onHoverItem?: (itemId: string | null) => void;
  showToolbar?: boolean;
}) {
  const [pulsedFieldId, setPulsedFieldId] = React.useState<FieldId | null>(null);

  React.useEffect(() => {
    if (!pulsedFieldId) return;
    const t = window.setTimeout(() => setPulsedFieldId(null), 1000);
    return () => window.clearTimeout(t);
  }, [pulsedFieldId]);

  const scopeFields = BRIEF_SCHEMA.filter(
    (m) =>
      m.group === "scope_deliverables" &&
      matchesStatusFilter(analysis.fields[m.id].status, statusFilter)
  );
  const commercialFields = BRIEF_SCHEMA.filter(
    (m) =>
      m.group === "commercial_delivery" &&
      matchesStatusFilter(analysis.fields[m.id].status, statusFilter)
  );
  const outOfScopeItems = getOutOfScopeItems(analysis);
  const gapChips = React.useMemo(
    () =>
      detectGapChips(
        analysis.originalText,
        analysis.fields,
        dismissedGapChipIds
      ),
    [analysis.originalText, analysis.fields, dismissedGapChipIds]
  );

  // Bug 1 fix: include mixed-status fields in CONFIRMED AND pick first flagged item for UNCLEAR
  const confirmedSummaryRows = React.useMemo(() => {
    const rows: Array<{
      meta: FieldMetadata;
      itemId: string;
      displayValue: string;
    }> = [];
    for (const meta of BRIEF_SCHEMA) {
      const audit = analysis.fields[meta.id];
      if (!audit || audit.status === "na") continue;
      const confirmedItems = audit.items.filter(
        (i) =>
          i.status === "confirmed" &&
          !i.isOutOfScope &&
          i.polarity !== "exclude"
      );
      if (confirmedItems.length === 0) continue;
      const displayValue =
        confirmedItems.length === 1
          ? confirmedItems[0].value
          : `${confirmedItems[0].value} (+${confirmedItems.length - 1})`;
      rows.push({
        meta,
        itemId: confirmedItems[0].id,
        displayValue,
      });
    }
    return rows;
  }, [analysis.fields]);

  const unclearSummaryRows = React.useMemo(() => {
    const rows: Array<{
      meta: FieldMetadata;
      itemId: string;
      displayValue: string;
    }> = [];
    for (const meta of BRIEF_SCHEMA) {
      const audit = analysis.fields[meta.id];
      if (!audit || audit.status === "na") continue;
      const flaggedItems = audit.items
        .filter(
          (i) =>
            i.status === "contradiction" ||
            i.status === "unclear" ||
            i.status === "detected_needs_review"
        )
        .sort(
          (a, b) =>
            (FLAGGED_SEVERITY[b.status] ?? 0) -
            (FLAGGED_SEVERITY[a.status] ?? 0)
        );
      if (flaggedItems.length === 0) continue;
      rows.push({
        meta,
        itemId: flaggedItems[0].id,
        displayValue: flaggedItems[0].value,
      });
    }
    return rows;
  }, [analysis.fields]);

  const handleSummaryJump = (fieldId: FieldId, itemId: string) => {
    onJumpToItem(itemId);
    if (
      statusFilter !== "all" &&
      !matchesStatusFilter(analysis.fields[fieldId].status, statusFilter)
    ) {
      onResetFilter?.();
    }
    setPulsedFieldId(fieldId);
    window.requestAnimationFrame(() => {
      const card = document.getElementById(`brief-field-${fieldId}`);
      if (card) {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  };

  return (
    <div className="flex flex-col gap-7">
      {/* Top 2-Column Editorial Summary Ledger */}
      <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
        <div>
          <div className="flex items-center justify-between border-b border-border pb-2 font-mono text-[11px] font-semibold tracking-wider text-[#2B7A58] uppercase dark:text-[#59C39F]">
            <span>Confirmed</span>
            <span className="tabular-nums">
              {String(confirmedSummaryRows.length).padStart(2, "0")}
            </span>
          </div>
          {confirmedSummaryRows.length === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">
              No confirmed fields yet
            </p>
          ) : (
            <div className="divide-y divide-border/70 text-[13px]">
              {confirmedSummaryRows.map(({ meta, itemId, displayValue }) => (
                <button
                  key={meta.id}
                  type="button"
                  onClick={() => handleSummaryJump(meta.id, itemId)}
                  onMouseEnter={() => onHoverItem?.(itemId)}
                  onMouseLeave={() => onHoverItem?.(null)}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left transition-colors hover:bg-card/60"
                >
                  <span className="truncate text-foreground">{meta.label}</span>
                  <span className="max-w-48 truncate font-mono text-xs text-[#2B7A58] dark:text-[#59C39F]">
                    {displayValue}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between border-b border-border pb-2 font-mono text-[11px] font-semibold tracking-wider text-[#9E6118] uppercase dark:text-[#E0A055]">
            <span>Unclear</span>
            <span className="tabular-nums">
              {String(unclearSummaryRows.length).padStart(2, "0")}
            </span>
          </div>
          {unclearSummaryRows.length === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">
              Zero flagged ambiguities
            </p>
          ) : (
            <div className="divide-y divide-border/70 text-[13px]">
              {unclearSummaryRows.map(({ meta, itemId, displayValue }) => (
                <button
                  key={meta.id}
                  type="button"
                  onClick={() => handleSummaryJump(meta.id, itemId)}
                  onMouseEnter={() => onHoverItem?.(itemId)}
                  onMouseLeave={() => onHoverItem?.(null)}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left transition-colors hover:bg-card/60"
                >
                  <span className="truncate text-foreground">{meta.label}</span>
                  <span className="max-w-48 truncate font-mono text-xs text-[#9E6118] dark:text-[#E0A055]">
                    &quot;{displayValue}&quot;
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Filter Indicator Pill when active */}
      {statusFilter !== "all" ? (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/50 px-3.5 py-2 text-xs">
          <span>
            Showing{" "}
            <span className="font-semibold capitalize text-foreground">
              {statusFilter}
            </span>{" "}
            fields only ({scopeFields.length + commercialFields.length} of 12).
          </span>
          {onResetFilter ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onResetFilter}
              className="tactile-press h-6 rounded-full border-border bg-card px-2.5 text-[11px] shadow-none"
            >
              Show All (12)
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Proactive Usually Needed Gap Chips Strip */}
      {statusFilter === "all" && gapChips.length > 0 ? (
        <section
          aria-label="Usually Needed Scope Checks"
          className="no-print rounded-2xl border border-border bg-card/75 p-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/70 pb-2">
            <span className="font-mono text-[11px] font-semibold tracking-wider text-foreground uppercase">
              Usually Needed ({gapChips.length})
            </span>
            <span className="text-[11px] text-muted-foreground">
              Common essentials not mentioned in request (opt-in, outside
              27-pt Readiness)
            </span>
          </div>
          <div className="mt-3 flex flex-col gap-2">
            {gapChips.map((chip) => (
              <div
                key={chip.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-background/60 px-3 py-2 text-xs"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium text-foreground">
                    {chip.label}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {chip.question}
                  </span>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      dispatch({
                        type: "ADD_GAP_QUESTION",
                        chipId: chip.id,
                        fieldId: chip.fieldId,
                        text: chip.question,
                      });
                      toast.success(`Added "${chip.label}" to Client Email`);
                    }}
                    className="tactile-press h-7 rounded-full border-border bg-card px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary"
                  >
                    Add to Client Questions
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      dispatch({ type: "DISMISS_GAP_CHIP", chipId: chip.id })
                    }
                    className="tactile-press h-7 rounded-full px-2.5 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    Mark N/A
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {showToolbar ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-y border-border/80 py-3">
          <p className="text-xs text-muted-foreground">
            Only confirmed items enter the final brief. Missing fields stay
            marked To be confirmed.
          </p>
          <BriefAuditToolbar
            analysis={analysis}
            dispatch={dispatch}
          />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Only confirmed items enter the final brief. Missing fields stay marked
          To be confirmed.
        </p>
      )}

      {/* Group A: Scope & Deliverables */}
      {scopeFields.length > 0 ? (
        <section className="flex flex-col">
          <h3 className="border-b border-border pb-2 font-mono text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
            Group A: Scope &amp; Deliverables
          </h3>
          <div>
            {scopeFields.map((meta) => (
              <FieldAuditRow
                key={meta.id}
                meta={meta}
                audit={analysis.fields[meta.id]}
                isPulsed={pulsedFieldId === meta.id}
                dispatch={dispatch}
                onJumpToItem={onJumpToItem}
                onHoverItem={onHoverItem}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* Explicitly Out of Scope */}
      <section className="rounded-2xl border border-[#21766B]/25 bg-[#21766B]/5 p-4 dark:border-[#52BFA9]/25 dark:bg-[#52BFA9]/8">
        <div className="flex items-center gap-2 font-mono text-[11px] font-semibold tracking-wider text-[#21766B] uppercase dark:text-[#52BFA9]">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-[#21766B] dark:bg-[#52BFA9]"
          />
          <span>Explicitly Out of Scope ({outOfScopeItems.length})</span>
        </div>
        {outOfScopeItems.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            No exclusions confirmed yet. Negated items confirmed as Out of Scope
            appear here and never enter the Deliverables Checklist.
          </p>
        ) : (
          <ul className="mt-2.5 flex flex-col gap-1.5">
            {outOfScopeItems.map((item) => (
              <li
                key={item.id}
                onMouseEnter={() => onHoverItem?.(item.id)}
                onMouseLeave={() => onHoverItem?.(null)}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs"
              >
                <span>
                  <span className="font-medium text-foreground">
                    {FIELD_META_BY_ID[item.fieldId].label}:{" "}
                  </span>
                  <span className="text-foreground/90">{item.value}</span>
                </span>
                {item.evidenceSpan ? (
                  <button
                    type="button"
                    onClick={() => onJumpToItem(item.id)}
                    className="text-[11px] text-muted-foreground underline decoration-dotted hover:text-foreground"
                  >
                    &quot;{item.evidenceSpan}&quot;
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Group B: Commercial & Delivery Terms */}
      {commercialFields.length > 0 ? (
        <section className="flex flex-col">
          <h3 className="border-b border-border pb-2 font-mono text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
            Group B: Commercial &amp; Delivery Terms
          </h3>
          <div>
            {commercialFields.map((meta) => (
              <FieldAuditRow
                key={meta.id}
                meta={meta}
                audit={analysis.fields[meta.id]}
                isPulsed={pulsedFieldId === meta.id}
                dispatch={dispatch}
                onJumpToItem={onJumpToItem}
                onHoverItem={onHoverItem}
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function DeliverablesToolbar({
  analysis,
  checklistChecked,
}: {
  analysis: BriefAnalysis;
  checklistChecked: Record<string, boolean>;
}) {
  const { copiedKey, copy } = useCopyFeedback();

  return (
    <CopyPair
      idPrefix="checklist"
      copiedKey={copiedKey}
      onCopy={(key, fmt) =>
        void copy(
          key,
          formatDeliverablesChecklist(analysis, fmt, checklistChecked),
          "Copy Deliverables Checklist"
        )
      }
      onExportJson={() => {
        triggerJsonDownload(
          "briefready-deliverables.json",
          formatAnalysisJson(analysis, checklistChecked)
        );
        toast.success("Downloaded briefready-deliverables.json");
      }}
    />
  );
}

export function DeliverablesChecklistTab({
  analysis,
  checklistChecked,
  dispatch,
  onJumpToItem,
  onHoverItem,
  showToolbar = true,
}: {
  analysis: BriefAnalysis;
  checklistChecked: Record<string, boolean>;
  dispatch: React.Dispatch<WorkspaceAction>;
  onJumpToItem: (itemId: string) => void;
  onHoverItem?: (itemId: string | null) => void;
  showToolbar?: boolean;
}) {
  const deliverables = getDeliverableItems(analysis);
  const doneCount = deliverables.filter((d) => checklistChecked[d.id]).length;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Built strictly from confirmed non-excluded items in Pages, Features,
          Design References, and Technical Constraints.
        </p>
        {showToolbar ? (
          <DeliverablesToolbar
            analysis={analysis}
            checklistChecked={checklistChecked}
          />
        ) : null}
      </div>

      {deliverables.length > 0 ? (
        <div className="flex items-center gap-3">
          <span className="font-mono text-[11px] font-semibold text-foreground tabular-nums">
            {doneCount}/{deliverables.length} completed
          </span>
          <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-border">
            <div
              className="h-full bg-[#2B7A58] transition-all duration-300 dark:bg-[#59C39F]"
              style={{
                width: `${Math.round((doneCount / deliverables.length) * 100)}%`,
              }}
            />
          </div>
        </div>
      ) : null}

      {deliverables.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card/70 p-8 text-center">
          <p className="font-serif text-base font-medium text-foreground">
            No confirmed deliverables yet
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground">
            BriefReady never invents unconfirmed deliverables. Review and confirm
            items in the redliner or Brief tab to populate this checklist.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {BUILDABLE_DELIVERABLE_FIELDS.map((fieldId: FieldId) => {
            const items = deliverables.filter((i) => i.fieldId === fieldId);
            if (items.length === 0) return null;
            const label = FIELD_META_BY_ID[fieldId].label;

            return (
              <div key={fieldId} className="flex flex-col gap-1.5">
                <h3 className="border-b border-border pb-1.5 font-mono text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  {label}
                </h3>
                <div className="divide-y divide-border/70">
                  {items.map((item) => {
                    const checked = Boolean(checklistChecked[item.id]);
                    return (
                      <div
                        key={item.id}
                        onMouseEnter={() => onHoverItem?.(item.id)}
                        onMouseLeave={() => onHoverItem?.(null)}
                        className="flex flex-wrap items-center gap-2.5 py-2.5"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            dispatch({
                              type: "TOGGLE_CHECKLIST_ITEM",
                              itemId: item.id,
                            })
                          }
                          aria-label={`Mark ${item.value} done`}
                          className="size-4 accent-brand"
                        />
                        <input
                          type="text"
                          value={item.value}
                          onChange={(e) =>
                            dispatch({
                              type: "EDIT_ITEM_VALUE",
                              fieldId: item.fieldId,
                              itemId: item.id,
                              value: e.target.value,
                            })
                          }
                          className={`min-w-0 w-full flex-1 rounded-lg px-2 py-1 text-xs transition-colors focus:bg-card focus:outline-none focus:ring-1 focus:ring-ring ${
                            checked
                              ? "line-through text-muted-foreground"
                              : "text-foreground"
                          }`}
                        />
                        {item.sourceMessageId ? (
                          <span className="rounded-full border border-border bg-secondary/75 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                            {item.sourceMessageId}
                          </span>
                        ) : null}
                        {item.userEdited ? (
                          <span className="rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 font-mono text-[10px] text-brand">
                            Edited
                          </span>
                        ) : null}
                        {item.evidenceSpan ? (
                          <button
                            type="button"
                            onClick={() => onJumpToItem(item.id)}
                            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground underline decoration-dotted hover:text-foreground"
                          >
                            <Link2 className="size-3" />
                            <span>&quot;{item.evidenceSpan}&quot;</span>
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
