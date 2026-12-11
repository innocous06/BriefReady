import type { ItemStatus, VerifiedItem } from "@/lib/types/brief";
import type { FieldPriority } from "@/lib/rules/schema";

export interface StatusDisplay {
  label: string;
  dotClass: string;
  badgeClass: string;
  underlineClass: string;
}

export const STATUS_DISPLAY: Record<ItemStatus, StatusDisplay> = {
  confirmed: {
    label: "Confirmed",
    dotClass: "bg-emerald-600 dark:bg-emerald-400",
    badgeClass: "border-border bg-background text-foreground",
    underlineClass:
      "underline decoration-2 decoration-emerald-700 underline-offset-4 bg-emerald-500/10 hover:bg-emerald-500/20 dark:decoration-emerald-400 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/28 dark:text-emerald-100",
  },
  unclear: {
    label: "Unclear",
    dotClass: "bg-amber-600 dark:bg-amber-400",
    badgeClass: "border-border bg-background text-foreground",
    underlineClass:
      "underline decoration-2 decoration-amber-600 underline-offset-4 bg-amber-500/12 hover:bg-amber-500/22 dark:decoration-amber-400 dark:bg-amber-500/18 dark:hover:bg-amber-500/30 dark:text-amber-100",
  },
  detected_needs_review: {
    label: "Needs review",
    dotClass: "bg-amber-600 dark:bg-amber-400",
    badgeClass: "border-border bg-background text-foreground",
    underlineClass:
      "underline decoration-2 decoration-amber-600 underline-offset-4 bg-amber-500/12 hover:bg-amber-500/22 dark:decoration-amber-400 dark:bg-amber-500/18 dark:hover:bg-amber-500/30 dark:text-amber-100",
  },
  contradiction: {
    label: "Contradiction",
    dotClass: "bg-red-600 dark:bg-red-400",
    badgeClass: "border-red-700/45 bg-background text-red-900 dark:border-red-400/45 dark:text-red-200",
    underlineClass:
      "underline decoration-wavy decoration-2 decoration-red-600 underline-offset-4 bg-red-500/12 hover:bg-red-500/22 dark:decoration-red-400 dark:bg-red-500/20 dark:hover:bg-red-500/32 dark:text-red-100",
  },
  missing: {
    label: "To be confirmed",
    dotClass: "bg-zinc-400 dark:bg-zinc-500",
    badgeClass: "border-border bg-background text-muted-foreground",
    underlineClass: "",
  },
  na: {
    label: "N/A",
    dotClass: "bg-zinc-400 dark:bg-zinc-600",
    badgeClass: "border-border bg-muted/50 text-muted-foreground",
    underlineClass: "",
  },
};

export const OUT_OF_SCOPE_DISPLAY: StatusDisplay = {
  label: "Out of Scope",
  dotClass: "bg-teal-700 dark:bg-teal-400",
  badgeClass: "border-border bg-background text-foreground",
  underlineClass:
    "underline decoration-dashed decoration-2 decoration-teal-700 underline-offset-4 bg-teal-500/10 hover:bg-teal-500/20 dark:decoration-teal-400 dark:bg-teal-500/15 dark:hover:bg-teal-500/28 dark:text-teal-100",
};

export const PRIORITY_LABELS: Record<FieldPriority, string> = {
  high: "High",
  medium: "Med",
  low: "Low",
};

export function getSegmentDisplay(
  items: readonly VerifiedItem[],
  dominantStatus?: ItemStatus
): StatusDisplay | null {
  if (!dominantStatus) return null;
  if (
    dominantStatus === "confirmed" &&
    items.length > 0 &&
    items.every(
      (i) =>
        i.status === "confirmed" &&
        (i.isOutOfScope || i.polarity === "exclude")
    )
  ) {
    return OUT_OF_SCOPE_DISPLAY;
  }
  return STATUS_DISPLAY[dominantStatus];
}
