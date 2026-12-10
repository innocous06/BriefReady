"use client";

import * as React from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Lock,
  Pencil,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { SAMPLE_REQUESTS, type SampleRequest } from "@/lib/rules/samples";
import { maskPII } from "@/lib/engine/masker";
import {
  MAX_PRIOR_CONTEXT_CHARS,
  MAX_REQUEST_CHARS,
} from "@/lib/engine/analyzeClient";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";

interface RequestInputProps {
  value: string;
  onChange: (next: string) => void;
  priorContext: string;
  onPriorContextChange: (next: string) => void;
  onAnalyze: (textOverride?: string) => void;
  onClear: () => void;
  onResetDraft: () => void;
  isLoading: boolean;
  errorMessage?: string | null;
  hasAnalysis: boolean;
  isExpanded: boolean;
  onExpandedChange: (next: boolean) => void;
}

function summarizeMaskCounts(input: string, priorContext: string): {
  full: string;
  compact: string;
} {
  const hasInput = Boolean(input.trim());
  const hasPrior = Boolean(priorContext.trim());
  if (!hasInput && !hasPrior) {
    return {
      full: "Local PII Mask Ready: emails, phone numbers, and URLs are replaced before any API call",
      compact: "0 PII",
    };
  }

  const counts = { EMAIL: 0, PHONE: 0, URL: 0 };
  if (hasInput) {
    for (const r of maskPII(input).replacements) {
      counts[r.type] += 1;
    }
  }
  if (hasPrior) {
    for (const r of maskPII(priorContext).replacements) {
      counts[r.type] += 1;
    }
  }

  const total = counts.EMAIL + counts.PHONE + counts.URL;
  if (total === 0) {
    return {
      full: "Local PII Mask Ready: no email, phone, or URL detected",
      compact: "0 PII",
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
  return {
    full: `Local PII Mask Ready: ${parts.join(", ")} will be replaced before AI analysis`,
    compact: `${total} PII masked`,
  };
}

function makeSnippet(text: string, maxLen = 80): string {
  const normalized = text.trim().replace(/\s+/g, " ");
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 3)}...`;
}

export function RequestInput({
  value,
  onChange,
  priorContext,
  onPriorContextChange,
  onAnalyze,
  onClear,
  onResetDraft,
  isLoading,
  errorMessage,
  hasAnalysis,
  isExpanded,
  onExpandedChange,
}: RequestInputProps) {
  const [showPriorContext, setShowPriorContext] = React.useState(false);
  const [pasteStatus, setPasteStatus] = React.useState<
    "idle" | "pasted" | "denied" | "empty"
  >("idle");

  const handlePasteFromClipboard = async () => {
    if (!navigator.clipboard?.readText) {
      setPasteStatus("denied");
      setTimeout(() => setPasteStatus("idle"), 2000);
      return;
    }
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        setPasteStatus("empty");
        setTimeout(() => setPasteStatus("idle"), 1800);
        return;
      }
      onChange(clipText.slice(0, MAX_REQUEST_CHARS));
      setPasteStatus("pasted");
      setTimeout(() => setPasteStatus("idle"), 1800);
    } catch {
      setPasteStatus("denied");
      setTimeout(() => setPasteStatus("idle"), 2000);
    }
  };

  const maskSummary = React.useMemo(
    () => summarizeMaskCounts(value, priorContext),
    [value, priorContext]
  );
  const charCount = value.length;
  const priorCharCount = priorContext.length;
  const isOverLimit =
    charCount > MAX_REQUEST_CHARS || priorCharCount > MAX_PRIOR_CONTEXT_CHARS;
  const hasPriorContent = priorContext.trim().length > 0;

  const handleSampleClick = (sample: SampleRequest) => {
    onChange(sample.text);
    onAnalyze(sample.text);
  };

  if (hasAnalysis && !isExpanded) {
    return (
      <Card className="border border-border bg-card shadow-none">
        <CardContent className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <span className="max-w-full truncate text-xs font-medium text-foreground">
              &quot;{makeSnippet(value)}&quot;
            </span>
            <Badge variant="outline" className="font-mono text-[10px]">
              {charCount.toLocaleString()} chars
            </Badge>
            <span className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-muted/60 px-2 py-0.5 text-[11px] text-foreground">
              <Lock className="size-3 shrink-0 text-muted-foreground" />
              <span>{maskSummary.compact}</span>
            </span>
            {hasPriorContent ? (
              <Badge variant="outline" className="text-[10px]">
                Prior context attached
              </Badge>
            ) : null}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoading}
              onClick={() => onExpandedChange(true)}
              className="h-7 gap-1.5 text-xs"
            >
              <Pencil className="size-3" />
              Edit Request
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isLoading}
              onClick={onClear}
              className="h-7 gap-1.5 text-xs"
            >
              <Trash2 className="size-3" />
              New / Clear
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border border-border bg-card shadow-none">
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              Preloaded samples:
            </span>
            {SAMPLE_REQUESTS.map((sample, idx) => (
              <Button
                key={sample.id}
                type="button"
                variant="outline"
                size="sm"
                disabled={isLoading}
                onClick={() => handleSampleClick(sample)}
                title={sample.description}
                className="h-7 text-xs"
              >
                Sample {idx + 1}:{" "}
                {sample.id === "R11"
                  ? "Vague (R11)"
                  : sample.id === "R09"
                  ? "Realistic + Traps (R09)"
                  : "Near-Complete (R04)"}
              </Button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`font-mono text-xs ${
                charCount > MAX_REQUEST_CHARS
                  ? "font-semibold text-destructive"
                  : "text-muted-foreground"
              }`}
            >
              {charCount.toLocaleString()} / {MAX_REQUEST_CHARS.toLocaleString()}
            </span>
            {hasAnalysis ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onExpandedChange(false)}
                className="h-7 gap-1 px-2 text-xs"
              >
                <ChevronUp className="size-3.5" />
                Collapse
              </Button>
            ) : null}
          </div>
        </div>

        <div className="relative">
          <Textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            maxLength={MAX_REQUEST_CHARS}
            rows={5}
            placeholder="Paste a single-speaker client email, WhatsApp message, or DM here (up to 5,000 characters)..."
            aria-label="Client project request"
            className="min-h-[124px] resize-y pb-10 font-sans text-sm leading-relaxed"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoading}
            onClick={() => void handlePasteFromClipboard()}
            aria-label="Paste from clipboard"
            className="absolute right-2.5 bottom-2.5 h-7 gap-1.5 bg-background/95 px-2.5 text-xs"
          >
            {pasteStatus === "pasted" ? (
              <>
                <Check className="size-3.5" />
                Pasted!
              </>
            ) : (
              <>
                <ClipboardPaste className="size-3.5" />
                {pasteStatus === "denied"
                  ? "Clipboard blocked (use Ctrl+V)"
                  : pasteStatus === "empty"
                  ? "Clipboard empty"
                  : "Paste from clipboard"}
              </>
            )}
          </Button>
        </div>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setShowPriorContext((prev) => !prev)}
            className="inline-flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            {showPriorContext ? (
              <>
                <ChevronUp className="size-3.5" />
                Hide prior chat / call context
              </>
            ) : (
              <>
                <ChevronDown className="size-3.5" />
                + Add prior chat / call context (optional)
                {hasPriorContent ? " (attached)" : ""}
              </>
            )}
          </button>

          {showPriorContext ? (
            <div className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/35 p-3">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="prior-context-textarea"
                  className="text-xs font-medium text-foreground"
                >
                  Prior chat / call context (read-only background)
                </label>
                <span
                  className={`font-mono text-[11px] ${
                    priorCharCount > MAX_PRIOR_CONTEXT_CHARS
                      ? "font-semibold text-destructive"
                      : "text-muted-foreground"
                  }`}
                >
                  {priorCharCount.toLocaleString()} /{" "}
                  {MAX_PRIOR_CONTEXT_CHARS.toLocaleString()}
                </span>
              </div>
              <Textarea
                id="prior-context-textarea"
                value={priorContext}
                onChange={(e) => onPriorContextChange(e.target.value)}
                maxLength={MAX_PRIOR_CONTEXT_CHARS}
                rows={3}
                placeholder="Optional notes from earlier calls or messages..."
                className="min-h-[76px] resize-y bg-background font-sans text-xs leading-relaxed"
              />
              <p className="text-[11px] text-muted-foreground">
                Background notes from earlier chats. Masked locally before
                sending; used only to sharpen follow-up questions and never
                turned into confirmed client quotes.
              </p>
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-1">
            <div className="inline-flex w-fit max-w-full items-center gap-1.5 rounded border border-border bg-muted/60 px-2.5 py-1 text-xs text-foreground">
              <Lock className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="break-words">{maskSummary.full}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Single-speaker English client messages only. Uses{" "}
              <span className="font-mono">gemini-3.5-flash-lite</span> (Google
              AI Studio Free API tier for Round 2 demo; store: false). Free-tier
              prompts may be used by Google to improve products; BriefReady masks
              emails, phones, and URLs locally before sending, stores nothing on
              its own servers, and provides the Rule-Only Fallback Mode toggle
              for 100% local processing of sensitive chats (production
              deployments use Paid tier).
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {hasAnalysis ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onResetDraft}
                disabled={isLoading}
                className="gap-1.5 text-xs"
              >
                <RotateCcw className="size-3.5" />
                Reset Draft
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClear}
              disabled={
                isLoading || (!value && !hasPriorContent && !hasAnalysis)
              }
              className="gap-1.5"
            >
              <Trash2 className="size-3.5" />
              Clear
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => onAnalyze()}
              disabled={isLoading || !value.trim() || isOverLimit}
              className="gap-1.5"
            >
              <Sparkles className="size-3.5" />
              {isLoading ? "Analyzing..." : "Analyze Request"}
            </Button>
          </div>
        </div>

        {errorMessage ? (
          <div
            role="alert"
            className="rounded-md border border-red-700/40 bg-red-500/12 px-3 py-2 text-xs text-red-900 dark:border-red-400/45 dark:bg-red-500/15 dark:text-red-200"
          >
            {errorMessage}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
