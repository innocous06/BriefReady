import type { ItemStatus, VerifiedItem } from "@/lib/types/brief";
import type { FieldPriority } from "@/lib/rules/schema";

export interface StatusDisplay {
  label: string;
  dotClass: string;
  badgeClass: string;
  underlineClass: string;
  activeHighlightClass: string;
}

export const STATUS_DISPLAY: Record<ItemStatus, StatusDisplay> = {
  confirmed: {
    label: "Confirmed",
    dotClass: "bg-[#2B7A58] dark:bg-[#59C39F]",
    badgeClass:
      "border-[#2B7A58]/25 bg-[#2B7A58]/8 text-[#2B7A58] dark:border-[#59C39F]/30 dark:bg-[#59C39F]/14 dark:text-[#59C39F]",
    underlineClass:
      "underline decoration-[2px] decoration-[#2B7A58] underline-offset-[5px] hover:bg-[#2B7A58]/10 dark:decoration-[#59C39F] dark:hover:bg-[#59C39F]/16",
    activeHighlightClass:
      "bg-[#E3F2EA] ring-1 ring-[#2B7A58]/35 dark:bg-[#59C39F]/20 dark:ring-[#59C39F]/40",
  },
  unclear: {
    label: "Unclear",
    dotClass: "bg-[#9E6118] dark:bg-[#E0A055]",
    badgeClass:
      "border-[#9E6118]/25 bg-[#F4E9D8] text-[#8F5512] dark:border-[#E0A055]/30 dark:bg-[#E0A055]/16 dark:text-[#E0A055]",
    underlineClass:
      "underline decoration-wavy decoration-[1.5px] decoration-[#9E6118] underline-offset-[5px] hover:bg-[#F4E9D8]/85 dark:decoration-[#E0A055] dark:hover:bg-[#E0A055]/18",
    activeHighlightClass:
      "bg-[#F3E5D0] ring-1 ring-[#9E6118]/30 dark:bg-[#E0A055]/22 dark:ring-[#E0A055]/40",
  },
  detected_needs_review: {
    label: "Needs review",
    dotClass: "bg-[#9E6118] dark:bg-[#E0A055]",
    badgeClass:
      "border-[#9E6118]/25 bg-[#F4E9D8] text-[#8F5512] dark:border-[#E0A055]/30 dark:bg-[#E0A055]/16 dark:text-[#E0A055]",
    underlineClass:
      "underline decoration-wavy decoration-[1.5px] decoration-[#9E6118] underline-offset-[5px] hover:bg-[#F4E9D8]/85 dark:decoration-[#E0A055] dark:hover:bg-[#E0A055]/18",
    activeHighlightClass:
      "bg-[#F3E5D0] ring-1 ring-[#9E6118]/30 dark:bg-[#E0A055]/22 dark:ring-[#E0A055]/40",
  },
  contradiction: {
    label: "Contradiction",
    dotClass: "bg-[#B43C3C] dark:bg-[#DF7C7F]",
    badgeClass:
      "border-[#B43C3C]/30 bg-[#F9E7E7] text-[#A43232] dark:border-[#DF7C7F]/35 dark:bg-[#DF7C7F]/16 dark:text-[#DF7C7F]",
    underlineClass:
      "underline decoration-wavy decoration-[2px] decoration-[#B43C3C] underline-offset-[5px] bg-[#B43C3C]/8 hover:bg-[#B43C3C]/16 dark:decoration-[#DF7C7F] dark:bg-[#DF7C7F]/14 dark:hover:bg-[#DF7C7F]/24",
    activeHighlightClass:
      "bg-[#F9E5E5] ring-1 ring-[#B43C3C]/35 dark:bg-[#DF7C7F]/24 dark:ring-[#DF7C7F]/45",
  },
  missing: {
    label: "To be confirmed",
    dotClass: "bg-[#A84B4B]/75 dark:bg-[#DF7C7F]/75",
    badgeClass: "border-border bg-secondary text-muted-foreground",
    underlineClass: "",
    activeHighlightClass: "",
  },
  na: {
    label: "N/A",
    dotClass: "bg-muted-foreground/55",
    badgeClass: "border-border bg-muted/45 text-muted-foreground",
    underlineClass: "",
    activeHighlightClass: "",
  },
};

export const OUT_OF_SCOPE_DISPLAY: StatusDisplay = {
  label: "Out of Scope",
  dotClass: "bg-[#21766B] dark:bg-[#52BFA9]",
  badgeClass:
    "border-[#21766B]/25 bg-[#21766B]/8 text-[#21766B] dark:border-[#52BFA9]/30 dark:bg-[#52BFA9]/14 dark:text-[#52BFA9]",
  underlineClass:
    "underline decoration-dashed decoration-[2px] decoration-[#21766B] underline-offset-[5px] hover:bg-[#21766B]/10 dark:decoration-[#52BFA9] dark:hover:bg-[#52BFA9]/18",
  activeHighlightClass:
    "bg-[#E1F1EE] ring-1 ring-[#21766B]/30 dark:bg-[#52BFA9]/20 dark:ring-[#52BFA9]/40",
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
