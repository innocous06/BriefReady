"use client";

import * as React from "react";
import { Eye, EyeOff, MessageSquarePlus, ShieldAlert } from "lucide-react";
import type { BriefAnalysis, VerifiedItem } from "@/lib/types/brief";
import { FIELD_META_BY_ID } from "@/lib/rules/schema";
import { buildHighlightSegments } from "@/lib/engine/highlightSegments";
import type { WorkspaceAction } from "@/lib/engine/reducer";
import {
  getSegmentDisplay,
  OUT_OF_SCOPE_DISPLAY,
  STATUS_DISPLAY,
} from "@/components/statusStyles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

interface RedlinerDocumentProps {
  analysis: BriefAnalysis;
  activeItemId: string | null;
  dispatch: React.Dispatch<WorkspaceAction>;
}

function ItemPopoverSection({
  item,
  dispatch,
  onClose,
}: {
  item: VerifiedItem;
  dispatch: React.Dispatch<WorkspaceAction>;
  onClose: () => void;
}) {
  const meta = FIELD_META_BY_ID[item.fieldId];
  const isConfirmedOut =
    item.status === "confirmed" &&
    (item.isOutOfScope || item.polarity === "exclude");
  const display = isConfirmedOut
    ? OUT_OF_SCOPE_DISPLAY
    : STATUS_DISPLAY[item.status];
  const hasNegationOrExclude =
    item.polarity === "exclude" ||
    item.flags.some((f) => f.startsWith("check_negation:"));

  return (
    <div className="flex flex-col gap-2.5 border-b border-border pb-3 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">
          {meta.label}
        </span>
        <Badge
          variant="outline"
          className={`text-[11px] font-medium ${display.badgeClass}`}
        >
          {display.label}
        </Badge>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-[11px] font-medium text-muted-foreground">
          Extracted Value (editable)
        </label>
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
          className="w-full rounded border border-input bg-background px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="font-mono text-muted-foreground">
          polarity: {item.polarity}
        </span>
        {item.flags.map((flag) => (
          <Badge
            key={flag}
            variant="outline"
            className="gap-1 border-amber-700/30 bg-amber-500/10 font-mono text-[10px] text-amber-900 dark:border-amber-400/30 dark:text-amber-300"
          >
            <ShieldAlert className="size-2.5" />
            {flag}
          </Badge>
        ))}
      </div>

      {item.contextClause ? (
        <div className="rounded border border-border bg-muted/50 px-2 py-1.5 text-[11px] text-muted-foreground">
          <span className="font-medium text-foreground">Code-sliced clause: </span>
          &quot;{item.contextClause}&quot;
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5 pt-1">
        <Button
          type="button"
          size="sm"
          variant={hasNegationOrExclude ? "outline" : "default"}
          className="h-7 text-[11px]"
          onClick={() => {
            dispatch({
              type: "ACCEPT_AS_DELIVERABLE",
              fieldId: item.fieldId,
              itemId: item.id,
            });
            onClose();
          }}
        >
          {meta.inDeliverablesChecklist
            ? "Confirm as Deliverable"
            : "Accept as Confirmed"}
        </Button>

        <Button
          type="button"
          size="sm"
          variant={hasNegationOrExclude ? "default" : "outline"}
          className="h-7 text-[11px]"
          onClick={() => {
            dispatch({
              type: "CONFIRM_OUT_OF_SCOPE",
              fieldId: item.fieldId,
              itemId: item.id,
            });
            onClose();
          }}
        >
          Confirm as Out of Scope
        </Button>

        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-[11px]"
          onClick={() => {
            dispatch({
              type: "DOWNGRADE_TO_UNCLEAR",
              fieldId: item.fieldId,
              itemId: item.id,
            });
            onClose();
          }}
        >
          Downgrade to Unclear
        </Button>

        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-[11px]"
          onClick={() => {
            dispatch({
              type: "MARK_FIELD_NA",
              fieldId: item.fieldId,
            });
            onClose();
          }}
        >
          Mark Field N/A
        </Button>

        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 text-[11px] text-muted-foreground hover:text-destructive"
          onClick={() => {
            dispatch({
              type: "DISMISS_ITEM",
              fieldId: item.fieldId,
              itemId: item.id,
            });
            onClose();
          }}
        >
          Dismiss Hit
        </Button>

        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 gap-1 text-[11px]"
          onClick={() => {
            dispatch({
              type: "FOCUS_QUESTION_FOR_ITEM",
              fieldId: item.fieldId,
              itemId: item.id,
            });
            onClose();
          }}
        >
          <MessageSquarePlus className="size-3" />
          Turn into Client Question
        </Button>
      </div>
    </div>
  );
}

export function RedlinerDocument({
  analysis,
  activeItemId,
  dispatch,
}: RedlinerDocumentProps) {
  const [showMasked, setShowMasked] = React.useState(false);
  const [openSegmentKey, setOpenSegmentKey] = React.useState<string | null>(
    null
  );
  const itemRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});

  const segments = React.useMemo(
    () => buildHighlightSegments(analysis.originalText, analysis.fields),
    [analysis.originalText, analysis.fields]
  );

  React.useEffect(() => {
    if (!activeItemId) return;
    const el = itemRefs.current[activeItemId];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [activeItemId]);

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

  return (
    <Card className="border border-border bg-card shadow-none">
      <CardHeader className="flex flex-col gap-3 border-b border-border pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-semibold text-foreground">
              Original Client Request (Scope Redliner)
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Click any underlined phrase to inspect source grounding, safety
              flags, or sign off.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowMasked((prev) => !prev)}
            className="h-7 gap-1.5 text-xs"
          >
            {showMasked ? (
              <>
                <EyeOff className="size-3.5" />
                Hide Masked Payload
              </>
            ) : (
              <>
                <Eye className="size-3.5" />
                Inspect Masked Payload
              </>
            )}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded border border-emerald-700/35 bg-emerald-500/12 px-2 py-0.5 text-emerald-900 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-200">
            <span className="underline decoration-2 decoration-emerald-700 dark:decoration-emerald-400">
              Confirmed
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded border border-teal-700/40 bg-teal-500/12 px-2 py-0.5 text-teal-950 dark:border-teal-400/40 dark:bg-teal-500/18 dark:text-teal-200">
            <span className="underline decoration-dashed decoration-2 decoration-teal-700 dark:decoration-teal-400">
              Out of Scope
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded border border-amber-700/35 bg-amber-500/14 px-2 py-0.5 text-amber-950 dark:border-amber-400/40 dark:bg-amber-500/18 dark:text-amber-200">
            <span className="underline decoration-2 decoration-amber-600 dark:decoration-amber-400">
              Unclear / Needs Review
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded border border-red-700/40 bg-red-500/14 px-2 py-0.5 text-red-900 dark:border-red-400/45 dark:bg-red-500/20 dark:text-red-200">
            <span className="underline decoration-wavy decoration-2 decoration-red-600 dark:decoration-red-400">
              Contradiction
            </span>
          </span>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-4 p-4">
        {showMasked ? (
          <div className="rounded-md border border-border bg-muted/60 p-3">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-foreground">
                Exact Masked Payload Sent to Server (
                {analysis.replacements.length} PII replacement
                {analysis.replacements.length === 1 ? "" : "s"})
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {analysis.maskedText.length} chars
              </span>
            </div>
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground">
              {analysis.maskedText}
            </pre>
          </div>
        ) : null}

        <div className="rounded-md border border-border bg-background p-4 font-sans text-sm leading-7 text-foreground whitespace-pre-wrap break-words lg:max-h-[calc(100vh-14rem)] lg:overflow-y-auto">
          {segments.map((seg, idx) => {
            if (seg.items.length === 0) {
              return <span key={`${seg.start}-${seg.end}`}>{seg.text}</span>;
            }

            const display = getSegmentDisplay(seg.items, seg.dominantStatus);
            const segKey = `${seg.start}-${seg.end}`;
            const isHighlighted =
              activeItemId !== null &&
              seg.items.some((item) => item.id === activeItemId);

            return (
              <Popover
                key={segKey}
                open={openSegmentKey === segKey}
                onOpenChange={(open) => setOpenSegmentKey(open ? segKey : null)}
              >
                <PopoverTrigger
                  ref={(node) => {
                    for (const item of seg.items) {
                      if (firstSegmentForItem.get(item.id) === idx) {
                        itemRefs.current[item.id] = node;
                      }
                    }
                  }}
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: "SET_ACTIVE_ITEM",
                      itemId: seg.items[0].id,
                    })
                  }
                  className={`inline cursor-pointer rounded-xs px-0.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                    display?.underlineClass ?? ""
                  } ${
                    isHighlighted
                      ? "ring-2 ring-foreground bg-accent/50 dark:ring-white animate-pulse"
                      : ""
                  }`}
                >
                  {seg.text}
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="w-80 sm:w-96 max-h-[70vh] overflow-y-auto border border-border bg-popover p-3 text-popover-foreground"
                >
                  <div className="flex flex-col gap-3">
                    {seg.items.map((item) => (
                      <ItemPopoverSection
                        key={item.id}
                        item={item}
                        dispatch={dispatch}
                        onClose={() => setOpenSegmentKey(null)}
                      />
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            );
          })}
        </div>

        <p className="text-[11px] text-muted-foreground">
          Unmentioned fields have no phrase to highlight and are flagged as{" "}
          <span className="font-medium text-foreground">To be confirmed</span>{" "}
          in the Brief & Audit tab.
        </p>
      </CardContent>
    </Card>
  );
}
