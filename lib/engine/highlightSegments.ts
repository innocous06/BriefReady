import {
  FIELD_IDS,
  type FieldAudit,
  type FieldId,
  type ItemStatus,
  type VerifiedItem,
} from "@/lib/types/brief";

export interface HighlightSegment {
  start: number;
  end: number;
  text: string;
  items: VerifiedItem[];
  dominantStatus?: ItemStatus;
}

const STATUS_SEVERITY: Record<ItemStatus, number> = {
  contradiction: 4,
  unclear: 3,
  detected_needs_review: 2,
  confirmed: 1,
  missing: 0,
  na: 0,
};

function pickDominantStatus(items: readonly VerifiedItem[]): ItemStatus | undefined {
  if (items.length === 0) return undefined;
  let best = items[0].status;
  let bestScore = STATUS_SEVERITY[best];
  for (let i = 1; i < items.length; i += 1) {
    const score = STATUS_SEVERITY[items[i].status];
    if (score > bestScore) {
      best = items[i].status;
      bestScore = score;
    }
  }
  return best;
}

export function buildHighlightSegments(
  originalText: string,
  fields: Record<FieldId, FieldAudit>
): HighlightSegment[] {
  if (!originalText) {
    return [];
  }

  const activeItems: VerifiedItem[] = [];
  for (const fieldId of FIELD_IDS) {
    const audit = fields[fieldId];
    if (!audit) continue;
    for (const item of audit.items) {
      if (item.isSuperseded || item.status === "na" || item.status === "missing") continue;
      if (item.flags.includes("manual_user_entry")) continue;
      if (
        item.origStart >= 0 &&
        item.origEnd > item.origStart &&
        item.origEnd <= originalText.length
      ) {
        activeItems.push(item);
      }
    }
  }

  if (activeItems.length === 0) {
    return [
      {
        start: 0,
        end: originalText.length,
        text: originalText,
        items: [],
      },
    ];
  }

  const boundarySet = new Set<number>([0, originalText.length]);
  for (const item of activeItems) {
    boundarySet.add(item.origStart);
    boundarySet.add(item.origEnd);
  }

  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);
  const segments: HighlightSegment[] = [];

  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    if (end <= start) continue;

    const overlapping = activeItems.filter(
      (item) => item.origStart < end && start < item.origEnd
    );

    segments.push({
      start,
      end,
      text: originalText.slice(start, end),
      items: overlapping,
      dominantStatus: pickDominantStatus(overlapping),
    });
  }

  return segments;
}
