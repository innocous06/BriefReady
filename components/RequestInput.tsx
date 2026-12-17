"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  FileUp,
  Lock,
  Pencil,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { SAMPLE_REQUESTS, type SampleRequest } from "@/lib/rules/samples";
import { maskPII } from "@/lib/engine/masker";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";
import {
  MAX_PRIOR_CONTEXT_CHARS,
  MAX_REQUEST_CHARS,
  MAX_THREAD_CHARS,
} from "@/lib/engine/analyzeClient";
import { parseMessageThread } from "@/lib/engine/threadParser";
import {
  distillThreadForAnalysis,
  MAX_DISTILLED_CHARS,
} from "@/lib/engine/threadDistiller";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

interface RequestInputCollapsedBarProps {
  value: string;
  priorContext: string;
  isLoading: boolean;
  onEdit: () => void;
  onClear: () => void;
  onInspectMasked?: () => void;
}

export function RequestInputCollapsedBar({
  value,
  priorContext,
  isLoading,
  onEdit,
  onClear,
  onInspectMasked,
}: RequestInputCollapsedBarProps) {
  const [confirmClear, setConfirmClear] = React.useState(false);

  React.useEffect(() => {
    if (!confirmClear) return;
    const t = window.setTimeout(() => setConfirmClear(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmClear]);

  const maskSummary = React.useMemo(
    () => summarizeMaskCounts(value, priorContext),
    [value, priorContext]
  );
  const charCount = value.length;
  const hasPriorContent = priorContext.trim().length > 0;
  const canInspectMasked = maskSummary.total > 0 && Boolean(onInspectMasked);

  const handleClearClick = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    onClear();
  };

  return (
    <div className="no-print flex flex-col gap-2 rounded-2xl border border-border bg-card px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 sm:flex-nowrap">
        <span className="min-w-0 truncate font-sans text-[13px] font-medium text-foreground">
          &quot;{makeSnippet(value)}&quot;
        </span>
        <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
          {charCount.toLocaleString()} chars
        </span>
        {canInspectMasked ? (
          <button
            type="button"
            onClick={onInspectMasked}
            title="Open and highlight Inspect Masked Payload"
            className="tactile-press inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-[#2B7A58]/25 bg-[#2B7A58]/10 px-2 py-0.5 font-mono text-[10px] font-medium text-[#2B7A58] transition-colors hover:bg-[#2B7A58]/16 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-[#59C39F]/30 dark:bg-[#59C39F]/14 dark:text-[#59C39F] dark:hover:bg-[#59C39F]/22"
          >
            <Lock className="size-2.5 shrink-0" />
            <span>{maskSummary.compact}</span>
          </button>
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#2B7A58]/20 bg-[#2B7A58]/8 px-2 py-0.5 font-mono text-[10px] font-medium text-[#2B7A58] dark:border-[#59C39F]/25 dark:bg-[#59C39F]/12 dark:text-[#59C39F]">
            <Lock className="size-2.5 shrink-0" />
            <span>{maskSummary.compact}</span>
          </span>
        )}
        {hasPriorContent ? (
          <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-muted-foreground">
            / Prior context
          </span>
        ) : null}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isLoading}
          onClick={onEdit}
          className="tactile-press h-7 gap-1.5 rounded-full border-border bg-card px-3 text-[11px] font-medium shadow-none hover:bg-secondary"
        >
          <Pencil className="size-3" />
          Edit Request
        </Button>
        <Button
          type="button"
          variant={confirmClear ? "outline" : "ghost"}
          size="sm"
          disabled={isLoading}
          onClick={handleClearClick}
          className={`tactile-press h-7 gap-1.5 rounded-full px-2.5 text-[11px] ${
            confirmClear
              ? "border-[#B43C3C]/45 bg-[#B43C3C]/10 font-semibold text-[#A43232] dark:border-[#DF7C7F]/45 dark:bg-[#DF7C7F]/16 dark:text-[#DF7C7F]"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Trash2 className="size-3" />
          {confirmClear ? "Confirm clear?" : "New / Clear"}
        </Button>
      </div>
    </div>
  );
}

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
  onCollapse?: () => void;
  onInspectMasked?: () => void;
  projectType?: string | null;
}

function summarizeMaskCounts(
  input: string,
  priorContext: string
): {
  full: string;
  compact: string;
  total: number;
} {
  const hasInput = Boolean(input.trim());
  const hasPrior = Boolean(priorContext.trim());
  if (!hasInput && !hasPrior) {
    return {
      full: "Local PII mask ready: scans emails, phones, URLs",
      compact: "0 PII",
      total: 0,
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
      full: "Local PII mask ready: 0 emails, phones, or URLs",
      compact: "0 PII",
      total: 0,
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
    full: `Local PII mask ready: ${parts.join(", ")}`,
    compact: `${total} PII masked`,
    total,
  };
}

function makeSnippet(text: string, maxLen = 72): string {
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
  onCollapse,
  onInspectMasked,
  projectType,
}: RequestInputProps) {
  const [showPriorContext, setShowPriorContext] = React.useState(false);
  const [pasteStatus, setPasteStatus] = React.useState<
    "idle" | "pasted" | "denied" | "empty"
  >("idle");
  const [confirmClear, setConfirmClear] = React.useState(false);
  const [isDragActive, setIsDragActive] = React.useState(false);
  const [inlineNotice, setInlineNotice] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!confirmClear) return;
    const t = window.setTimeout(() => setConfirmClear(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmClear]);

  const parsedThread = React.useMemo(
    () => parseMessageThread(value),
    [value]
  );
  const effectiveMaxChars = parsedThread.isThread
    ? MAX_THREAD_CHARS
    : MAX_REQUEST_CHARS;
  const threadDistillPreview = React.useMemo(
    () =>
      parsedThread.isThread && value.length > MAX_DISTILLED_CHARS
        ? distillThreadForAnalysis(parsedThread, MAX_DISTILLED_CHARS)
        : null,
    [parsedThread, value]
  );

  const applyNewText = (next: string, fileLabel?: string) => {
    onChange(next);
    const warnings: string[] = [];
    const nextThread = parseMessageThread(next);
    const nextLimit = nextThread.isThread
      ? MAX_THREAD_CHARS
      : MAX_REQUEST_CHARS;
    if (next.length > nextLimit) {
      const overBy = next.length - nextLimit;
      warnings.push(
        `${fileLabel ? `${fileLabel} has ` : "Input has "}${next.length.toLocaleString()} characters (limit: ${nextLimit.toLocaleString()}). Trim ${overBy.toLocaleString()} characters before analyzing -- nothing was truncated.`
      );
    }
    if (next.trim()) {
      const quality = detectNonProjectInput(next);
      if (quality.rejected && quality.reason) {
        warnings.push(quality.reason);
      }
    }
    setInlineNotice(warnings.length > 0 ? warnings.join(" ") : null);
  };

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
      applyNewText(clipText);
      setPasteStatus("pasted");
      toast.success("Pasted from clipboard");
      setTimeout(() => setPasteStatus("idle"), 1800);
    } catch {
      setPasteStatus("denied");
      setTimeout(() => setPasteStatus("idle"), 2000);
    }
  };

  const handleFileLoad = async (file: File) => {
    const lowerName = file.name.toLowerCase();
    const isTextOrMd =
      lowerName.endsWith(".txt") ||
      lowerName.endsWith(".md") ||
      file.type === "text/plain" ||
      file.type === "text/markdown";
    if (!isTextOrMd) {
      setInlineNotice(
        `Unsupported file "${file.name}". Drop or choose a .txt or .md file.`
      );
      return;
    }

    try {
      const content = await file.text();
      if (!content.trim()) {
        setInlineNotice(`File "${file.name}" is empty.`);
        return;
      }
      applyNewText(content, file.name);
      const maskCheck = summarizeMaskCounts(content, priorContext);
      toast.success(
        maskCheck.total > 0
          ? `Loaded ${file.name} (${maskCheck.compact})`
          : `Loaded ${file.name}`
      );
    } catch {
      setInlineNotice(`Could not read "${file.name}".`);
    }
  };

  const maskSummary = React.useMemo(
    () => summarizeMaskCounts(value, priorContext),
    [value, priorContext]
  );
  const charCount = value.length;
  const priorCharCount = priorContext.length;
  const isOverLimit =
    charCount > effectiveMaxChars || priorCharCount > MAX_PRIOR_CONTEXT_CHARS;
  const hasPriorContent = priorContext.trim().length > 0;

  const handleSampleClick = (sample: SampleRequest) => {
    setInlineNotice(null);
    setConfirmClear(false);
    onChange(sample.text);
    onAnalyze(sample.text);
  };

  const handleAnalyzeSubmit = () => {
    const quality = detectNonProjectInput(value);
    if (quality.rejected) {
      setInlineNotice(
        quality.reason ?? "Enter a valid project request before analyzing."
      );
      return;
    }
    if (isOverLimit) {
      setInlineNotice(
        charCount > effectiveMaxChars
          ? `Input exceeds ${effectiveMaxChars.toLocaleString()} characters. Shorten the request above before analyzing.`
          : `Prior context exceeds ${MAX_PRIOR_CONTEXT_CHARS.toLocaleString()} characters.`
      );
      return;
    }
    setInlineNotice(null);
    onAnalyze();
  };

  const handleClearClick = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    setInlineNotice(null);
    onClear();
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragActive(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragActive(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragActive(false);
        const file = e.dataTransfer.files?.[0];
        if (file) {
          void handleFileLoad(file);
        }
      }}
      className={`no-print paper-card flex flex-col gap-3.5 rounded-2xl p-5 transition-colors sm:p-6 ${
        isDragActive ? "ring-2 ring-brand border-brand" : ""
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.md,text/plain,text/markdown"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleFileLoad(file);
          }
          e.currentTarget.value = "";
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 font-mono text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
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
              className="tactile-press h-7 rounded-full border-border bg-secondary/50 px-3 text-[11px] font-medium text-foreground shadow-none hover:bg-secondary"
            >
              Sample {idx + 1}:{" "}
              {sample.id === "R11"
                ? "Vague (R11)"
                : sample.id === "R09"
                  ? "Realistic + Traps (R09)"
                  : sample.id === "R04"
                    ? "Detailed (R04)"
                    : "Multi-Turn Thread (R3)"}
            </Button>
          ))}
          {projectType ? (
            <span className="ml-1 inline-flex items-center rounded-full border border-border bg-secondary px-2.5 py-0.5 font-mono text-[10px] text-foreground">
              Track: {projectType}
            </span>
          ) : null}
          {parsedThread.isThread ? (
            <span className="ml-1 inline-flex items-center rounded-full border border-[#2B7A58]/30 bg-[#2B7A58]/8 px-2.5 py-0.5 font-mono text-[10px] font-medium text-[#226247] dark:border-[#59C39F]/30 dark:bg-[#59C39F]/12 dark:text-[#78D7B6]">
              Thread detected: {parsedThread.turns.length} turns,{" "}
              {parsedThread.speakers.length} speakers
              {threadDistillPreview?.distilled
                ? ` - distills locally to ${threadDistillPreview.distilledCharCount.toLocaleString()} chars`
                : ""}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`font-mono text-[11px] tabular-nums ${
              charCount > effectiveMaxChars
                ? "font-semibold text-destructive"
                : "text-muted-foreground"
            }`}
          >
            {charCount.toLocaleString()} / {effectiveMaxChars.toLocaleString()}
          </span>
          {hasAnalysis && onCollapse ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onCollapse}
              className="tactile-press h-7 gap-1 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground"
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
          onChange={(e) => {
            const next = e.target.value;
            onChange(next);
            if (inlineNotice) {
              const nextLimit = parseMessageThread(next).isThread
                ? MAX_THREAD_CHARS
                : MAX_REQUEST_CHARS;
              const withinLimit = next.length <= nextLimit;
              const quality = next.trim()
                ? detectNonProjectInput(next)
                : { rejected: false };
              if (withinLimit && !quality.rejected) {
                setInlineNotice(null);
              }
            }
          }}
          rows={5}
          placeholder="Paste or drop a .txt/.md client email, DM, or multi-turn WhatsApp/Slack thread (threads up to 25,000 characters distilled locally)..."
          aria-label="Client project request"
          className="min-h-[136px] resize-y rounded-xl border-border bg-background/55 px-4 py-3 pb-12 font-sans text-[15px] leading-relaxed text-foreground placeholder:font-sans placeholder:text-sm placeholder:text-muted-foreground/80 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
        />
        <div className="absolute right-2.5 bottom-2.5 flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoading}
            onClick={() => fileInputRef.current?.click()}
            className="tactile-press h-7 gap-1.5 rounded-full border-border bg-card/95 px-3 text-[11px] font-medium shadow-2xs hover:bg-secondary"
          >
            <FileUp className="size-3 text-muted-foreground" />
            Import .txt / .md
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoading}
            onClick={() => void handlePasteFromClipboard()}
            aria-label="Paste from clipboard"
            className="tactile-press h-7 gap-1.5 rounded-full border-border bg-card/95 px-3 text-[11px] font-medium shadow-2xs hover:bg-secondary"
          >
            {pasteStatus === "pasted" ? (
              <>
                <Check className="size-3 text-[#2B7A58] dark:text-[#59C39F]" />
                Pasted!
              </>
            ) : (
              <>
                <ClipboardPaste className="size-3 text-muted-foreground" />
                {pasteStatus === "denied"
                  ? "Clipboard blocked (use Ctrl+V)"
                  : pasteStatus === "empty"
                  ? "Clipboard empty"
                  : "Paste from clipboard"}
              </>
            )}
          </Button>
        </div>
      </div>

      {inlineNotice ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-[#9E6118]/35 bg-[#F4E9D8]/70 px-3.5 py-2.5 text-xs text-[#73430B] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/14 dark:text-[#E9BE82]"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>{inlineNotice}</span>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => setShowPriorContext((prev) => !prev)}
          className="inline-flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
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

        <AnimatePresence initial={false}>
          {showPriorContext ? (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
              className="overflow-hidden"
            >
              <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-secondary/50 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="prior-context-textarea"
                    className="text-xs font-medium text-foreground"
                  >
                    Prior chat / call context (read-only background)
                  </label>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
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
                  className="min-h-[76px] resize-y rounded-lg border-border bg-card font-sans text-xs leading-relaxed"
                />
                <p className="text-[11px] text-muted-foreground">
                  Background notes from earlier chats. Masked locally before
                  sending; used only to sharpen follow-up questions and never
                  turned into confirmed client quotes.
                </p>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      {/* Separated PII Mask pill and primary action bar */}
      <div className="flex flex-col gap-3 border-t border-border/80 pt-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0">
          {hasAnalysis && maskSummary.total > 0 && onInspectMasked ? (
            <button
              type="button"
              onClick={onInspectMasked}
              title="Scroll to Inspect Masked Payload"
              className="tactile-press inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-[#2B7A58]/30 bg-[#2B7A58]/10 px-3 py-1 text-left text-[11px] font-medium text-foreground transition-colors hover:bg-[#2B7A58]/16 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-[#59C39F]/35 dark:bg-[#59C39F]/14 dark:hover:bg-[#59C39F]/22"
            >
              <Lock className="size-3 shrink-0 text-[#2B7A58] dark:text-[#59C39F]" />
              <span className="truncate whitespace-nowrap">
                {maskSummary.full}
              </span>
            </button>
          ) : (
            <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#2B7A58]/20 bg-[#2B7A58]/6 px-3 py-1 text-[11px] font-medium text-foreground dark:border-[#59C39F]/25 dark:bg-[#59C39F]/10">
              <Lock className="size-3 shrink-0 text-[#2B7A58] dark:text-[#59C39F]" />
              <span className="truncate whitespace-nowrap">
                {maskSummary.full}
              </span>
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {hasAnalysis ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setConfirmClear(false);
                setInlineNotice(null);
                onResetDraft();
              }}
              disabled={isLoading}
              className="tactile-press h-8 gap-1.5 rounded-full px-3 text-xs text-muted-foreground hover:text-foreground"
            >
              <RotateCcw className="size-3.5" />
              Reset Draft
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleClearClick}
            disabled={
              isLoading || (!value && !hasPriorContent && !hasAnalysis)
            }
            className={`tactile-press h-8 gap-1.5 rounded-full px-3.5 text-xs shadow-none ${
              confirmClear
                ? "border-[#B43C3C]/45 bg-[#B43C3C]/10 font-semibold text-[#A43232] hover:bg-[#B43C3C]/16 dark:border-[#DF7C7F]/45 dark:bg-[#DF7C7F]/16 dark:text-[#DF7C7F]"
                : "border-border bg-card hover:bg-secondary"
            }`}
          >
            <Trash2 className="size-3.5" />
            {confirmClear ? "Confirm clear?" : "Clear"}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleAnalyzeSubmit}
            disabled={isLoading || !value.trim() || isOverLimit}
            className="tactile-press h-8 gap-1.5 rounded-full bg-brand px-4 text-xs font-semibold text-brand-foreground shadow-xs hover:brightness-110"
          >
            <ArrowRight
              className={`size-3.5 transition-transform duration-200 ${
                isLoading ? "translate-x-0.5" : ""
              }`}
            />
            {isLoading ? "Analyzing..." : "Analyze Request"}
          </Button>
        </div>
      </div>

      {/* Separated disclosure note row */}
      <p className="border-t border-border/60 pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
        Supports single English messages (up to 5,000 chars) and multi-turn
        threads (up to 25,000 chars, auto-distilled locally to &lt;=5,000 chars).
        Uses{" "}
        <span className="font-mono text-foreground/80">
          gemini-3.5-flash-lite
        </span>{" "}
        (Google AI Studio Free API tier for Round 2 demo; store: false).
        Free-tier prompts may be used by Google to improve products; BriefReady
        masks emails, phones, and URLs locally before sending, stores nothing on
        its own servers, and provides the Offline fallback toggle for 100% local
        processing of sensitive chats (production deployments use Paid tier).
      </p>

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-xl border border-[#B43C3C]/35 bg-[#B43C3C]/8 px-3.5 py-2.5 text-xs text-[#9C2F2F] dark:border-[#DF7C7F]/35 dark:bg-[#DF7C7F]/12 dark:text-[#F4B4B6]"
        >
          {errorMessage}
        </div>
      ) : null}
    </div>
  );
}
