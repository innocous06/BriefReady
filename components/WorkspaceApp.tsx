"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  CheckCheck,
  ChevronDown,
  MessageSquarePlus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import {
  BriefAnalysisSchema,
  FIELD_IDS,
  type BriefAnalysis,
  type SourceRole,
  type VerifiedItem,
} from "@/lib/types/brief";
import { collectAuditableItems } from "@/lib/engine/auditor";
import {
  analyzeRequest,
  runAuditorPassClient,
} from "@/lib/engine/analyzeClient";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";
import {
  filterQuestionsByScope,
  getDeliverableItems,
} from "@/lib/engine/exportFormat";
import { FIELD_META_BY_ID } from "@/lib/rules/schema";
import {
  briefReducer,
  countCleanFallbackHits,
  initialWorkspaceState,
  type WorkspaceTab,
} from "@/lib/engine/reducer";
import { ReadinessBadge } from "@/components/ReadinessBadge";
import {
  RequestInput,
  RequestInputCollapsedBar,
} from "@/components/RequestInput";
import { RedlinerDocument } from "@/components/RedlinerDocument";
import {
  BriefAuditTab,
  BriefAuditToolbar,
  DeliverablesChecklistTab,
  DeliverablesToolbar,
  type BriefStatusFilter,
} from "@/components/BriefPanel";
import { QuestionsPanel, QuestionsToolbar } from "@/components/QuestionsPanel";
import { ClipboardModal } from "@/components/ClipboardModal";
import { MergeReplyDrawer } from "@/components/MergeReplyDrawer";
import type { ReplyMergePreview } from "@/lib/engine/replyMerge";
import { useBriefReadyTheme } from "@/lib/theme";
import { Button } from "@/components/ui/button";

const DRAFT_STORAGE_KEY = "briefready_draft_v1";
const PENDING_INTAKE_KEY = "briefready_pending_intake";
const SESSION_KEY_STORAGE_KEY = "briefready_session_api_key";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

interface StoredDraft {
  inputText: string;
  priorContext?: string;
  forceFallback?: boolean;
  fallbackReason?: string;
  analysis?: unknown;
}

interface PendingIntake {
  text?: string;
  projectType?: string;
  autoAnalyze?: boolean;
  forceFallback?: boolean;
}

function formatFallbackReason(reason?: string): string {
  if (!reason) return "AI service temporarily unavailable";
  switch (reason) {
    case "rate_limited":
      return "Upstream AI rate limit reached";
    case "ai_unavailable":
    case "AI service unreachable":
      return "AI service temporarily unavailable";
    case "AI request timed out":
      return "AI request timed out";
    case "invalid_ai_output":
      return "AI response failed schema validation";
    case "empty_ai_output":
      return "AI returned an empty extraction for concrete scope signals";
    case "invalid_api_key":
      return "Gemini API key was rejected (check or reset key)";
    default:
      return reason;
  }
}

function LiveScanProgressBar({
  forceFallback,
}: {
  forceFallback: boolean;
}) {
  const [step, setStep] = React.useState(0);

  React.useEffect(() => {
    const t1 = window.setTimeout(() => setStep(1), 160);
    const t2 = window.setTimeout(() => setStep(2), 420);
    const t3 = window.setTimeout(() => setStep(3), 1200);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, []);

  const steps = [
    "1. Local PII Mask",
    "2. Evidence Scan",
    forceFallback ? "3. Local Rules" : "3. Hybrid Extraction",
    "4. Verbatim & Safety Guards",
  ];

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print overflow-hidden rounded-2xl border border-border bg-card"
    >
      <div className="relative h-[1px] w-full overflow-hidden bg-[#9E6118]/20 dark:bg-[#E0A055]/20">
        <div className="animate-scan-sweep h-full w-1/3 bg-[#9E6118] dark:bg-[#E0A055]" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {steps.map((label, idx) => {
            const done = idx < step;
            const active = idx === step;
            return (
              <React.Fragment key={label}>
                <span
                  className={`inline-flex items-center gap-1 font-mono ${
                    active
                      ? "font-semibold text-[#9E6118] dark:text-[#E0A055]"
                      : done
                      ? "text-[#2B7A58] dark:text-[#59C39F]"
                      : "text-muted-foreground"
                  }`}
                >
                  {done ? <Check className="size-3" /> : null}
                  <span>{label}</span>
                </span>
                {idx < steps.length - 1 ? (
                  <span aria-hidden="true" className="text-muted-foreground/60">
                    -&gt;
                  </span>
                ) : null}
              </React.Fragment>
            );
          })}
        </div>
        <span className="font-mono text-[10px] text-muted-foreground">
          {forceFallback ? "Local engine" : "Masking PII & checking quotes"}
        </span>
      </div>
    </div>
  );
}

function useElementHeight(
  ref: React.RefObject<HTMLElement | null>,
  active = true,
  fallbackHeight = 52
): number {
  const [height, setHeight] = React.useState(fallbackHeight);

  React.useEffect(() => {
    if (!active) return;
    const update = () => {
      const next = ref.current?.offsetHeight;
      if (typeof next === "number" && next > 0) {
        setHeight((prev) => (prev === next ? prev : next));
      }
    };
    const rafId = window.requestAnimationFrame(update);
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (ro && ref.current) {
      ro.observe(ref.current);
    }
    window.addEventListener("resize", update);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [ref, active]);

  return height;
}

type InputUiMode = "collapsed_at_top" | "auto_expanded" | "manual_expanded";

export function WorkspaceApp() {
  const [state, dispatch] = React.useReducer(
    briefReducer,
    initialWorkspaceState
  );
  const [inputText, setInputText] = React.useState("");
  const [priorContext, setPriorContext] = React.useState("");
  const [projectType, setProjectType] = React.useState<string | null>(null);
  const [inputUiMode, setInputUiMode] =
    React.useState<InputUiMode>("auto_expanded");
  const [skipHeightAnim, setSkipHeightAnim] = React.useState(false);
  const [forceFallback, setForceFallback] = React.useState(false);
  const [customApiKey, setCustomApiKey] = React.useState("");
  const [isLoading, setIsLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [inspectMaskedPulse, setInspectMaskedPulse] = React.useState(0);
  const [statusFilter, setStatusFilter] =
    React.useState<BriefStatusFilter>("all");
  const [hoveredItemId, setHoveredItemId] = React.useState<string | null>(null);
  const [showAuditorDiff, setShowAuditorDiff] = React.useState(false);
  const [mergeDrawerOpen, setMergeDrawerOpen] = React.useState(false);
  const [hydrated, setHydrated] = React.useState(false);

  const headerRef = React.useRef<HTMLElement>(null);
  const expandedSlotRef = React.useRef<HTMLDivElement>(null);
  const collapsedBarRef = React.useRef<HTMLDivElement>(null);
  const workspaceContentRef = React.useRef<HTMLDivElement>(null);
  const pendingAnchorTopRef = React.useRef<number | null>(null);
  const auditGenRef = React.useRef(0);
  const auditAbortRef = React.useRef<AbortController | null>(null);
  const headerHeight = useElementHeight(headerRef, true, 52);

  const { isDark, toggleTheme: handleToggleTheme } = useBriefReadyTheme();

  const handleSaveCustomApiKey = (nextKey: string) => {
    const trimmed = nextKey.trim();
    setCustomApiKey(trimmed);
    try {
      if (trimmed) {
        sessionStorage.setItem(SESSION_KEY_STORAGE_KEY, trimmed);
        toast.success("Custom session API key saved");
      } else {
        sessionStorage.removeItem(SESSION_KEY_STORAGE_KEY);
      }
    } catch {
      // Ignore restricted sessionStorage errors
    }
  };

  const handleClearCustomApiKey = () => {
    setCustomApiKey("");
    try {
      sessionStorage.removeItem(SESSION_KEY_STORAGE_KEY);
      toast.success("Switched back to default key");
    } catch {
      // Ignore restricted sessionStorage errors
    }
  };

  const triggerAuditorPass = React.useCallback(
    async (
      pass1Analysis: BriefAnalysis,
      useOffline: boolean,
      keyOverride?: string,
      targetOpts?: {
        targetItemIds?: readonly string[];
        maskedTextOverride?: string;
        sourceTextOverride?: string;
      }
    ) => {
      const allAuditable = collectAuditableItems(pass1Analysis);
      const auditable = targetOpts?.targetItemIds
        ? allAuditable.filter((i) => targetOpts.targetItemIds!.includes(i.id))
        : allAuditable;
      const targetSource = useOffline ? "local" : "hybrid";
      if (auditable.length === 0) {
        if (!targetOpts?.targetItemIds) {
          dispatch({
            type: "SET_AUDITOR_STATUS",
            status: "skipped",
            source: targetSource,
          });
        }
        return;
      }

      const gen = auditGenRef.current;
      auditAbortRef.current?.abort();
      const controller = new AbortController();
      auditAbortRef.current = controller;

      dispatch({
        type: "SET_AUDITOR_STATUS",
        status: "running",
        source: targetSource,
      });

      try {
        const auditRes = await runAuditorPassClient(pass1Analysis, {
          forceFallback: useOffline,
          customApiKey: keyOverride || undefined,
          signal: controller.signal,
          targetItemIds: targetOpts?.targetItemIds,
          maskedTextOverride: targetOpts?.maskedTextOverride,
          sourceTextOverride: targetOpts?.sourceTextOverride,
        });
        if (gen !== auditGenRef.current || controller.signal.aborted) {
          return;
        }
        dispatch({
          type: "APPLY_AUDITOR_VERDICTS",
          verdicts: auditRes.verdicts,
          source: auditRes.source,
          backend: auditRes.backend,
          status: auditRes.status,
          durationMs: auditRes.durationMs,
          notice: auditRes.notice,
        });
      } catch (err) {
        if (controller.signal.aborted || gen !== auditGenRef.current) {
          return;
        }
        dispatch({
          type: "SET_AUDITOR_STATUS",
          status: "skipped",
          source: targetSource,
          notice:
            err instanceof Error ? err.message : "Auditor pass did not complete",
        });
      }
    },
    []
  );

  const runAnalysis = React.useCallback(
    async (
      textToAnalyze: string,
      fallbackOverride?: boolean,
      priorOverride?: string,
      sessionKeyOverride?: string,
      speakerRoleOverrides?: Readonly<Record<string, SourceRole>>
    ) => {
      const quality = detectNonProjectInput(textToAnalyze);
      if (quality.rejected) {
        setErrorMessage(
          quality.reason ?? "Enter a valid project request before analyzing."
        );
        return;
      }

      auditGenRef.current += 1;
      auditAbortRef.current?.abort();
      auditAbortRef.current = null;
      setShowAuditorDiff(false);
      setErrorMessage(null);
      setIsLoading(true);
      try {
        const effectiveFallback = fallbackOverride ?? forceFallback;
        const effectiveKey =
          sessionKeyOverride !== undefined ? sessionKeyOverride : customApiKey;
        const result = await analyzeRequest(textToAnalyze, {
          forceFallback: effectiveFallback,
          priorContext: priorOverride ?? priorContext,
          customApiKey: effectiveKey || undefined,
          speakerRoleOverrides,
        });
        dispatch({
          type: "SET_ANALYSIS",
          analysis: result.analysis,
          fallbackReason: result.fallbackReason,
        });
        setStatusFilter("all");
        setHoveredItemId(null);
        setInputUiMode("collapsed_at_top");
        window.scrollTo({ top: 0 });
        toast.success(
          result.analysis.mode === "hybrid"
            ? "Analyzed with Hybrid AI + Guards"
            : "Analyzed locally via Rule-Only Fallback"
        );
        const pass2Offline =
          effectiveFallback || result.analysis.mode === "fallback";
        void triggerAuditorPass(result.analysis, pass2Offline, effectiveKey);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to analyze request."
        );
      } finally {
        setIsLoading(false);
      }
    },
    [customApiKey, forceFallback, priorContext, triggerAuditorPass]
  );

  const handleApplyReplyMerge = React.useCallback(
    (replyAnalysis: BriefAnalysis, preview: ReplyMergePreview) => {
      auditGenRef.current += 1;
      auditAbortRef.current?.abort();
      auditAbortRef.current = null;
      setShowAuditorDiff(false);

      dispatch({
        type: "APPLY_REPLY_MERGE",
        mergedAnalysis: preview.mergedAnalysis,
        retiredQuestionIds: preview.retiredQuestions.map((q) => q.id),
        focusItemId: preview.newlyConfirmedItemIds[0] ?? null,
      });

      toast.success(
        `Merged ${preview.nextMessageId} (${preview.beforeReadiness}% -> ${preview.afterReadiness}% Readiness)`
      );

      if (preview.newlyConfirmedItemIds.length > 0) {
        const pass2Offline =
          forceFallback || replyAnalysis.mode === "fallback";
        void triggerAuditorPass(
          preview.mergedAnalysis,
          pass2Offline,
          customApiKey,
          {
            targetItemIds: preview.newlyConfirmedItemIds,
            maskedTextOverride: replyAnalysis.maskedText,
            sourceTextOverride: replyAnalysis.originalText,
          }
        );
      }
    },
    [customApiKey, forceFallback, triggerAuditorPass]
  );

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      let restoredKey = "";
      try {
        const savedSessionKey = sessionStorage.getItem(SESSION_KEY_STORAGE_KEY);
        if (savedSessionKey) {
          restoredKey = savedSessionKey;
          setCustomApiKey(savedSessionKey);
        }
      } catch {
        // Ignore restricted sessionStorage errors
      }

      let savedForceFallback = false;
      let parsedDraft: StoredDraft | null = null;
      try {
        const rawDraft = localStorage.getItem(DRAFT_STORAGE_KEY);
        if (rawDraft) {
          parsedDraft = JSON.parse(rawDraft) as StoredDraft;
          if (typeof parsedDraft.forceFallback === "boolean") {
            savedForceFallback = parsedDraft.forceFallback;
            setForceFallback(parsedDraft.forceFallback);
          }
        }
      } catch {
        // Ignore malformed localStorage drafts
      }

      let consumedPending = false;
      try {
        const rawPending = sessionStorage.getItem(PENDING_INTAKE_KEY);
        if (rawPending) {
          sessionStorage.removeItem(PENDING_INTAKE_KEY);
          const pending = JSON.parse(rawPending) as PendingIntake;
          if (typeof pending.text === "string" && pending.text.trim()) {
            consumedPending = true;
            setInputText(pending.text);
            const effectiveFallback =
              typeof pending.forceFallback === "boolean"
                ? pending.forceFallback
                : savedForceFallback;
            if (typeof pending.forceFallback === "boolean") {
              setForceFallback(pending.forceFallback);
            }
            if (typeof pending.projectType === "string" && pending.projectType.trim()) {
              setProjectType(pending.projectType.trim());
            }
            if (pending.autoAnalyze) {
              setInputUiMode("collapsed_at_top");
              void runAnalysis(pending.text, effectiveFallback, "", restoredKey);
            }
          }
        }
      } catch {
        // Ignore malformed pending intake payload
      }

      if (!consumedPending && parsedDraft) {
        try {
          if (typeof parsedDraft.inputText === "string") {
            setInputText(parsedDraft.inputText);
          }
          if (typeof parsedDraft.priorContext === "string") {
            setPriorContext(parsedDraft.priorContext);
          }
          if (parsedDraft.analysis) {
            const validated = BriefAnalysisSchema.safeParse(parsedDraft.analysis);
            if (validated.success) {
              const restored =
                validated.data.auditor?.status === "running"
                  ? { ...validated.data, auditor: undefined }
                  : validated.data;
              dispatch({
                type: "SET_ANALYSIS",
                analysis: restored,
                fallbackReason: parsedDraft.fallbackReason,
              });
              setInputUiMode("collapsed_at_top");
              if (validated.data.auditor?.status === "running") {
                const useOffline =
                  savedForceFallback || restored.mode === "fallback";
                void triggerAuditorPass(restored, useOffline, restoredKey);
              }
            }
          }
        } catch {
          // Ignore malformed localStorage drafts
        }
      }

      setHydrated(true);
    }, 0);
    return () => window.clearTimeout(timer);
    // Intentionally runs once on mount; runAnalysis updates cleanly when keys change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      const payload: StoredDraft = {
        inputText,
        priorContext,
        forceFallback,
        fallbackReason: state.fallbackReason,
        analysis: state.analysis ?? undefined,
      };
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }, [
    hydrated,
    inputText,
    priorContext,
    forceFallback,
    state.analysis,
    state.fallbackReason,
  ]);

  const getSpeakerRoleOverrides = ():
    | Readonly<Record<string, SourceRole>>
    | undefined => {
    const thread = state.analysis?.thread;
    if (!thread?.isThread) return undefined;
    const overrides: Record<string, SourceRole> = {};
    for (const sp of thread.speakers) {
      overrides[sp.name] = sp.role;
    }
    return overrides;
  };

  const handleToggleFallback = (checked: boolean) => {
    setForceFallback(checked);
    const activeText = state.analysis?.originalText || inputText;
    if (state.analysis && activeText.trim()) {
      void runAnalysis(
        activeText,
        checked,
        undefined,
        undefined,
        getSpeakerRoleOverrides()
      );
    }
  };

  const handleClear = () => {
    auditGenRef.current += 1;
    auditAbortRef.current?.abort();
    auditAbortRef.current = null;
    setShowAuditorDiff(false);
    setInputText("");
    setPriorContext("");
    setProjectType(null);
    setErrorMessage(null);
    setInspectMaskedPulse(0);
    setStatusFilter("all");
    setHoveredItemId(null);
    setInputUiMode("auto_expanded");
    dispatch({ type: "CLEAR_ANALYSIS" });
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  const handleInspectMaskedFromInput = () => {
    setInspectMaskedPulse((prev) => prev + 1);
  };

  const hasAnalysis = Boolean(state.analysis);
  const showExpandedBox = !hasAnalysis || inputUiMode !== "collapsed_at_top";
  const showCollapsedSticky = hasAnalysis && !showExpandedBox;
  const collapsedBarHeight = useElementHeight(
    collapsedBarRef,
    showCollapsedSticky,
    54
  );
  const stickyDockTop = showCollapsedSticky
    ? headerHeight + collapsedBarHeight
    : headerHeight;

  // Synchronously preserve viewport scroll position on off-screen auto-collapse before paint
  React.useLayoutEffect(() => {
    const preTop = pendingAnchorTopRef.current;
    if (preTop === null) return;
    pendingAnchorTopRef.current = null;
    const anchor = workspaceContentRef.current;
    if (!anchor) {
      setSkipHeightAnim(false);
      return;
    }
    const postTop = anchor.getBoundingClientRect().top;
    const delta = postTop - preTop;
    if (Math.abs(delta) > 0.5) {
      window.scrollBy({ top: delta, behavior: "instant" });
    }
    const raf = window.requestAnimationFrame(() => setSkipHeightAnim(false));
    return () => window.cancelAnimationFrame(raf);
  }, [inputUiMode]);

  // Auto-collapse expanded raw input when scrolling down past it (unless manually opened)
  React.useEffect(() => {
    if (!hasAnalysis || inputUiMode !== "auto_expanded") return;
    let lastY = window.scrollY;

    const onScroll = () => {
      const currentY = window.scrollY;
      const scrollingDown = currentY > lastY;
      lastY = currentY;
      if (!scrollingDown) return;

      const el = expandedSlotRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.bottom <= headerHeight + 8) {
        pendingAnchorTopRef.current =
          workspaceContentRef.current?.getBoundingClientRect().top ?? null;
        setSkipHeightAnim(true);
        setInputUiMode("collapsed_at_top");
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [hasAnalysis, inputUiMode, headerHeight]);

  // Auto-expand collapsed raw input when continuing to scroll upward at the top of the page
  React.useEffect(() => {
    if (!hasAnalysis || inputUiMode !== "collapsed_at_top") return;

    let upAccum = 0;
    let resetTimer: number | null = null;
    let touchStartY: number | null = null;

    const expandInput = () => {
      upAccum = 0;
      setSkipHeightAnim(false);
      setInputUiMode("auto_expanded");
    };

    const onWheel = (e: WheelEvent) => {
      if (window.scrollY > 4) {
        upAccum = 0;
        return;
      }
      if (e.deltaY < 0) {
        upAccum += -e.deltaY;
        if (resetTimer !== null) window.clearTimeout(resetTimer);
        resetTimer = window.setTimeout(() => {
          upAccum = 0;
        }, 350);
        if (upAccum >= 18) {
          expandInput();
        }
      } else if (e.deltaY > 0) {
        upAccum = 0;
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      touchStartY = window.scrollY <= 4 ? (e.touches[0]?.clientY ?? null) : null;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (touchStartY === null || window.scrollY > 4) return;
      const currentY = e.touches[0]?.clientY;
      if (typeof currentY === "number" && currentY - touchStartY >= 32) {
        touchStartY = null;
        expandInput();
      }
    };

    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    return () => {
      if (resetTimer !== null) window.clearTimeout(resetTimer);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
    };
  }, [hasAnalysis, inputUiMode]);

  const handleManualEditRequest = () => {
    setSkipHeightAnim(false);
    setInputUiMode("manual_expanded");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleManualCollapse = () => {
    setSkipHeightAnim(false);
    setInputUiMode("collapsed_at_top");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleToggleHeaderInput = () => {
    if (!state.analysis) return;
    if (showExpandedBox) {
      handleManualCollapse();
    } else {
      handleManualEditRequest();
    }
  };

  const handleResetDraft = () => {
    setPriorContext("");
    if (inputText.trim()) {
      void runAnalysis(inputText, undefined, "");
    } else {
      handleClear();
    }
  };

  const deliverablesCount = state.analysis
    ? getDeliverableItems(state.analysis).length
    : 0;
  const cleanFallbackCount =
    state.analysis?.mode === "fallback"
      ? countCleanFallbackHits(state.analysis)
      : 0;
  const selectedQuestionsCount = state.analysis
    ? filterQuestionsByScope(
        state.analysis.questions,
        state.questionScope
      ).filter((q) => q.selected).length
    : 0;

  const statusSummary = React.useMemo(() => {
    if (!state.analysis) {
      return { confirmed: 0, unclear: 0, missing: 0, na: 0 };
    }
    let confirmed = 0;
    let unclear = 0;
    let missing = 0;
    let na = 0;
    for (const fId of FIELD_IDS) {
      const s = state.analysis.fields[fId]?.status;
      if (s === "confirmed") confirmed += 1;
      else if (
        s === "unclear" ||
        s === "detected_needs_review" ||
        s === "contradiction"
      )
        unclear += 1;
      else if (s === "na") na += 1;
      else missing += 1;
    }
    return { confirmed, unclear, missing, na };
  }, [state.analysis]);

  const auditorDowngradedItems = React.useMemo<VerifiedItem[]>(() => {
    if (!state.analysis) return [];
    const list: VerifiedItem[] = [];
    for (const fId of FIELD_IDS) {
      const items = state.analysis.fields[fId]?.items ?? [];
      for (const item of items) {
        if (item.auditorVerdict === "downgrade") {
          list.push(item);
        }
      }
    }
    return list;
  }, [state.analysis]);

  const auditorSummary = state.analysis?.auditor;
  const latestMergeEntry =
    state.analysis?.mergeHistory && state.analysis.mergeHistory.length > 0
      ? state.analysis.mergeHistory[state.analysis.mergeHistory.length - 1]
      : null;

  const handleJumpFromAuditDiff = (itemId: string) => {
    dispatch({ type: "SET_ACTIVE_ITEM", itemId });
  };

  const handleFilterClick = (target: Exclude<BriefStatusFilter, "all">) => {
    dispatch({ type: "SET_ACTIVE_TAB", tab: "brief" });
    setStatusFilter((prev) => (prev === target ? "all" : target));
  };

  return (
    <div className="flex min-h-screen flex-col text-foreground">
      <ReadinessBadge
        headerRef={headerRef}
        analysis={state.analysis}
        fallbackReason={state.fallbackReason}
        forceFallback={forceFallback}
        onToggleFallback={handleToggleFallback}
        customApiKey={customApiKey}
        onSaveCustomApiKey={handleSaveCustomApiKey}
        onClearCustomApiKey={handleClearCustomApiKey}
        isDark={isDark}
        onToggleTheme={handleToggleTheme}
        onPasteNew={handleToggleHeaderInput}
        isInputExpanded={showExpandedBox}
      />

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-4 pt-3 pb-10 sm:px-6 xl:max-w-[1360px]">
        {/* Sticky Collapsed Quote Strip (stays visible below top navbar when scrolled) */}
        {showCollapsedSticky ? (
          <motion.div
            key="sticky-collapsed-bar"
            ref={collapsedBarRef}
            initial={skipHeightAnim ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={
              skipHeightAnim
                ? { duration: 0 }
                : { duration: 0.26, ease: EASE_OUT }
            }
            className="no-print sticky z-[25] -mx-2 mb-4 bg-background px-2 pt-1 pb-2"
            style={{ top: headerHeight }}
          >
            <RequestInputCollapsedBar
              value={inputText}
              priorContext={priorContext}
              isLoading={isLoading}
              onEdit={handleManualEditRequest}
              onClear={handleClear}
              onInspectMasked={handleInspectMaskedFromInput}
            />
          </motion.div>
        ) : null}

        {/* Smooth Accordion Raw Input Card */}
        <motion.div
          ref={expandedSlotRef}
          initial={false}
          animate={
            showExpandedBox
              ? { height: "auto", opacity: 1, visibility: "visible" }
              : {
                  height: 0,
                  opacity: 0,
                  transitionEnd: { visibility: "hidden" },
                }
          }
          transition={
            skipHeightAnim
              ? { duration: 0 }
              : {
                  height: { duration: 0.34, ease: EASE_OUT },
                  opacity: { duration: 0.24, ease: "easeOut" },
                }
          }
          aria-hidden={!showExpandedBox}
          inert={!showExpandedBox ? true : undefined}
          className={`overflow-hidden ${
            showExpandedBox ? "mb-5" : "pointer-events-none"
          }`}
        >
          <RequestInput
            value={inputText}
            onChange={setInputText}
            priorContext={priorContext}
            onPriorContextChange={setPriorContext}
            onAnalyze={(override) =>
              void runAnalysis(override ?? inputText)
            }
            onClear={handleClear}
            onResetDraft={handleResetDraft}
            isLoading={isLoading}
            errorMessage={errorMessage}
            hasAnalysis={hasAnalysis}
            onCollapse={handleManualCollapse}
            onInspectMasked={handleInspectMaskedFromInput}
            projectType={projectType}
          />
        </motion.div>

        {isLoading ? (
          <div className="mb-5">
            <LiveScanProgressBar forceFallback={forceFallback} />
          </div>
        ) : null}

        {state.analysis ? (
          <motion.div
            ref={workspaceContentRef}
            key="workspace-content"
            initial={{ opacity: 0, transform: "translateY(8px)" }}
            animate={{ opacity: 1, transform: "translateY(0px)" }}
            transition={{ duration: 0.22, ease: EASE_OUT }}
            className="flex flex-col gap-6"
          >
            {/* Fallback Status Notice directly above workspace grid */}
            {state.lastMergeUndoSnapshot && latestMergeEntry ? (
              <div
                role="status"
                aria-label="Recent client reply merge"
                className="no-print flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#2B7A58]/30 bg-[#2B7A58]/8 px-4 py-2 text-xs text-foreground shadow-2xs dark:border-[#59C39F]/35 dark:bg-[#59C39F]/12"
              >
                <span>
                  Merged{" "}
                  <strong className="font-mono">
                    {latestMergeEntry.messageId}
                  </strong>{" "}
                  ({latestMergeEntry.beforeReadiness}% -&gt;{" "}
                  {latestMergeEntry.afterReadiness}% Readiness,{" "}
                  {latestMergeEntry.afterReadiness -
                    latestMergeEntry.beforeReadiness >=
                  0
                    ? "+"
                    : ""}
                  {latestMergeEntry.afterReadiness -
                    latestMergeEntry.beforeReadiness}
                  % | {latestMergeEntry.retiredQuestionIds.length} question
                  {latestMergeEntry.retiredQuestionIds.length === 1 ? "" : "s"}{" "}
                  retired)
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    auditGenRef.current += 1;
                    auditAbortRef.current?.abort();
                    auditAbortRef.current = null;
                    dispatch({ type: "UNDO_LAST_MERGE" });
                    toast.success("Undid last client reply merge");
                  }}
                  className="tactile-press h-7 gap-1.5 rounded-full border-border bg-card px-3 text-[11px] font-medium shadow-none hover:bg-secondary"
                >
                  <Undo2 className="size-3" />
                  Undo
                </Button>
              </div>
            ) : null}

            {state.analysis.mode === "fallback" ? (
              !forceFallback ? (
                <div
                  role="status"
                  className="no-print flex flex-col gap-2.5 rounded-2xl border border-[#9E6118]/30 bg-card/90 px-4 py-3 text-xs text-foreground shadow-2xs sm:flex-row sm:items-center sm:justify-between dark:border-[#E0A055]/30"
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#9E6118] dark:bg-[#E0A055]"
                    />
                    <div className="flex flex-col gap-0.5">
                      <span className="font-medium">
                        Automatic Fallback Mode -{" "}
                        {formatFallbackReason(state.fallbackReason)}
                      </span>
                      <span className="text-muted-foreground">
                        Only strict anchored facts auto-confirm; other clean
                        hits stay labeled &apos;Needs review&apos; until signed
                        off.
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {cleanFallbackCount > 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={isLoading}
                        onClick={() => {
                          dispatch({ type: "CONFIRM_ALL_CLEAN_FALLBACK" });
                          toast.success(
                            `Confirmed ${cleanFallbackCount} clean hits`
                          );
                        }}
                        className="tactile-press h-7 shrink-0 gap-1.5 rounded-full bg-brand px-3.5 text-xs font-medium text-brand-foreground hover:brightness-110"
                      >
                        <CheckCheck className="size-3.5" />
                        Confirm All Clean Hits ({cleanFallbackCount})
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isLoading}
                      onClick={() =>
                        void runAnalysis(
                          state.analysis!.originalText,
                          false,
                          undefined,
                          undefined,
                          getSpeakerRoleOverrides()
                        )
                      }
                      className="tactile-press h-7 shrink-0 gap-1.5 rounded-full border-border bg-card px-3 text-xs shadow-none hover:bg-secondary"
                    >
                      <RefreshCw
                        className={`size-3 ${isLoading ? "animate-spin" : ""}`}
                      />
                      {isLoading ? "Retrying..." : "Retry with AI"}
                    </Button>
                  </div>
                </div>
              ) : (
                <div
                  role="status"
                  className="no-print flex flex-col gap-2.5 rounded-2xl border border-border bg-card/90 px-4 py-2.5 text-xs text-foreground shadow-2xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
                    />
                    <span>
                      Manual Fallback Mode active - 100% local processing with
                      zero network calls
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {cleanFallbackCount > 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={isLoading}
                        onClick={() => {
                          dispatch({ type: "CONFIRM_ALL_CLEAN_FALLBACK" });
                          toast.success(
                            `Confirmed ${cleanFallbackCount} clean hits`
                          );
                        }}
                        className="tactile-press h-7 shrink-0 gap-1.5 rounded-full bg-brand px-3.5 text-xs font-medium text-brand-foreground hover:brightness-110"
                      >
                        <CheckCheck className="size-3.5" />
                        Confirm All Clean Hits ({cleanFallbackCount})
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isLoading}
                      onClick={() => handleToggleFallback(false)}
                      className="tactile-press h-7 shrink-0 gap-1.5 rounded-full border-border bg-card px-3 text-xs shadow-none hover:bg-secondary"
                    >
                      <RefreshCw
                        className={`size-3 ${isLoading ? "animate-spin" : ""}`}
                      />
                      {isLoading ? "Switching..." : "Switch to Hybrid AI"}
                    </Button>
                  </div>
                </div>
              )
            ) : null}

            {/* Responsive Wide-Desktop 2-Column Dock (>= 1280px) / Single-Column Flow (< 1280px) */}
            <div className="flex flex-col gap-7 xl:grid xl:grid-cols-12 xl:items-start xl:gap-8">
              {/* Left Column (~45%): Sticky Scope Redliner Document */}
              <div
                className="print-full-scroll xl:sticky xl:col-span-5"
                style={{ top: stickyDockTop + 8 }}
              >
                <RedlinerDocument
                  analysis={state.analysis}
                  activeItemId={state.activeItemId}
                  hoveredItemId={hoveredItemId}
                  onHoverItem={setHoveredItemId}
                  inspectMaskedSignal={inspectMaskedPulse}
                  dispatch={dispatch}
                />
              </div>

              {/* Right Column (~55%): Sticky Readiness + Tabs + Copy/Export Block */}
              <div className="flex flex-col gap-6 xl:col-span-7">
                <div
                  className="print-full-scroll sticky z-20 -mx-1 flex flex-col gap-3.5 border-b border-border bg-background px-1 pt-2.5 pb-2.5"
                  style={{ top: stickyDockTop }}
                >
                  <section aria-label="Brief Readiness">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex items-baseline gap-2.5">
                      <span className="font-serif text-[30px] leading-none font-semibold tracking-tight text-brand tabular-nums sm:text-[34px]">
                        {state.analysis.readinessScore}%
                      </span>
                      <span className="text-sm font-medium text-foreground sm:text-base">
                        Readiness
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        ({state.analysis.weightedEarned}/
                        {state.analysis.weightedTotal})
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
                      <button
                        type="button"
                        onClick={() => handleFilterClick("confirmed")}
                        className={`no-print-style cursor-pointer rounded-full px-2.5 py-0.5 transition-colors ${
                          statusFilter === "confirmed"
                            ? "bg-[#2B7A58]/14 text-[#2B7A58] ring-1 ring-[#2B7A58]/40 dark:bg-[#59C39F]/18 dark:text-[#59C39F]"
                            : "text-[#2B7A58] hover:bg-[#2B7A58]/8 dark:text-[#59C39F] dark:hover:bg-[#59C39F]/12"
                        }`}
                      >
                        {statusSummary.confirmed} Confirmed
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFilterClick("unclear")}
                        className={`no-print-style cursor-pointer rounded-full px-2.5 py-0.5 transition-colors ${
                          statusFilter === "unclear"
                            ? "bg-[#9E6118]/14 text-[#9E6118] ring-1 ring-[#9E6118]/40 dark:bg-[#E0A055]/18 dark:text-[#E0A055]"
                            : "text-[#9E6118] hover:bg-[#9E6118]/8 dark:text-[#E0A055] dark:hover:bg-[#E0A055]/12"
                        }`}
                      >
                        {statusSummary.unclear} Unclear
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFilterClick("missing")}
                        className={`no-print-style cursor-pointer rounded-full px-2.5 py-0.5 transition-colors ${
                          statusFilter === "missing"
                            ? "bg-[#A84B4B]/14 text-[#A84B4B] ring-1 ring-[#A84B4B]/40 dark:bg-[#DF7C7F]/18 dark:text-[#DF7C7F]"
                            : "text-[#A84B4B] hover:bg-[#A84B4B]/8 dark:text-[#DF7C7F] dark:hover:bg-[#DF7C7F]/12"
                        }`}
                      >
                        {statusSummary.missing} Missing
                      </button>
                      {statusSummary.na > 0 ? (
                        <span className="px-1 text-muted-foreground">
                          {statusSummary.na} N/A
                        </span>
                      ) : null}
                      {statusFilter !== "all" ? (
                        <button
                          type="button"
                          onClick={() => setStatusFilter("all")}
                          className="no-print cursor-pointer rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-secondary"
                        >
                          All
                        </button>
                      ) : null}

                      {auditorSummary && auditorSummary.status !== "idle" && auditorSummary.status !== "skipped" ? (
                        auditorSummary.status === "running" ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/75 px-2.5 py-0.5 font-sans text-[11px] text-muted-foreground">
                            <RefreshCw className="size-3 animate-spin" />
                            Auditing confirmed items...
                          </span>
                        ) : auditorDowngradedItems.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setShowAuditorDiff((prev) => !prev)}
                            aria-expanded={showAuditorDiff}
                            className="no-print inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#9E6118]/35 bg-[#F4E9D8] px-2.5 py-0.5 font-sans text-[11px] font-medium text-[#8F5512] transition-colors hover:brightness-98 dark:border-[#E0A055]/40 dark:bg-[#E0A055]/18 dark:text-[#E0A055]"
                          >
                            <ShieldAlert className="size-3" />
                            Auditor downgraded {auditorDowngradedItems.length} of{" "}
                            {auditorSummary.checkedCount}
                            {auditorSummary.source === "local" ? " (Local)" : ""}
                            <ChevronDown
                              className={`size-3 transition-transform ${showAuditorDiff ? "rotate-180" : ""}`}
                            />
                          </button>
                        ) : auditorSummary.checkedCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#2B7A58]/30 bg-[#2B7A58]/8 px-2.5 py-0.5 font-sans text-[11px] font-medium text-[#2B7A58] dark:border-[#59C39F]/35 dark:bg-[#59C39F]/15 dark:text-[#59C39F]">
                            <ShieldCheck className="size-3" />
                            Auditor verified {auditorSummary.checkedCount}/
                            {auditorSummary.checkedCount} confirmed
                            {auditorSummary.source === "local" ? " (Local)" : ""}
                          </span>
                        ) : null
                      ) : null}
                    </div>
                  </div>

                  {showAuditorDiff && auditorDowngradedItems.length > 0 ? (
                    <div
                      role="region"
                      aria-label="Auditor Decision Diff"
                      className="no-print mt-3 flex flex-col gap-2 rounded-xl border border-[#9E6118]/30 bg-[#FAF8F4] p-3 text-xs dark:border-[#E0A055]/35 dark:bg-secondary/75"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-1.5">
                        <span className="font-mono text-[10px] font-semibold tracking-wider text-[#9E6118] uppercase dark:text-[#E0A055]">
                          Decision Diff - Implicit Dependencies Flagged
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowAuditorDiff(false)}
                          className="text-[11px] text-muted-foreground hover:text-foreground"
                        >
                          Hide
                        </button>
                      </div>
                      <div className="flex flex-col gap-2">
                        {auditorDowngradedItems.map((item) => (
                          <div
                            key={item.id}
                            className="flex flex-col gap-1.5 rounded-lg border border-border/80 bg-card/85 px-2.5 py-2 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleJumpFromAuditDiff(item.id)}
                                  className="cursor-pointer font-medium text-foreground underline decoration-dotted underline-offset-2 hover:text-brand"
                                >
                                  {FIELD_META_BY_ID[item.fieldId].label}: &quot;
                                  {item.value}&quot;
                                </button>
                                <span className="rounded-full border border-[#9E6118]/35 bg-[#F4E9D8] px-2 py-0.5 font-mono text-[10px] text-[#8F5512] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/18 dark:text-[#E0A055]">
                                  Pass 1 Confirmed -&gt; Pass 2 Unclear
                                </span>
                                {typeof item.auditorConfidence === "number" ? (
                                  <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                                    {Math.round(item.auditorConfidence * 100)}% conf
                                  </span>
                                ) : null}
                              </div>
                              {item.auditorReason ? (
                                <p className="text-[11px] text-muted-foreground">
                                  {item.auditorReason}
                                </p>
                              ) : null}
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                dispatch({
                                  type: "OVERRIDE_AUDITOR_KEEP",
                                  fieldId: item.fieldId,
                                  itemId: item.id,
                                });
                                toast.success(
                                  `Kept "${item.value}" as Confirmed`
                                );
                              }}
                              className="tactile-press h-7 shrink-0 rounded-lg border-border bg-card px-2.5 text-[11px]"
                            >
                              Override (Keep Confirmed)
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div
                    className="mt-2.5 h-[3px] w-full overflow-hidden rounded-full bg-border"
                    role="progressbar"
                    aria-valuenow={state.analysis.readinessScore}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="Brief Readiness Score"
                  >
                    <motion.div
                      className="h-full rounded-full bg-brand"
                      initial={false}
                      animate={{
                        width: `${Math.min(
                          100,
                          Math.max(0, state.analysis.readinessScore)
                        )}%`,
                      }}
                      transition={{ type: "spring", stiffness: 260, damping: 28 }}
                    />
                  </div>
                </section>

                  <div className="no-print flex flex-col gap-2.5">
                    <div
                      role="tablist"
                      aria-label="Workspace Audit Views"
                      className="flex items-center gap-6 overflow-x-auto whitespace-nowrap border-b border-border/60 pb-2 sm:gap-8"
                    >
                      {(
                        [
                          { id: "brief", label: "Brief (12)" },
                          {
                            id: "deliverables",
                            label: `Checklist (${deliverablesCount})`,
                          },
                          {
                            id: "questions",
                            label: `Client Email (${selectedQuestionsCount})`,
                          },
                        ] as const
                      ).map((tab) => {
                        const active = state.activeTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            id={`workspace-tab-${tab.id}`}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            aria-controls={`workspace-panel-${tab.id}`}
                            onClick={() =>
                              dispatch({
                                type: "SET_ACTIVE_TAB",
                                tab: tab.id as WorkspaceTab,
                              })
                            }
                            className={`relative shrink-0 pb-1 text-[13px] font-medium transition-colors sm:text-sm ${
                              active
                                ? "text-foreground"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <span className="relative z-10">{tab.label}</span>
                            {active ? (
                              <motion.span
                                layoutId="workspaceTabUnderline"
                                transition={{
                                  type: "spring",
                                  stiffness: 420,
                                  damping: 32,
                                }}
                                className="absolute inset-x-0 -bottom-2 h-[2px] bg-foreground"
                              />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isLoading}
                        onClick={() => setMergeDrawerOpen(true)}
                        className="tactile-press h-7 gap-1.5 rounded-full border-brand/45 bg-brand/10 px-3 text-[11px] font-semibold text-foreground shadow-none hover:bg-brand/18"
                      >
                        <MessageSquarePlus className="size-3 text-brand" />
                        Add Client Reply
                      </Button>
                      {state.activeTab === "brief" ? (
                        <BriefAuditToolbar
                          analysis={state.analysis}
                          checklistChecked={state.checklistChecked}
                          questionScope={state.questionScope}
                          emailOptions={{
                            tone: state.emailTone,
                            opening: state.emailOpening,
                            closing: state.emailClosing,
                          }}
                          dispatch={dispatch}
                        />
                      ) : state.activeTab === "deliverables" ? (
                        <DeliverablesToolbar
                          analysis={state.analysis}
                          checklistChecked={state.checklistChecked}
                        />
                      ) : (
                        <QuestionsToolbar
                          analysis={state.analysis}
                          questionScope={state.questionScope}
                          emailTone={state.emailTone}
                          emailOpening={state.emailOpening}
                          emailClosing={state.emailClosing}
                          checklistChecked={state.checklistChecked}
                          dispatch={dispatch}
                        />
                      )}
                    </div>
                  </div>
                </div>

                <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={state.activeTab}
                      id={`workspace-panel-${state.activeTab}`}
                      role="tabpanel"
                      aria-labelledby={`workspace-tab-${state.activeTab}`}
                      initial={{ opacity: 0, transform: "translateY(5px)" }}
                      animate={{ opacity: 1, transform: "translateY(0px)" }}
                      exit={{ opacity: 0, transform: "translateY(-3px)" }}
                      transition={{ duration: 0.16, ease: EASE_OUT }}
                    >
                      {state.activeTab === "brief" ? (
                        <BriefAuditTab
                          analysis={state.analysis}
                          statusFilter={statusFilter}
                          onResetFilter={() => setStatusFilter("all")}
                          dismissedGapChipIds={state.dismissedGapChipIds}
                          dispatch={dispatch}
                          onHoverItem={setHoveredItemId}
                          onJumpToItem={(itemId) =>
                            dispatch({ type: "SET_ACTIVE_ITEM", itemId })
                          }
                          showToolbar={false}
                        />
                      ) : state.activeTab === "deliverables" ? (
                        <DeliverablesChecklistTab
                          analysis={state.analysis}
                          checklistChecked={state.checklistChecked}
                          dispatch={dispatch}
                          showToolbar={false}
                          onHoverItem={setHoveredItemId}
                          onJumpToItem={(itemId) =>
                            dispatch({ type: "SET_ACTIVE_ITEM", itemId })
                          }
                        />
                      ) : (
                        <QuestionsPanel
                          analysis={state.analysis}
                          questionScope={state.questionScope}
                          focusedQuestionId={state.focusedQuestionId}
                          emailTone={state.emailTone}
                          emailOpening={state.emailOpening}
                          emailClosing={state.emailClosing}
                          dispatch={dispatch}
                          showToolbar={false}
                          onOpenMergeDrawer={() => setMergeDrawerOpen(true)}
                        />
                      )}
                    </motion.div>
                  </AnimatePresence>
              </div>
            </div>
          </motion.div>
        ) : (
          <div className="rounded-2xl border border-dashed border-border bg-card/65 p-8 text-center">
            <h2 className="font-serif text-lg font-semibold text-foreground">
              Paste a client request or load a sample to start auditing scope
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-muted-foreground">
              BriefReady masks emails, phone numbers, and URLs in your browser,
              verifies every AI-extracted quote word-for-word against the masked
              text, and isolates negation and competitor references so guesses
              never enter your confirmed brief.
            </p>
          </div>
        )}
      </main>

      <footer className="no-print mt-auto shrink-0 border-t border-border/80 bg-background/60">
        <div className="mx-auto flex max-w-4xl flex-col gap-2 px-4 py-3 text-[11px] text-muted-foreground sm:px-6 lg:flex-row lg:items-center lg:justify-between xl:max-w-[1360px]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-serif font-semibold text-foreground">
              BriefReady
            </span>
            <span aria-hidden="true" className="text-border">
              |
            </span>
            <span>English requests &amp; multi-turn threads</span>
            <span aria-hidden="true" className="text-border">
              |
            </span>
            <span>Does not estimate price or feasibility</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[10px] tracking-wide">
            <span>CLIENT MASKING / ZERO SERVER STORAGE</span>
            <span aria-hidden="true" className="text-border">
              |
            </span>
            <span>R3: AUDITOR PASS / THREAD ENGINE / REPLY MERGE</span>
          </div>
        </div>
      </footer>

      {state.analysis ? (
        <MergeReplyDrawer
          key={`${state.analysis.originalText.length}-${state.analysis.messages?.length ?? 1}`}
          open={mergeDrawerOpen}
          onOpenChange={setMergeDrawerOpen}
          currentAnalysis={state.analysis}
          forceFallback={forceFallback}
          customApiKey={customApiKey}
          onApplyMerge={handleApplyReplyMerge}
        />
      ) : null}

      <ClipboardModal />
    </div>
  );
}
