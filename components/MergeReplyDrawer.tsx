"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Lock,
  MessageSquarePlus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unlock,
  X,
} from "lucide-react";
import type { BriefAnalysis, FieldId } from "@/lib/types/brief";
import { FIELD_META_BY_ID } from "@/lib/rules/schema";
import { maskPII } from "@/lib/engine/masker";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";
import { parseMessageThread } from "@/lib/engine/threadParser";
import {
  analyzeClientReply,
  MAX_REQUEST_CHARS,
  MAX_THREAD_CHARS,
} from "@/lib/engine/analyzeClient";
import {
  computeReplyMergePreview,
  type ReplyMergePreview,
} from "@/lib/engine/replyMerge";
import { getSampleClientReply } from "@/lib/rules/samples";
import { STATUS_DISPLAY } from "@/components/statusStyles";
import { StatusTag } from "@/components/StatusTag";
import { Button } from "@/components/ui/button";

interface MergeReplyDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentAnalysis: BriefAnalysis;
  forceFallback: boolean;
  customApiKey?: string;
  onApplyMerge: (
    replyAnalysis: BriefAnalysis,
    preview: ReplyMergePreview
  ) => void;
}

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

function summarizeMaskCounts(text: string): { total: number; label: string } {
  if (!text.trim()) return { total: 0, label: "0 PII" };
  const counts = { EMAIL: 0, PHONE: 0, URL: 0 };
  for (const r of maskPII(text).replacements) {
    counts[r.type] += 1;
  }
  const total = counts.EMAIL + counts.PHONE + counts.URL;
  if (total === 0) return { total: 0, label: "0 PII" };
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
  return { total, label: `${parts.join(", ")} masked locally` };
}

export function MergeReplyDrawer({
  open,
  onOpenChange,
  currentAnalysis,
  forceFallback,
  customApiKey,
  onApplyMerge,
}: MergeReplyDrawerProps) {
  const [replyText, setReplyText] = React.useState("");
  const [step, setStep] = React.useState<"input" | "preview">("input");
  const [isAnalyzing, setIsAnalyzing] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [cachedReplyAnalysis, setCachedReplyAnalysis] =
    React.useState<BriefAnalysis | null>(null);
  const [fallbackReason, setFallbackReason] = React.useState<
    string | undefined
  >(undefined);
  const [unlockFields, setUnlockFields] = React.useState<FieldId[]>([]);
  const [preview, setPreview] = React.useState<ReplyMergePreview | null>(null);

  const nextMessageNumber = (currentAnalysis.messages?.length ?? 1) + 1;
  const nextMessageId = `M${nextMessageNumber}`;

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isAnalyzing) {
        onOpenChange(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, isAnalyzing, onOpenChange]);

  const parsedThread = React.useMemo(
    () => parseMessageThread(replyText),
    [replyText]
  );
  const effectiveMaxChars = parsedThread.isThread
    ? MAX_THREAD_CHARS
    : MAX_REQUEST_CHARS;
  const isOverLimit = replyText.length > effectiveMaxChars;
  const maskSummary = React.useMemo(
    () => summarizeMaskCounts(replyText),
    [replyText]
  );

  const handleClose = () => {
    if (isAnalyzing) return;
    onOpenChange(false);
  };

  const handleResetAndClose = () => {
    setReplyText("");
    setStep("input");
    setErrorMsg(null);
    setCachedReplyAnalysis(null);
    setPreview(null);
    setUnlockFields([]);
    setFallbackReason(undefined);
    onOpenChange(false);
  };

  const handleLoadSampleReply = () => {
    const sample = getSampleClientReply(currentAnalysis.originalText);
    setReplyText(sample.text);
    setErrorMsg(null);
    setStep("input");
    setCachedReplyAnalysis(null);
    setPreview(null);
    setUnlockFields([]);
  };

  const handlePreviewDiff = async () => {
    const quality = detectNonProjectInput(replyText);
    if (quality.rejected) {
      setErrorMsg(
        quality.reason ?? "Enter a valid client reply before previewing diff."
      );
      return;
    }
    if (isOverLimit) {
      setErrorMsg(
        `Reply exceeds the ${effectiveMaxChars.toLocaleString()}-character limit.`
      );
      return;
    }

    setErrorMsg(null);
    setIsAnalyzing(true);
    try {
      const res = await analyzeClientReply(replyText, currentAnalysis, {
        forceFallback,
        customApiKey,
      });
      setCachedReplyAnalysis(res.replyAnalysis);
      setUnlockFields([]);
      setPreview(res.preview);
      setFallbackReason(res.fallbackReason);
      setStep("preview");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to analyze client reply."
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleToggleUnlockField = (fieldId: FieldId) => {
    if (!cachedReplyAnalysis) return;
    const nextUnlock = unlockFields.includes(fieldId)
      ? unlockFields.filter((f) => f !== fieldId)
      : [...unlockFields, fieldId];
    setUnlockFields(nextUnlock);
    setPreview(
      computeReplyMergePreview(currentAnalysis, cachedReplyAnalysis, {
        unlockFields: nextUnlock,
      })
    );
  };

  const handleApply = () => {
    if (!cachedReplyAnalysis || !preview) return;
    onApplyMerge(cachedReplyAnalysis, preview);
    handleResetAndClose();
  };

  const visibleDiffs = React.useMemo(() => {
    if (!preview) return [];
    return preview.diffs.filter(
      (d) => d.action !== "unchanged" || unlockFields.includes(d.fieldId)
    );
  }, [preview, unlockFields]);

  const hasApplicableChanges = React.useMemo(() => {
    if (!preview) return false;
    return preview.diffs.some(
      (d) => d.action !== "unchanged" && d.action !== "locked"
    );
  }, [preview]);

  return (
    <AnimatePresence>
      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="merge-reply-drawer-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={handleClose}
            className="fixed inset-0 bg-black/45 backdrop-blur-[1px]"
          />

          <motion.div
            initial={{ opacity: 0, transform: "translateY(10px) scale(0.99)" }}
            animate={{ opacity: 1, transform: "translateY(0px) scale(1)" }}
            exit={{ opacity: 0, transform: "translateY(8px) scale(0.99)" }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className="paper-card relative z-10 flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-border/80 bg-[#FAF8F4] px-5 py-3.5 dark:bg-secondary/75">
              <div className="flex flex-wrap items-center gap-2">
                <MessageSquarePlus className="size-4 text-brand" />
                <h2
                  id="merge-reply-drawer-title"
                  className="font-serif text-base font-semibold text-foreground sm:text-lg"
                >
                  {step === "input"
                    ? `Add Client Reply (${nextMessageId})`
                    : `Review Merge Diff (${preview?.nextMessageId ?? nextMessageId})`}
                </h2>
                <span className="rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                  {forceFallback ? "Offline Fallback" : "Hybrid AI + Guards"}
                </span>
              </div>

              <button
                type="button"
                onClick={handleClose}
                disabled={isAnalyzing}
                aria-label="Close Add Client Reply drawer"
                className="rounded-full p-1 text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4">
              {step === "input" ? (
                <div className="flex flex-col gap-3.5">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Paste a follow-up client email, WhatsApp reply, or DM
                    answering open brief questions. BriefReady masks PII locally,
                    verifies every new quote word-for-word against this reply,
                    and protects your manual edits by default.
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isAnalyzing}
                      onClick={handleLoadSampleReply}
                      className="tactile-press h-7 gap-1.5 rounded-full border-border bg-secondary/60 px-3 text-[11px] font-medium text-foreground shadow-none hover:bg-secondary"
                    >
                      <Sparkles className="size-3 text-brand" />
                      Load Sample Client Reply
                    </Button>

                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        isOverLimit
                          ? "font-semibold text-destructive"
                          : "text-muted-foreground"
                      }`}
                    >
                      {replyText.length.toLocaleString()} /{" "}
                      {effectiveMaxChars.toLocaleString()}
                    </span>
                  </div>

                  <textarea
                    value={replyText}
                    onChange={(e) => {
                      const next = e.target.value;
                      setReplyText(next);
                      if (errorMsg) {
                        const q = next.trim()
                          ? detectNonProjectInput(next)
                          : { rejected: false };
                        if (!q.rejected && next.length <= effectiveMaxChars) {
                          setErrorMsg(null);
                        }
                      }
                    }}
                    rows={6}
                    disabled={isAnalyzing}
                    placeholder="Paste client reply here (e.g., 2 rounds of revisions, 30 days of post-launch bug support, launch deadline 2026-05-15...)"
                    aria-label="Client follow-up reply"
                    className="min-h-[150px] w-full resize-y rounded-xl border border-border bg-background/60 px-4 py-3 font-sans text-sm leading-relaxed text-foreground placeholder:text-xs placeholder:text-muted-foreground/80 focus:outline-none focus:ring-2 focus:ring-ring/25"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-[#2B7A58]/25 bg-[#2B7A58]/8 px-3 py-1 text-[11px] font-medium text-foreground dark:border-[#59C39F]/30 dark:bg-[#59C39F]/12">
                      <Lock className="size-3 shrink-0 text-[#2B7A58] dark:text-[#59C39F]" />
                      <span>{maskSummary.label}</span>
                    </div>
                  </div>

                  {errorMsg ? (
                    <div
                      role="status"
                      className="flex items-start gap-2 rounded-xl border border-[#9E6118]/35 bg-[#F4E9D8]/70 px-3.5 py-2.5 text-xs text-[#73430B] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/14 dark:text-[#E9BE82]"
                    >
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                      <span>{errorMsg}</span>
                    </div>
                  ) : null}
                </div>
              ) : preview && cachedReplyAnalysis ? (
                <div className="flex flex-col gap-4">
                  {/* Readiness & Counts Summary Strip */}
                  <div className="flex flex-col gap-2 rounded-xl border border-border bg-[#FAF8F4] p-3.5 dark:bg-secondary/65">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="font-mono text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                          Readiness
                        </span>
                        <span className="font-serif text-xl font-semibold text-foreground tabular-nums">
                          {preview.beforeReadiness}% -&gt;{" "}
                          {preview.afterReadiness}%
                        </span>
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            preview.deltaPercent > 0
                              ? "text-[#2B7A58] dark:text-[#59C39F]"
                              : "text-muted-foreground"
                          }`}
                        >
                          ({preview.deltaPercent >= 0 ? "+" : ""}
                          {preview.deltaPercent}%,{" "}
                          {preview.deltaPoints >= 0 ? "+" : ""}
                          {preview.deltaPoints} pts)
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                        <span className="rounded-full border border-[#2B7A58]/30 bg-[#2B7A58]/10 px-2.5 py-0.5 text-[#226247] dark:border-[#59C39F]/35 dark:bg-[#59C39F]/16 dark:text-[#78D7B6]">
                          {preview.newlyConfirmedItemIds.length} newly confirmed
                        </span>
                        <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-muted-foreground">
                          {preview.retiredQuestions.length} retired question
                          {preview.retiredQuestions.length === 1 ? "" : "s"}
                        </span>
                      </div>
                    </div>

                    {fallbackReason ? (
                      <p className="text-[11px] text-[#8F5512] dark:text-[#E0A055]">
                        Reply analyzed via local fallback ({fallbackReason})
                      </p>
                    ) : null}
                  </div>

                  {/* Per-field Merge Diff Rows */}
                  {visibleDiffs.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                      No new scope changes detected in this reply.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      <div className="font-mono text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                        Field Changes ({visibleDiffs.length})
                      </div>
                      {visibleDiffs.map((diff) => {
                        const meta = FIELD_META_BY_ID[diff.fieldId];
                        const isUnlocked = unlockFields.includes(diff.fieldId);
                        const beforeDisplay =
                          STATUS_DISPLAY[diff.beforeStatus];
                        const afterDisplay = STATUS_DISPLAY[diff.afterStatus];
                        const canToggleUnlock =
                          Boolean(diff.lockedByUserEdit) || isUnlocked;

                        return (
                          <div
                            key={diff.fieldId}
                            className="flex flex-col gap-2 rounded-xl border border-border bg-background/70 p-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-foreground">
                                  {meta.label}
                                </span>
                                <StatusTag display={beforeDisplay} />
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  -&gt;
                                </span>
                                <StatusTag display={afterDisplay} />
                              </div>

                              {diff.lockedByUserEdit ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-[#9E6118]/35 bg-[#F4E9D8] px-2 py-0.5 font-mono text-[10px] font-medium text-[#8F5512] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/18 dark:text-[#E0A055]">
                                  <Lock className="size-3" />
                                  Protected by your manual edit
                                </span>
                              ) : isUnlocked ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-brand/35 bg-brand/10 px-2 py-0.5 font-mono text-[10px] font-medium text-brand">
                                  <Unlock className="size-3" />
                                  Override enabled
                                </span>
                              ) : (
                                <span className="font-mono text-[10px] text-muted-foreground uppercase">
                                  {diff.action ?? "updated"}
                                </span>
                              )}
                            </div>

                            {diff.afterValue ? (
                              <div className="rounded-lg border border-border/70 bg-card/85 px-2.5 py-1.5 font-mono text-[11px] text-foreground">
                                {diff.sourceMessageId}: &quot;{diff.afterValue}&quot;
                              </div>
                            ) : null}

                            {canToggleUnlock ? (
                              <label className="inline-flex cursor-pointer items-center gap-2 self-start text-[11px] text-muted-foreground hover:text-foreground">
                                <input
                                  type="checkbox"
                                  checked={isUnlocked}
                                  onChange={() =>
                                    handleToggleUnlockField(diff.fieldId)
                                  }
                                  className="size-3.5 accent-brand"
                                />
                                <span>Override my edit</span>
                              </label>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Auto-Retired Questions */}
                  {preview.retiredQuestions.length > 0 ? (
                    <div className="flex flex-col gap-1.5 rounded-xl border border-[#2B7A58]/25 bg-[#2B7A58]/6 p-3 dark:border-[#59C39F]/30 dark:bg-[#59C39F]/10">
                      <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold tracking-wider text-[#226247] uppercase dark:text-[#78D7B6]">
                        <ShieldCheck className="size-3.5" />
                        Questions to Auto-Retire (
                        {preview.retiredQuestions.length})
                      </div>
                      <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                        {preview.retiredQuestions.map((q) => (
                          <li key={q.id} className="line-through">
                            <span className="font-mono text-[10px] uppercase">
                              [{FIELD_META_BY_ID[q.fieldId].label}]
                            </span>{" "}
                            {q.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 bg-[#FAF8F4] px-5 py-3 dark:bg-secondary/75">
              {step === "input" ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isAnalyzing}
                    onClick={handleClose}
                    className="h-8 rounded-full px-3 text-xs text-muted-foreground"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={isAnalyzing || !replyText.trim() || isOverLimit}
                    onClick={() => void handlePreviewDiff()}
                    className="tactile-press h-8 gap-1.5 rounded-full bg-brand px-4 text-xs font-semibold text-brand-foreground shadow-xs hover:brightness-110"
                  >
                    {isAnalyzing ? (
                      <>
                        <RefreshCw className="size-3.5 animate-spin" />
                        Analyzing reply...
                      </>
                    ) : (
                      <>
                        Preview Merge Diff
                        <ArrowRight className="size-3.5" />
                      </>
                    )}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setStep("input")}
                    className="tactile-press h-8 rounded-full border-border bg-card px-3.5 text-xs shadow-none hover:bg-secondary"
                  >
                    Cancel / Edit Reply
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!hasApplicableChanges && (preview?.lockedFieldIds.length ?? 0) === 0}
                    onClick={handleApply}
                    className="tactile-press h-8 gap-1.5 rounded-full bg-brand px-4 text-xs font-semibold text-brand-foreground shadow-xs hover:brightness-110"
                  >
                    <Check className="size-3.5" />
                    Apply to Brief
                  </Button>
                </>
              )}
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
