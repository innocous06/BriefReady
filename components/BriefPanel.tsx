"use client";

import * as React from "react";
import { Check, Copy, Link2, Plus, ShieldOff } from "lucide-react";
import type { BriefAnalysis, FieldAudit, FieldId } from "@/lib/types/brief";
import {
  BRIEF_SCHEMA,
  FIELD_META_BY_ID,
  type FieldMetadata,
} from "@/lib/rules/schema";
import {
  BUILDABLE_DELIVERABLE_FIELDS,
  formatDeliverablesChecklist,
  formatFullBrief,
  getDeliverableItems,
  getOutOfScopeItems,
  type ExportFormat,
} from "@/lib/engine/exportFormat";
import type { WorkspaceAction } from "@/lib/engine/reducer";
import {
  OUT_OF_SCOPE_DISPLAY,
  PRIORITY_LABELS,
  STATUS_DISPLAY,
} from "@/components/statusStyles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

function useCopyFeedback() {
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  const copy = React.useCallback(async (key: string, text: string) => {
    if (!navigator.clipboard?.writeText) {
      setCopiedKey(`${key}_error`);
      setTimeout(() => {
        setCopiedKey((current) => (current === `${key}_error` ? null : current));
      }, 2000);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      setCopiedKey(`${key}_error`);
      setTimeout(() => {
        setCopiedKey((current) => (current === `${key}_error` ? null : current));
      }, 2000);
    }
  }, []);

  return { copiedKey, copy };
}

function CopyPair({
  idPrefix,
  onCopy,
  copiedKey,
}: {
  idPrefix: string;
  onCopy: (key: string, format: ExportFormat) => void;
  copiedKey: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 gap-1.5 text-xs"
        onClick={() => onCopy(`${idPrefix}_plain`, "plain")}
      >
        {copiedKey === `${idPrefix}_plain` ? (
          <>
            <Check className="size-3.5" />
            Copied!
          </>
        ) : copiedKey === `${idPrefix}_plain_error` ? (
          <>
            <Copy className="size-3.5" />
            Clipboard blocked
          </>
        ) : (
          <>
            <Copy className="size-3.5" />
            Copy Plain Text
          </>
        )}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 gap-1.5 text-xs"
        onClick={() => onCopy(`${idPrefix}_md`, "markdown")}
      >
        {copiedKey === `${idPrefix}_md` ? (
          <>
            <Check className="size-3.5" />
            Copied!
          </>
        ) : copiedKey === `${idPrefix}_md_error` ? (
          <>
            <Copy className="size-3.5" />
            Clipboard blocked
          </>
        ) : (
          <>
            <Copy className="size-3.5" />
            Copy Markdown
          </>
        )}
      </Button>
    </div>
  );
}

function FieldAuditRow({
  meta,
  audit,
  dispatch,
  onJumpToItem,
}: {
  meta: FieldMetadata;
  audit: FieldAudit;
  dispatch: React.Dispatch<WorkspaceAction>;
  onJumpToItem: (itemId: string) => void;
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
    setManualDraft("");
    setShowManualInput(false);
  };

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-foreground">
            {meta.label}
          </span>
          <Badge variant="outline" className="font-mono text-[10px]">
            {PRIORITY_LABELS[meta.priority]} ({meta.weight}pt)
          </Badge>
          <Badge
            variant="outline"
            className={`text-[11px] font-medium ${statusDisplay.badgeClass}`}
          >
            {statusDisplay.label}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5">
          {audit.status === "missing" ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-2 text-[11px]"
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
            className="h-6 px-2 text-[11px]"
            onClick={() =>
              dispatch({ type: "MARK_FIELD_NA", fieldId: meta.id })
            }
          >
            {audit.status === "na" ? "Restore" : "Mark N/A"}
          </Button>
        </div>
      </div>

      {audit.status === "missing" && showManualInput ? (
        <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={manualDraft}
            onChange={(e) => setManualDraft(e.target.value)}
            placeholder={`Enter ${meta.label.toLowerCase()}...`}
            className="flex-1 rounded border border-input bg-card px-2.5 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <Button type="submit" size="sm" className="h-7 text-xs">
            Save
          </Button>
        </form>
      ) : null}

      {audit.items.length > 0 && audit.status !== "na" ? (
        <div className="flex flex-col gap-2">
          {audit.items.map((item) => {
            const isConfirmedOut =
              item.status === "confirmed" &&
              (item.isOutOfScope || item.polarity === "exclude");
            const itemDisplay = isConfirmedOut
              ? OUT_OF_SCOPE_DISPLAY
              : STATUS_DISPLAY[item.status];
            const isManual = item.flags.includes("manual_user_entry");

            return (
              <div
                key={item.id}
                className="flex flex-col gap-1.5 rounded border border-border bg-card p-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={item.value}
                    aria-label={`${meta.label} value`}
                    onChange={(e) =>
                      dispatch({
                        type: "EDIT_ITEM_VALUE",
                        fieldId: meta.id,
                        itemId: item.id,
                        value: e.target.value,
                      })
                    }
                    className="min-w-0 w-full sm:flex-1 rounded border border-input bg-background px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                  <Badge
                    variant="outline"
                    className={`text-[10px] ${itemDisplay.badgeClass}`}
                  >
                    {itemDisplay.label}
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  {item.evidenceSpan ? (
                    <button
                      type="button"
                      onClick={() => onJumpToItem(item.id)}
                      className="inline-flex items-center gap-1 text-left text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground"
                    >
                      <Link2 className="size-3 shrink-0" />
                      <span>Source: &quot;{item.evidenceSpan}&quot;</span>
                    </button>
                  ) : (
                    <span className="text-muted-foreground">
                      {isManual ? "Manual user entry (no source quote)" : "No source quote"}
                    </span>
                  )}

                  {item.status !== "confirmed" ? (
                    <div className="flex flex-wrap gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 px-2 text-[10px]"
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
                      item.flags.some((f) => f.startsWith("check_negation:")) ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 text-[10px]"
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

export function BriefAuditTab({
  analysis,
  dispatch,
  onJumpToItem,
}: {
  analysis: BriefAnalysis;
  dispatch: React.Dispatch<WorkspaceAction>;
  onJumpToItem: (itemId: string) => void;
}) {
  const { copiedKey, copy } = useCopyFeedback();
  const scopeFields = BRIEF_SCHEMA.filter(
    (m) => m.group === "scope_deliverables"
  );
  const commercialFields = BRIEF_SCHEMA.filter(
    (m) => m.group === "commercial_delivery"
  );
  const outOfScopeItems = getOutOfScopeItems(analysis);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Only confirmed items enter the final brief. Missing fields stay marked
          To be confirmed.
        </p>
        <CopyPair
          idPrefix="brief"
          copiedKey={copiedKey}
          onCopy={(key, fmt) => copy(key, formatFullBrief(analysis, fmt))}
        />
      </div>

      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Group A: Scope & Deliverables
        </h3>
        <div className="flex flex-col gap-2">
          {scopeFields.map((meta) => (
            <FieldAuditRow
              key={meta.id}
              meta={meta}
              audit={analysis.fields[meta.id]}
              dispatch={dispatch}
              onJumpToItem={onJumpToItem}
            />
          ))}
        </div>
      </section>

      <Card className="border border-teal-700/30 bg-teal-500/5 shadow-none dark:border-teal-400/25">
        <CardContent className="flex flex-col gap-2 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <ShieldOff className="size-3.5 text-teal-700 dark:text-teal-400" />
            <span>Explicitly Out of Scope ({outOfScopeItems.length})</span>
          </div>
          {outOfScopeItems.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No exclusions confirmed yet. Negated items confirmed as Out of
              Scope appear here and never enter the Deliverables Checklist.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {outOfScopeItems.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-background px-2.5 py-1.5 text-xs"
                >
                  <span>
                    <span className="font-medium">
                      {FIELD_META_BY_ID[item.fieldId].label}:{" "}
                    </span>
                    {item.value}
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
        </CardContent>
      </Card>

      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Group B: Commercial & Delivery Terms
        </h3>
        <div className="flex flex-col gap-2">
          {commercialFields.map((meta) => (
            <FieldAuditRow
              key={meta.id}
              meta={meta}
              audit={analysis.fields[meta.id]}
              dispatch={dispatch}
              onJumpToItem={onJumpToItem}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

export function DeliverablesChecklistTab({
  analysis,
  checklistChecked,
  dispatch,
  onJumpToItem,
}: {
  analysis: BriefAnalysis;
  checklistChecked: Record<string, boolean>;
  dispatch: React.Dispatch<WorkspaceAction>;
  onJumpToItem: (itemId: string) => void;
}) {
  const { copiedKey, copy } = useCopyFeedback();
  const deliverables = getDeliverableItems(analysis);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Built strictly from confirmed non-excluded items in Pages, Features,
          Design References, and Technical Constraints.
        </p>
        <CopyPair
          idPrefix="checklist"
          copiedKey={copiedKey}
          onCopy={(key, fmt) =>
            copy(
              key,
              formatDeliverablesChecklist(analysis, fmt, checklistChecked)
            )
          }
        />
      </div>

      {deliverables.length === 0 ? (
        <div className="rounded-md border border-dashed border-border bg-background p-6 text-center">
          <p className="text-sm font-medium text-foreground">
            No confirmed deliverables yet
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            BriefReady never invents unconfirmed deliverables. Review and confirm
            items in the redliner or Brief & Audit tab to populate this
            checklist.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {BUILDABLE_DELIVERABLE_FIELDS.map((fieldId: FieldId) => {
            const items = deliverables.filter((i) => i.fieldId === fieldId);
            if (items.length === 0) return null;
            const label = FIELD_META_BY_ID[fieldId].label;

            return (
              <div
                key={fieldId}
                className="flex flex-col gap-2 rounded-md border border-border bg-background p-3"
              >
                <h3 className="text-xs font-semibold text-foreground">
                  {label}
                </h3>
                <div className="flex flex-col gap-2">
                  {items.map((item) => {
                    const checked = Boolean(checklistChecked[item.id]);
                    return (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center gap-2 rounded border border-border bg-card p-2"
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
                          className="size-4 accent-foreground"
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
                          className={`min-w-0 w-full sm:flex-1 rounded border border-input bg-background px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring ${
                            checked
                              ? "line-through text-muted-foreground"
                              : "text-foreground"
                          }`}
                        />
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
