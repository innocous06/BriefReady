"use client";

import * as React from "react";
import { Check, Copy, FileJson, Printer, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { SourceRole, VerifiedItem } from "@/lib/types/brief";
import type { SampleRequest } from "@/lib/rules/samples";
import { maskPII } from "@/lib/engine/masker";
import { copyTextWithFallback } from "@/lib/engine/clipboard";
import type { ExportFormat } from "@/lib/engine/exportFormat";
import { Button } from "@/components/ui/button";

export function summarizePiiCounts(
  input: string,
  priorContext = ""
): {
  total: number;
  full: string;
  compact: string;
  landingLabel: string;
  drawerLabel: string;
} {
  const hasInput = Boolean(input.trim());
  const hasPrior = Boolean(priorContext.trim());
  if (!hasInput && !hasPrior) {
    return {
      total: 0,
      full: "Local PII mask ready: scans emails, phones, URLs",
      compact: "0 PII",
      landingLabel: "0 PII",
      drawerLabel: "0 PII",
    };
  }

  const counts = { EMAIL: 0, PHONE: 0, URL: 0 };
  for (const text of [hasInput ? input : "", hasPrior ? priorContext : ""]) {
    if (!text) continue;
    for (const r of maskPII(text).replacements) {
      counts[r.type] += 1;
    }
  }

  const total = counts.EMAIL + counts.PHONE + counts.URL;
  if (total === 0) {
    return {
      total: 0,
      full: "Local PII mask ready: 0 emails, phones, or URLs",
      compact: "0 PII",
      landingLabel: "0 PII",
      drawerLabel: "0 PII",
    };
  }

  const parts: string[] = [];
  if (counts.EMAIL > 0) {
    parts.push(`${counts.EMAIL} email${counts.EMAIL > 1 ? "s" : ""}`);
  }
  if (counts.PHONE > 0) {
    parts.push(`${counts.PHONE} phone${counts.PHONE > 1 ? "s" : ""}`);
  }
  if (counts.URL > 0) {
    parts.push(`${counts.URL} URL${counts.URL > 1 ? "s" : ""}`);
  }
  const joined = parts.join(", ");
  return {
    total,
    full: `Local PII mask ready: ${joined}`,
    compact: `${total} PII masked`,
    landingLabel: `${joined} will be masked locally`,
    drawerLabel: `${joined} masked locally`,
  };
}

const SAMPLE_SHORT_LABELS: Readonly<Record<SampleRequest["id"], string>> = {
  R11: "Vague (R11)",
  R09: "Realistic + Traps (R09)",
  R04: "Detailed (R04)",
  THREAD_R3: "Multi-Turn Thread (R3)",
};

export function formatSampleChipLabel(
  sample: SampleRequest,
  idx: number
): string {
  return `Sample ${idx + 1}: ${SAMPLE_SHORT_LABELS[sample.id]}`;
}

export function formatSpeakerRole(role: SourceRole): string {
  if (role === "client") return "Client";
  if (role === "freelancer") return "Freelancer";
  return "Unknown";
}

export function formatMessageProvenance(item: VerifiedItem): string | null {
  if (!item.sourceMessageId) return null;
  if (/^T\d+$/.test(item.sourceMessageId)) {
    return `${item.sourceMessageId} - ${item.sourceSpeaker ?? "Speaker"} (${formatSpeakerRole(item.sourceRole ?? "unknown")})`;
  }
  return item.sourceMessageId;
}

export function ItemMetaBadges({
  item,
  onRestore,
}: {
  item: VerifiedItem;
  onRestore?: () => void;
}) {
  const provenance = formatMessageProvenance(item);
  return (
    <>
      {provenance ? (
        <span
          className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
            item.sourceRole === "freelancer"
              ? "border-[#9E6118]/35 bg-[#F4E9D8] text-[#8F5512] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/18 dark:text-[#E0A055]"
              : "border-border bg-secondary/75 text-muted-foreground"
          }`}
        >
          {provenance}
        </span>
      ) : null}
      {item.isSuperseded ? (
        <span className="inline-flex items-center rounded-full border border-border bg-secondary px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
          Superseded
          {item.supersededByMessageId ? ` by ${item.supersededByMessageId}` : ""}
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
      ) : item.status === "confirmed" && item.auditorVerdict === "keep" ? (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#2B7A58]/30 bg-[#2B7A58]/10 px-2 py-0.5 font-mono text-[10px] font-medium text-[#2B7A58] dark:border-[#59C39F]/35 dark:bg-[#59C39F]/16 dark:text-[#59C39F]">
          Audit verified
        </span>
      ) : null}
      {!item.isSuperseded && item.userEdited && item.originalValue && onRestore ? (
        <button
          type="button"
          onClick={onRestore}
          className="no-print inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
        >
          <RotateCcw className="size-3" />
          Restore
        </button>
      ) : null}
    </>
  );
}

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

export function useCopyFeedback() {
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const timerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const copy = React.useCallback(
    async (
      key: string,
      text: string,
      fallbackTitle: string,
      successMsg = "Copied to clipboard"
    ) => {
      const ok = await copyTextWithFallback(text, fallbackTitle);
      if (ok) {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        setCopiedKey(key);
        toast.success(successMsg);
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setCopiedKey((current) => (current === key ? null : current));
        }, 1800);
      }
    },
    []
  );

  return { copiedKey, copy };
}

export function CopyExportPair({
  idPrefix,
  onCopy,
  onExportJson,
  copiedKey,
  copyDisabled = false,
}: {
  idPrefix: string;
  onCopy: (key: string, format: ExportFormat) => void;
  onExportJson?: () => void;
  copiedKey: string | null;
  copyDisabled?: boolean;
}) {
  const formats: ReadonlyArray<{ suffix: string; format: ExportFormat; label: string }> = [
    { suffix: "plain", format: "plain", label: "Copy Plain Text" },
    { suffix: "md", format: "markdown", label: "Copy Markdown" },
  ];

  return (
    <div className="no-print flex flex-wrap items-center gap-1.5">
      {formats.map(({ suffix, format, label }) => {
        const key = `${idPrefix}_${suffix}`;
        return (
          <Button
            key={key}
            type="button"
            variant="outline"
            size="sm"
            disabled={copyDisabled}
            className="tactile-press h-7 gap-1 rounded-full border-border bg-card px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary"
            onClick={() => onCopy(key, format)}
          >
            {copiedKey === key ? (
              <>
                <Check className="size-3 text-[#2B7A58] dark:text-[#59C39F]" />
                Copied!
              </>
            ) : (
              <>
                <Copy className="size-3 text-muted-foreground" />
                {label}
              </>
            )}
          </Button>
        );
      })}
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
        className="tactile-press h-7 gap-1.5 rounded-full border-border bg-card px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary"
        onClick={() => window.print()}
      >
        <Printer className="size-3 text-muted-foreground" />
        Print / PDF
      </Button>
    </div>
  );
}

export function ClearConfirmButton({
  disabled,
  onClear,
  idleLabel,
  confirmLabel = "Confirm clear?",
  idleVariant = "outline",
  heightClass = "h-8",
  iconSizeClass = "size-3.5",
  idleExtraClass,
}: {
  disabled: boolean;
  onClear: () => void;
  idleLabel: string;
  confirmLabel?: string;
  idleVariant?: "outline" | "ghost";
  heightClass?: string;
  iconSizeClass?: string;
  idleExtraClass: string;
}) {
  const [confirmClear, setConfirmClear] = React.useState(false);

  React.useEffect(() => {
    if (!confirmClear) return;
    const t = window.setTimeout(() => setConfirmClear(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmClear]);

  return (
    <Button
      type="button"
      variant={confirmClear ? "outline" : idleVariant}
      size="sm"
      disabled={disabled}
      onClick={() => {
        if (!confirmClear) {
          setConfirmClear(true);
          return;
        }
        setConfirmClear(false);
        onClear();
      }}
      className={`tactile-press ${heightClass} gap-1.5 rounded-full shadow-none ${
        confirmClear
          ? "border-[#B43C3C]/45 bg-[#B43C3C]/10 px-3 font-semibold text-[#A43232] hover:bg-[#B43C3C]/16 dark:border-[#DF7C7F]/45 dark:bg-[#DF7C7F]/16 dark:text-[#DF7C7F]"
          : idleExtraClass
      }`}
    >
      <Trash2 className={iconSizeClass} />
      {confirmClear ? confirmLabel : idleLabel}
    </Button>
  );
}
