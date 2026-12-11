"use client";

import * as React from "react";
import { AlertTriangle, RefreshCw, ShieldCheck } from "lucide-react";
import { BriefAnalysisSchema } from "@/lib/types/brief";
import { analyzeRequest } from "@/lib/engine/analyzeClient";
import {
  filterQuestionsByScope,
  getDeliverableItems,
} from "@/lib/engine/exportFormat";
import {
  briefReducer,
  initialWorkspaceState,
  type WorkspaceTab,
} from "@/lib/engine/reducer";
import { ReadinessBadge } from "@/components/ReadinessBadge";
import { RequestInput } from "@/components/RequestInput";
import { RedlinerDocument } from "@/components/RedlinerDocument";
import {
  BriefAuditTab,
  DeliverablesChecklistTab,
} from "@/components/BriefPanel";
import { QuestionsPanel } from "@/components/QuestionsPanel";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const DRAFT_STORAGE_KEY = "briefready_draft_v1";
const SESSION_KEY_STORAGE_KEY = "briefready_session_api_key";
const THEME_STORAGE_KEY = "briefready_theme";
const THEME_EVENT = "briefready-theme-change";

interface StoredDraft {
  inputText: string;
  priorContext?: string;
  forceFallback?: boolean;
  fallbackReason?: string;
  analysis?: unknown;
}

function subscribeTheme(callback: () => void): () => void {
  window.addEventListener("storage", callback);
  window.addEventListener(THEME_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(THEME_EVENT, callback);
  };
}

function getThemeSnapshot(): boolean {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark") return true;
    if (saved === "light") return false;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  } catch {
    // localStorage or matchMedia can throw in restricted browser contexts; default to light theme
    return false;
  }
}

function getServerThemeSnapshot(): boolean {
  return false;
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
    case "invalid_api_key":
      return "Gemini API key was rejected (check or reset key)";
    default:
      return reason;
  }
}

export default function HomePage() {
  const [state, dispatch] = React.useReducer(
    briefReducer,
    initialWorkspaceState
  );
  const [inputText, setInputText] = React.useState("");
  const [priorContext, setPriorContext] = React.useState("");
  const [isInputExpanded, setIsInputExpanded] = React.useState(true);
  const [forceFallback, setForceFallback] = React.useState(false);
  const [customApiKey, setCustomApiKey] = React.useState("");
  const [isLoading, setIsLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [hydrated, setHydrated] = React.useState(false);
  const isDark = React.useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerThemeSnapshot
  );

  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const savedSessionKey = sessionStorage.getItem(SESSION_KEY_STORAGE_KEY);
        if (savedSessionKey) {
          setCustomApiKey(savedSessionKey);
        }
      } catch {
        // Ignore restricted sessionStorage errors
      }
      try {
        const rawDraft = localStorage.getItem(DRAFT_STORAGE_KEY);
        if (rawDraft) {
          const parsed = JSON.parse(rawDraft) as StoredDraft;
          if (typeof parsed.inputText === "string") {
            setInputText(parsed.inputText);
          }
          if (typeof parsed.priorContext === "string") {
            setPriorContext(parsed.priorContext);
          }
          if (typeof parsed.forceFallback === "boolean") {
            setForceFallback(parsed.forceFallback);
          }
          if (parsed.analysis) {
            const validated = BriefAnalysisSchema.safeParse(parsed.analysis);
            if (validated.success) {
              dispatch({
                type: "SET_ANALYSIS",
                analysis: validated.data,
                fallbackReason: parsed.fallbackReason,
              });
              setIsInputExpanded(false);
            }
          }
        }
      } catch {
        // Ignore malformed localStorage drafts
      } finally {
        setHydrated(true);
      }
    }, 0);
    return () => window.clearTimeout(timer);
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

  const handleToggleTheme = () => {
    const next = !isDark;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next ? "dark" : "light");
      window.dispatchEvent(new Event(THEME_EVENT));
    } catch {
      // Ignore storage errors
    }
  };

  const handleSaveCustomApiKey = (nextKey: string) => {
    const trimmed = nextKey.trim();
    setCustomApiKey(trimmed);
    try {
      if (trimmed) {
        sessionStorage.setItem(SESSION_KEY_STORAGE_KEY, trimmed);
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
    } catch {
      // Ignore restricted sessionStorage errors
    }
  };

  const runAnalysis = React.useCallback(
    async (
      textToAnalyze: string,
      fallbackOverride?: boolean,
      priorOverride?: string
    ) => {
      setErrorMessage(null);
      setIsLoading(true);
      try {
        const result = await analyzeRequest(textToAnalyze, {
          forceFallback: fallbackOverride ?? forceFallback,
          priorContext: priorOverride ?? priorContext,
          customApiKey: customApiKey || undefined,
        });
        dispatch({
          type: "SET_ANALYSIS",
          analysis: result.analysis,
          fallbackReason: result.fallbackReason,
        });
        setIsInputExpanded(false);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to analyze request."
        );
      } finally {
        setIsLoading(false);
      }
    },
    [customApiKey, forceFallback, priorContext]
  );

  const handleToggleFallback = (checked: boolean) => {
    setForceFallback(checked);
    const activeText = state.analysis?.originalText || inputText;
    if (state.analysis && activeText.trim()) {
      void runAnalysis(activeText, checked);
    }
  };

  const handleClear = () => {
    setInputText("");
    setPriorContext("");
    setErrorMessage(null);
    setIsInputExpanded(true);
    dispatch({ type: "CLEAR_ANALYSIS" });
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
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
  const selectedQuestionsCount = state.analysis
    ? filterQuestionsByScope(
        state.analysis.questions,
        state.questionScope
      ).filter((q) => q.selected).length
    : 0;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <ReadinessBadge
        analysis={state.analysis}
        fallbackReason={state.fallbackReason}
        forceFallback={forceFallback}
        onToggleFallback={handleToggleFallback}
        customApiKey={customApiKey}
        onSaveCustomApiKey={handleSaveCustomApiKey}
        onClearCustomApiKey={handleClearCustomApiKey}
        isDark={isDark}
        onToggleTheme={handleToggleTheme}
      />

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-4 py-4 sm:px-6">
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
          hasAnalysis={Boolean(state.analysis)}
          isExpanded={isInputExpanded}
          onExpandedChange={setIsInputExpanded}
        />

        {state.analysis ? (
          <div className="flex flex-col gap-4">
            {state.analysis.mode === "fallback" ? (
              !forceFallback ? (
                <div
                  role="status"
                  className="flex flex-col gap-2.5 rounded-md border border-amber-700/35 bg-amber-500/12 px-4 py-3 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-400/35 dark:text-amber-200"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
                    <div className="flex flex-col gap-0.5">
                      <span className="font-semibold">
                        Automatic Fallback Mode (Reduced Mode) --{" "}
                        {formatFallbackReason(state.fallbackReason)}
                      </span>
                      <span className="text-amber-900/90 dark:text-amber-200/90">
                        All hits are labeled &apos;Detected, needs review&apos; and
                        are never auto-confirmed.
                      </span>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isLoading}
                    onClick={() =>
                      void runAnalysis(state.analysis!.originalText, false)
                    }
                    className="h-7 shrink-0 gap-1.5 border-amber-700/40 bg-background text-xs text-foreground hover:bg-muted dark:border-amber-400/40"
                  >
                    <RefreshCw
                      className={`size-3.5 ${isLoading ? "animate-spin" : ""}`}
                    />
                    {isLoading ? "Retrying..." : "Retry with AI"}
                  </Button>
                </div>
              ) : (
                <div
                  role="status"
                  className="flex flex-col gap-2 rounded-md border border-border bg-card px-4 py-2.5 text-xs text-foreground sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="size-4 shrink-0 text-muted-foreground" />
                    <span>
                      Manual Fallback Mode active -- 100% local processing with
                      zero network calls
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isLoading}
                    onClick={() => handleToggleFallback(false)}
                    className="h-7 shrink-0 gap-1.5 text-xs"
                  >
                    <RefreshCw
                      className={`size-3.5 ${isLoading ? "animate-spin" : ""}`}
                    />
                    {isLoading ? "Switching..." : "Switch to Hybrid AI"}
                  </Button>
                </div>
              )
            ) : null}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5 lg:sticky lg:top-6 lg:self-start">
              <RedlinerDocument
                analysis={state.analysis}
                activeItemId={state.activeItemId}
                dispatch={dispatch}
              />
            </div>

            <div className="lg:col-span-7">
              <Card className="border border-border bg-card shadow-none">
                <CardContent className="p-4">
                  <Tabs
                    value={state.activeTab}
                    onValueChange={(val) =>
                      dispatch({
                        type: "SET_ACTIVE_TAB",
                        tab: val as WorkspaceTab,
                      })
                    }
                  >
                    <TabsList className="mb-3 flex h-auto w-full flex-wrap gap-1 sm:grid sm:grid-cols-3">
                      <TabsTrigger
                        value="brief"
                        className="flex-1 whitespace-nowrap px-2 py-1.5 text-[11px] sm:text-xs"
                      >
                        Brief &amp; Audit
                      </TabsTrigger>
                      <TabsTrigger
                        value="deliverables"
                        className="flex-1 whitespace-nowrap px-2 py-1.5 text-[11px] sm:text-xs"
                      >
                        Deliverables ({deliverablesCount})
                      </TabsTrigger>
                      <TabsTrigger
                        value="questions"
                        className="flex-1 whitespace-nowrap px-2 py-1.5 text-[11px] sm:text-xs"
                      >
                        Client Questions ({selectedQuestionsCount})
                      </TabsTrigger>
                    </TabsList>

                    <TabsContent value="brief">
                      <BriefAuditTab
                        analysis={state.analysis}
                        dispatch={dispatch}
                        onJumpToItem={(itemId) =>
                          dispatch({ type: "SET_ACTIVE_ITEM", itemId })
                        }
                      />
                    </TabsContent>

                    <TabsContent value="deliverables">
                      <DeliverablesChecklistTab
                        analysis={state.analysis}
                        checklistChecked={state.checklistChecked}
                        dispatch={dispatch}
                        onJumpToItem={(itemId) =>
                          dispatch({ type: "SET_ACTIVE_ITEM", itemId })
                        }
                      />
                    </TabsContent>

                    <TabsContent value="questions">
                      <QuestionsPanel
                        analysis={state.analysis}
                        questionScope={state.questionScope}
                        focusedQuestionId={state.focusedQuestionId}
                        dispatch={dispatch}
                      />
                    </TabsContent>
                  </Tabs>
                </CardContent>
              </Card>
            </div>
          </div>
          </div>
        ) : (
          <Card className="border border-dashed border-border bg-card shadow-none">
            <CardContent className="flex flex-col items-center justify-center gap-2 p-8 text-center">
              <h2 className="text-sm font-semibold text-foreground">
                Paste a client request or load a sample to start auditing scope
              </h2>
              <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">
                BriefReady masks emails, phone numbers, and URLs in your browser,
                verifies every AI-extracted quote word-for-word against the
                masked text, and isolates negation and competitor references so
                guesses never enter your confirmed brief.
              </p>
            </CardContent>
          </Card>
        )}
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-7xl flex-col gap-1.5 px-4 py-3 text-[11px] text-muted-foreground sm:px-6 md:flex-row md:items-center md:justify-between">
          <div>
            <span className="font-medium text-foreground">MVP Boundaries:</span>{" "}
            English only | Single-speaker client messages | Does not judge price
            or feasibility | Zero server storage
          </div>
          <div>
            <span className="font-medium text-foreground">
              Planned Round 3 Improvements:
            </span>{" "}
            1. Auditor Pass &amp; Decision Diff, 2. Multi-Message Thread Engine,
            3. Client Reply Merge
          </div>
        </div>
      </footer>
    </div>
  );
}
