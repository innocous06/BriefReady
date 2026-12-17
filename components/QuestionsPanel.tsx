"use client";

import * as React from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Copy,
  FileJson,
  MessageSquarePlus,
  Plus,
  Printer,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import type { BriefAnalysis } from "@/lib/types/brief";
import { FIELD_META_BY_ID } from "@/lib/rules/schema";
import {
  DEFAULT_EMAIL_COPY,
  filterQuestionsByScope,
  formatAnalysisJson,
  formatClientQuestionsEmail,
  type EmailDraftOptions,
  type EmailTone,
  type ExportFormat,
  type QuestionScope,
} from "@/lib/engine/exportFormat";
import { copyTextWithFallback } from "@/lib/engine/clipboard";
import type { WorkspaceAction } from "@/lib/engine/reducer";
import { triggerJsonDownload } from "@/components/BriefPanel";
import { PRIORITY_LABELS, STATUS_DISPLAY } from "@/components/statusStyles";
import { StatusTag } from "@/components/StatusTag";
import { Button } from "@/components/ui/button";

interface QuestionsPanelProps {
  analysis: BriefAnalysis;
  questionScope: QuestionScope;
  focusedQuestionId: string | null;
  emailTone: EmailTone;
  emailOpening: string;
  emailClosing: string;
  dispatch: React.Dispatch<WorkspaceAction>;
  showToolbar?: boolean;
  onOpenMergeDrawer?: () => void;
}

const DEFAULT_VISIBLE_QUESTIONS = 7;

export function QuestionsToolbar({
  analysis,
  questionScope,
  emailTone,
  emailOpening,
  emailClosing,
  checklistChecked = {},
  dispatch,
}: {
  analysis: BriefAnalysis;
  questionScope: QuestionScope;
  emailTone: EmailTone;
  emailOpening: string;
  emailClosing: string;
  checklistChecked?: Record<string, boolean>;
  dispatch: React.Dispatch<WorkspaceAction>;
}) {
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  const fullIntakeCount = analysis.questions.length;
  const thisMessageCount = React.useMemo(
    () =>
      filterQuestionsByScope(analysis.questions, "this_message_only").length,
    [analysis.questions]
  );
  const scopedQuestions = React.useMemo(
    () => filterQuestionsByScope(analysis.questions, questionScope),
    [analysis.questions, questionScope]
  );
  const selectedCount = scopedQuestions.filter((q) => q.selected).length;

  const emailOptions: EmailDraftOptions = {
    tone: emailTone,
    opening: emailOpening,
    closing: emailClosing,
  };

  const handleCopy = async (format: ExportFormat) => {
    const key = `questions_${format}`;
    const ok = await copyTextWithFallback(
      formatClientQuestionsEmail(analysis, format, questionScope, emailOptions),
      "Copy Client Email Draft"
    );
    if (ok) {
      setCopiedKey(key);
      toast.success("Copied client questions email draft");
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    }
  };

  return (
    <div className="no-print flex flex-wrap items-center gap-2">
      <div
        role="group"
        aria-label="Question scope"
        className="inline-flex flex-wrap rounded-full border border-border bg-secondary/70 p-0.5"
      >
        <button
          type="button"
          onClick={() =>
            dispatch({ type: "SET_QUESTION_SCOPE", scope: "full_intake" })
          }
          className={`rounded-full px-3 py-1 text-[11px] font-medium transition-all ${
            questionScope === "full_intake"
              ? "bg-card text-foreground shadow-2xs ring-1 ring-border"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          Full Intake ({fullIntakeCount})
        </button>
        <button
          type="button"
          onClick={() =>
            dispatch({
              type: "SET_QUESTION_SCOPE",
              scope: "this_message_only",
            })
          }
          className={`rounded-full px-3 py-1 text-[11px] font-medium transition-all ${
            questionScope === "this_message_only"
              ? "bg-card text-foreground shadow-2xs ring-1 ring-border"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          This Message Only ({thisMessageCount})
        </button>
      </div>

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="tactile-press h-7 gap-1 rounded-full border-border bg-card px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary"
        disabled={selectedCount === 0}
        onClick={() => void handleCopy("plain")}
      >
        {copiedKey === "questions_plain" ? (
          <>
            <Check className="size-3 text-[#2B7A58] dark:text-[#59C39F]" />
            Copied!
          </>
        ) : (
          <>
            <Copy className="size-3 text-muted-foreground" />
            Copy Plain Text
          </>
        )}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="tactile-press h-7 gap-1 rounded-full border-border bg-card px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary"
        disabled={selectedCount === 0}
        onClick={() => void handleCopy("markdown")}
      >
        {copiedKey === "questions_markdown" ? (
          <>
            <Check className="size-3 text-[#2B7A58] dark:text-[#59C39F]" />
            Copied!
          </>
        ) : (
          <>
            <Copy className="size-3 text-muted-foreground" />
            Copy Markdown
          </>
        )}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="tactile-press h-7 gap-1 rounded-full border-border bg-card px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary"
        onClick={() => {
          triggerJsonDownload(
            "briefready-questions.json",
            formatAnalysisJson(
              analysis,
              checklistChecked,
              questionScope,
              emailOptions
            )
          );
          toast.success("Downloaded briefready-questions.json");
        }}
      >
        <FileJson className="size-3 text-muted-foreground" />
        .json
      </Button>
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

export function QuestionsPanel({
  analysis,
  questionScope,
  focusedQuestionId,
  emailTone,
  emailOpening,
  emailClosing,
  dispatch,
  showToolbar = true,
  onOpenMergeDrawer,
}: QuestionsPanelProps) {
  const [viewMode, setViewMode] = React.useState<"list" | "focus">("list");
  const [focusState, setFocusState] = React.useState<{
    baseFocusedId: string | null;
    index: number;
  }>({ baseFocusedId: focusedQuestionId, index: 0 });
  const [showAll, setShowAll] = React.useState(false);
  const [customText, setCustomText] = React.useState("");
  const questionRefs = React.useRef<Record<string, HTMLDivElement | null>>({});

  const fullIntakeCount = analysis.questions.length;

  const scopedQuestions = React.useMemo(
    () => filterQuestionsByScope(analysis.questions, questionScope),
    [analysis.questions, questionScope]
  );

  React.useEffect(() => {
    if (!focusedQuestionId) return;
    const el = questionRefs.current[focusedQuestionId];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [focusedQuestionId, scopedQuestions]);

  const focusedIndex = focusedQuestionId
    ? scopedQuestions.findIndex((q) => q.id === focusedQuestionId)
    : -1;
  const rawFocusIdx =
    focusState.baseFocusedId !== focusedQuestionId && focusedIndex >= 0
      ? focusedIndex
      : focusState.index;
  const safeFocusIdx = Math.min(
    Math.max(0, rawFocusIdx),
    Math.max(0, scopedQuestions.length - 1)
  );
  const effectiveShowAll = showAll || focusedIndex >= DEFAULT_VISIBLE_QUESTIONS;
  const selectedCount = scopedQuestions.filter((q) => q.selected).length;
  const visibleQuestions = effectiveShowAll
    ? scopedQuestions
    : scopedQuestions.slice(0, DEFAULT_VISIBLE_QUESTIONS);
  const hiddenCount = Math.max(
    0,
    scopedQuestions.length - DEFAULT_VISIBLE_QUESTIONS
  );

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customText.trim()) return;
    dispatch({ type: "ADD_CUSTOM_QUESTION", text: customText });
    toast.success("Added custom client question");
    setCustomText("");
  };

  const emailOptions: EmailDraftOptions = React.useMemo(
    () => ({
      tone: emailTone,
      opening: emailOpening,
      closing: emailClosing,
    }),
    [emailTone, emailOpening, emailClosing]
  );

  const emailPreview = React.useMemo(
    () =>
      formatClientQuestionsEmail(analysis, "plain", questionScope, emailOptions),
    [analysis, questionScope, emailOptions]
  );

  const toneDefaults = DEFAULT_EMAIL_COPY[emailTone];
  const isCustomCopy =
    emailOpening !== toneDefaults.opening ||
    emailClosing !== toneDefaults.closing;

  const focusedQuestion = scopedQuestions[safeFocusIdx] ?? null;

  return (
    <div className="flex flex-col gap-5">
      {showToolbar ? (
        <QuestionsToolbar
          analysis={analysis}
          questionScope={questionScope}
          emailTone={emailTone}
          emailOpening={emailOpening}
          emailClosing={emailClosing}
          dispatch={dispatch}
        />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-muted-foreground">
          <span className="font-semibold text-foreground tabular-nums">
            {selectedCount} of {scopedQuestions.length} selected
          </span>{" "}
          (prioritized High Missing -&gt; High Unclear -&gt; Medium -&gt; Low)
        </div>

        <div
          role="group"
          aria-label="Questions view mode"
          className="no-print inline-flex rounded-full border border-border bg-secondary/70 p-0.5"
        >
          <button
            type="button"
            onClick={() => setViewMode("list")}
            className={`rounded-full px-3 py-0.5 text-[11px] font-medium transition-all ${
              viewMode === "list"
                ? "bg-card text-foreground shadow-2xs ring-1 ring-border"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            List
          </button>
          <button
            type="button"
            onClick={() => setViewMode("focus")}
            className={`rounded-full px-3 py-0.5 text-[11px] font-medium transition-all ${
              viewMode === "focus"
                ? "bg-card text-foreground shadow-2xs ring-1 ring-border"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Focus (1-by-1)
          </button>
        </div>
      </div>

      {scopedQuestions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card/70 p-6 text-center text-xs text-muted-foreground">
          {questionScope === "this_message_only" ? (
            <div className="flex flex-col items-center gap-2.5">
              <p>
                No contradictions or unclear phrases in this message. Switch to
                Full Intake to review unmentioned brief fields.
              </p>
              {fullIntakeCount > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="tactile-press h-7 rounded-full border-border bg-card px-3.5 text-xs shadow-none"
                  onClick={() =>
                    dispatch({
                      type: "SET_QUESTION_SCOPE",
                      scope: "full_intake",
                    })
                  }
                >
                  Switch to Full Intake ({fullIntakeCount})
                </Button>
              ) : null}
            </div>
          ) : (
            "All fields are confirmed or marked N/A. Add a custom question below if you still want to check anything with the client."
          )}
        </div>
      ) : viewMode === "focus" && focusedQuestion ? (
        <div className="paper-card flex flex-col gap-3 rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/75 pb-2.5">
            <span className="font-mono text-[11px] font-semibold text-foreground tabular-nums">
              Question {safeFocusIdx + 1} of {scopedQuestions.length}
            </span>
            <div className="no-print flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={safeFocusIdx === 0}
                onClick={() =>
                  setFocusState({
                    baseFocusedId: focusedQuestionId,
                    index: Math.max(0, safeFocusIdx - 1),
                  })
                }
                className="tactile-press h-7 gap-1 rounded-full border-border bg-card px-2.5 text-[11px] shadow-none"
              >
                <ArrowLeft className="size-3" />
                Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={safeFocusIdx >= scopedQuestions.length - 1}
                onClick={() =>
                  setFocusState({
                    baseFocusedId: focusedQuestionId,
                    index: Math.min(scopedQuestions.length - 1, safeFocusIdx + 1),
                  })
                }
                className="tactile-press h-7 gap-1 rounded-full border-border bg-card px-2.5 text-[11px] shadow-none"
              >
                Next
                <ArrowRight className="size-3" />
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="checkbox"
                checked={focusedQuestion.selected}
                onChange={() =>
                  dispatch({
                    type: "TOGGLE_QUESTION",
                    id: focusedQuestion.id,
                  })
                }
                aria-label={`Include question for ${FIELD_META_BY_ID[focusedQuestion.fieldId].label} in email`}
                className="size-4 accent-brand"
              />
              <span className="text-xs font-semibold text-foreground">
                {FIELD_META_BY_ID[focusedQuestion.fieldId].label}
              </span>
              <span className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">
                {PRIORITY_LABELS[focusedQuestion.priority]}
              </span>
              <StatusTag display={STATUS_DISPLAY[focusedQuestion.status]} />
            </div>

            {focusedQuestion.status === "missing" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="no-print tactile-press h-6 gap-1 rounded-full px-2.5 text-[11px] text-muted-foreground hover:text-foreground"
                onClick={() => {
                  dispatch({
                    type: "MARK_FIELD_NA",
                    fieldId: focusedQuestion.fieldId,
                  });
                  toast.success(
                    `Marked ${FIELD_META_BY_ID[focusedQuestion.fieldId].label} as N/A`
                  );
                }}
              >
                <CheckCheck className="size-3" />
                Already settled (N/A)
              </Button>
            ) : null}
          </div>

          <textarea
            rows={2}
            value={focusedQuestion.text}
            onChange={(e) =>
              dispatch({
                type: "EDIT_QUESTION",
                id: focusedQuestion.id,
                text: e.target.value,
              })
            }
            aria-label={`Edit focused question for ${FIELD_META_BY_ID[focusedQuestion.fieldId].label}`}
            className="w-full resize-y rounded-xl border border-input bg-background/65 px-3 py-2 text-xs leading-relaxed text-foreground focus:outline-none focus:ring-2 focus:ring-ring/25"
          />
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {visibleQuestions.map((q, index) => {
            const statusDisplay = STATUS_DISPLAY[q.status];
            const isFocused = focusedQuestionId === q.id;
            const meta = FIELD_META_BY_ID[q.fieldId];

            return (
              <div
                key={q.id}
                ref={(node) => {
                  questionRefs.current[q.id] = node;
                }}
                className={`flex scroll-mt-24 flex-col gap-2.5 rounded-xl border bg-card/90 p-3.5 transition-all ${
                  isFocused
                    ? "border-brand ring-1 ring-brand/45 shadow-xs"
                    : "border-border hover:bg-card"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      checked={q.selected}
                      onChange={() =>
                        dispatch({ type: "TOGGLE_QUESTION", id: q.id })
                      }
                      aria-label={`Select question for ${meta.label}`}
                      className="size-4 accent-brand"
                    />
                    <span className="text-xs font-semibold text-foreground">
                      {meta.label}
                    </span>
                    <span className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">
                      {PRIORITY_LABELS[q.priority]}
                    </span>
                    <StatusTag display={statusDisplay} />
                  </div>

                  <div className="no-print flex flex-wrap items-center gap-1">
                    {q.status === "missing" ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="tactile-press h-6 gap-1 rounded-full px-2.5 text-[11px] text-muted-foreground hover:text-foreground"
                        onClick={() => {
                          dispatch({
                            type: "MARK_FIELD_NA",
                            fieldId: q.fieldId,
                          });
                          toast.success(`Marked ${meta.label} as N/A`);
                        }}
                      >
                        <CheckCheck className="size-3" />
                        Already settled (N/A)
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="size-6 rounded-full p-0 text-muted-foreground hover:text-foreground"
                      disabled={index === 0}
                      aria-label="Move question up"
                      onClick={() =>
                        dispatch({
                          type: "REORDER_QUESTION",
                          id: q.id,
                          direction: "up",
                        })
                      }
                    >
                      <ArrowUp className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="size-6 rounded-full p-0 text-muted-foreground hover:text-foreground"
                      disabled={index === scopedQuestions.length - 1}
                      aria-label="Move question down"
                      onClick={() =>
                        dispatch({
                          type: "REORDER_QUESTION",
                          id: q.id,
                          direction: "down",
                        })
                      }
                    >
                      <ArrowDown className="size-3.5" />
                    </Button>
                  </div>
                </div>

                <input
                  type="text"
                  value={q.text}
                  onChange={(e) =>
                    dispatch({
                      type: "EDIT_QUESTION",
                      id: q.id,
                      text: e.target.value,
                    })
                  }
                  aria-label={`Edit question for ${meta.label}`}
                  className="w-full rounded-lg border border-input bg-background/65 px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/25"
                />
              </div>
            );
          })}

          {hiddenCount > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="no-print tactile-press h-8 gap-1.5 self-start rounded-full border-border bg-card px-4 text-xs shadow-none hover:bg-secondary"
              onClick={() => setShowAll((prev) => !prev)}
            >
              {effectiveShowAll ? (
                <>
                  <ChevronUp className="size-3.5" />
                  Show fewer questions
                </>
              ) : (
                <>
                  <ChevronDown className="size-3.5" />
                  Show {hiddenCount} more question{hiddenCount === 1 ? "" : "s"}
                </>
              )}
            </Button>
          ) : null}
        </div>
      )}

      <form
        onSubmit={handleAddCustom}
        className="no-print flex flex-col gap-2 sm:flex-row sm:items-center"
      >
        <input
          type="text"
          value={customText}
          onChange={(e) => setCustomText(e.target.value)}
          placeholder="Add custom question..."
          className="min-w-0 flex-1 rounded-full border border-input bg-card px-4 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/25"
        />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          className="tactile-press h-8 shrink-0 gap-1 rounded-full border-border bg-card px-4 text-xs font-medium shadow-none hover:bg-secondary"
        >
          <Plus className="size-3.5" />
          Add custom question
        </Button>
      </form>

      {/* Email Tone & Editable Opening/Closing + Draft Preview */}
      <div className="paper-card flex flex-col gap-3 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/75 pb-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-serif text-sm font-semibold text-foreground">
              Client Email Draft Preview
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {selectedCount} question{selectedCount === 1 ? "" : "s"}
            </span>
          </div>

          <div className="no-print flex flex-wrap items-center gap-1.5">
            {onOpenMergeDrawer ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onOpenMergeDrawer}
                className="tactile-press h-7 gap-1.5 rounded-full border-brand/40 bg-brand/8 px-3 text-[11px] font-medium text-foreground shadow-none hover:bg-brand/14"
              >
                <MessageSquarePlus className="size-3 text-brand" />
                Got a reply? Merge client answers
              </Button>
            ) : null}
            <div
              role="group"
              aria-label="Email tone"
              className="inline-flex rounded-full border border-border bg-secondary/70 p-0.5"
            >
              {(["professional", "friendly", "concise"] as const).map(
                (toneOpt) => (
                  <button
                    key={toneOpt}
                    type="button"
                    onClick={() =>
                      dispatch({ type: "SET_EMAIL_PREFS", tone: toneOpt })
                    }
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize transition-all ${
                      emailTone === toneOpt
                        ? "bg-card text-foreground shadow-2xs ring-1 ring-border"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {toneOpt}
                  </button>
                )
              )}
            </div>
            {isCustomCopy ? (
              <button
                type="button"
                onClick={() =>
                  dispatch({
                    type: "SET_EMAIL_PREFS",
                    opening: toneDefaults.opening,
                    closing: toneDefaults.closing,
                  })
                }
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
              >
                <RotateCcw className="size-3" />
                Reset text
              </button>
            ) : null}
          </div>
        </div>

        <div className="no-print grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="email-opening-input"
              className="font-mono text-[10px] font-medium tracking-wider text-muted-foreground uppercase"
            >
              Opening
            </label>
            <textarea
              id="email-opening-input"
              rows={2}
              value={emailOpening}
              onChange={(e) =>
                dispatch({
                  type: "SET_EMAIL_PREFS",
                  opening: e.target.value,
                })
              }
              className="w-full resize-y rounded-lg border border-input bg-background/65 px-2.5 py-1.5 text-xs leading-relaxed text-foreground focus:outline-none focus:ring-2 focus:ring-ring/25"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label
              htmlFor="email-closing-input"
              className="font-mono text-[10px] font-medium tracking-wider text-muted-foreground uppercase"
            >
              Closing
            </label>
            <textarea
              id="email-closing-input"
              rows={2}
              value={emailClosing}
              onChange={(e) =>
                dispatch({
                  type: "SET_EMAIL_PREFS",
                  closing: e.target.value,
                })
              }
              className="w-full resize-y rounded-lg border border-input bg-background/65 px-2.5 py-1.5 text-xs leading-relaxed text-foreground focus:outline-none focus:ring-2 focus:ring-ring/25"
            />
          </div>
        </div>

        <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-foreground">
          {emailPreview}
        </pre>
      </div>
    </div>
  );
}
