import type { ItemStatus, VerifiedItem } from "@/lib/types/brief";
import type { FieldPriority } from "@/lib/rules/schema";

export interface StatusDisplay {
  label: string;
  badgeClass: string;
  underlineClass: string;
}

export const STATUS_DISPLAY: Record<ItemStatus, StatusDisplay> = {
  confirmed: {
    label: "Confirmed",
    badgeClass:
      "border-emerald-700/35 bg-emerald-500/12 text-emerald-900 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-200",
    underlineClass:
      "underline decoration-2 decoration-emerald-700 underline-offset-4 bg-emerald-500/12 hover:bg-emerald-500/22 dark:decoration-emerald-400 dark:bg-emerald-500/18 dark:hover:bg-emerald-500/30 dark:text-emerald-100",
  },
  unclear: {
    label: "Unclear",
    badgeClass:
      "border-amber-700/35 bg-amber-500/14 text-amber-950 dark:border-amber-400/40 dark:bg-amber-500/18 dark:text-amber-200",
    underlineClass:
      "underline decoration-2 decoration-amber-600 underline-offset-4 bg-amber-500/14 hover:bg-amber-500/24 dark:decoration-amber-400 dark:bg-amber-500/20 dark:hover:bg-amber-500/32 dark:text-amber-100",
  },
  detected_needs_review: {
    label: "Detected, needs review",
    badgeClass:
      "border-amber-700/35 bg-amber-500/14 text-amber-950 dark:border-amber-400/40 dark:bg-amber-500/18 dark:text-amber-200",
    underlineClass:
      "underline decoration-2 decoration-amber-600 underline-offset-4 bg-amber-500/14 hover:bg-amber-500/24 dark:decoration-amber-400 dark:bg-amber-500/20 dark:hover:bg-amber-500/32 dark:text-amber-100",
  },
  contradiction: {
    label: "Contradiction",
    badgeClass:
      "border-red-700/40 bg-red-500/14 text-red-900 dark:border-red-400/45 dark:bg-red-500/20 dark:text-red-200",
    underlineClass:
      "underline decoration-wavy decoration-2 decoration-red-600 underline-offset-4 bg-red-500/14 hover:bg-red-500/24 dark:decoration-red-400 dark:bg-red-500/22 dark:hover:bg-red-500/34 dark:text-red-100",
  },
  missing: {
    label: "To be confirmed",
    badgeClass:
      "border-red-700/35 bg-red-500/10 text-red-900 dark:border-red-400/40 dark:bg-red-500/15 dark:text-red-200",
    underlineClass: "",
  },
  na: {
    label: "N/A",
    badgeClass:
      "border-border bg-muted text-muted-foreground dark:text-zinc-300",
    underlineClass: "",
  },
};

export const OUT_OF_SCOPE_DISPLAY: StatusDisplay = {
  label: "Out of Scope",
  badgeClass:
    "border-teal-700/40 bg-teal-500/12 text-teal-950 dark:border-teal-400/40 dark:bg-teal-500/18 dark:text-teal-200",
  underlineClass:
    "underline decoration-dashed decoration-2 decoration-teal-700 underline-offset-4 bg-teal-500/12 hover:bg-teal-500/22 dark:decoration-teal-400 dark:bg-teal-500/18 dark:hover:bg-teal-500/30 dark:text-teal-100",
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
