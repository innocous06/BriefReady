"use client";

import * as React from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Copy,
  Plus,
} from "lucide-react";
import type { BriefAnalysis } from "@/lib/types/brief";
import { FIELD_META_BY_ID } from "@/lib/rules/schema";
import {
  filterQuestionsByScope,
  formatClientQuestionsEmail,
  type ExportFormat,
  type QuestionScope,
} from "@/lib/engine/exportFormat";
import type { WorkspaceAction } from "@/lib/engine/reducer";
import { PRIORITY_LABELS, STATUS_DISPLAY } from "@/components/statusStyles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface QuestionsPanelProps {
  analysis: BriefAnalysis;
  questionScope: QuestionScope;
  focusedQuestionId: string | null;
  dispatch: React.Dispatch<WorkspaceAction>;
}

const DEFAULT_VISIBLE_QUESTIONS = 7;

export function QuestionsPanel({
  analysis,
  questionScope,
  focusedQuestionId,
  dispatch,
}: QuestionsPanelProps) {
  const [showAll, setShowAll] = React.useState(false);
  const [customText, setCustomText] = React.useState("");
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const questionRefs = React.useRef<Record<string, HTMLDivElement | null>>({});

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
  const effectiveShowAll = showAll || focusedIndex >= DEFAULT_VISIBLE_QUESTIONS;
  const selectedCount = scopedQuestions.filter((q) => q.selected).length;
  const visibleQuestions = effectiveShowAll
    ? scopedQuestions
    : scopedQuestions.slice(0, DEFAULT_VISIBLE_QUESTIONS);
  const hiddenCount = Math.max(
    0,
    scopedQuestions.length - DEFAULT_VISIBLE_QUESTIONS
  );

  const handleCopy = async (format: ExportFormat) => {
    const key = `questions_${format}`;
    if (!navigator.clipboard?.writeText) {
      setCopiedKey(`${key}_error`);
      setTimeout(() => {
        setCopiedKey((current) => (current === `${key}_error` ? null : current));
      }, 2000);
      return;
    }
    try {
      await navigator.clipboard.writeText(
        formatClientQuestionsEmail(analysis, format, questionScope)
      );
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      setCopiedKey(`${key}_error`);
      setTimeout(() => {
        setCopiedKey((current) => (current === `${key}_error` ? null : current));
      }, 2000);
    }
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customText.trim()) return;
    dispatch({ type: "ADD_CUSTOM_QUESTION", text: customText });
    setCustomText("");
  };

  const emailPreview = React.useMemo(
    () => formatClientQuestionsEmail(analysis, "plain", questionScope),
    [analysis, questionScope]
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="group"
          aria-label="Question scope"
          className="inline-flex w-full flex-wrap rounded-md border border-border bg-muted/60 p-0.5 sm:w-fit"
        >
          <button
            type="button"
            onClick={() =>
              dispatch({ type: "SET_QUESTION_SCOPE", scope: "full_intake" })
            }
            className={`flex-1 rounded px-2.5 py-1 text-xs font-medium transition-colors sm:flex-initial ${
              questionScope === "full_intake"
                ? "bg-background text-foreground shadow-xs"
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
            className={`flex-1 rounded px-2.5 py-1 text-xs font-medium transition-colors sm:flex-initial ${
              questionScope === "this_message_only"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            This Message Only ({thisMessageCount})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            disabled={selectedCount === 0}
            onClick={() => handleCopy("plain")}
          >
            {copiedKey === "questions_plain" ? (
              <>
                <Check className="size-3.5" />
                Copied!
              </>
            ) : copiedKey === "questions_plain_error" ? (
              <>
                <Copy className="size-3.5" />
                Clipboard blocked
              </>
            ) : (
              <>
                <Copy className="size-3.5" />
                Copy Plain Text
              </>
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            disabled={selectedCount === 0}
            onClick={() => handleCopy("markdown")}
          >
            {copiedKey === "questions_markdown" ? (
              <>
                <Check className="size-3.5" />
                Copied!
              </>
            ) : copiedKey === "questions_markdown_error" ? (
              <>
                <Copy className="size-3.5" />
                Clipboard blocked
              </>
            ) : (
              <>
                <Copy className="size-3.5" />
                Copy Markdown
              </>
            )}
          </Button>
        </div>
      </div>

      <div className="text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">
          {selectedCount} of {scopedQuestions.length} selected
        </span>{" "}
        (prioritized High Missing -&gt; High Unclear -&gt; Medium -&gt; Low)
      </div>

      {scopedQuestions.length === 0 ? (
        <div className="rounded-md border border-dashed border-border bg-background p-5 text-center text-xs text-muted-foreground">
          {questionScope === "this_message_only" ? (
            <div className="flex flex-col items-center gap-2">
              <p>
                No contradictions or unclear phrases in this message. Switch to
                Full Intake to review unmentioned brief fields.
              </p>
              {fullIntakeCount > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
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
      ) : (
        <div className="flex flex-col gap-2">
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
                className={`flex flex-col gap-2 rounded-md border bg-background p-2.5 ${
                  isFocused
                    ? "border-foreground ring-1 ring-foreground"
                    : "border-border"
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
                      className="size-4 accent-foreground"
                    />
                    <span className="text-xs font-medium text-foreground">
                      {meta.label}
                    </span>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {PRIORITY_LABELS[q.priority]}
                    </Badge>
                    <Badge
                      variant="outline"
                      className={`text-[10px] ${statusDisplay.badgeClass}`}
                    >
                      {statusDisplay.label}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    {q.status === "missing" ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                        onClick={() =>
                          dispatch({
                            type: "MARK_FIELD_NA",
                            fieldId: q.fieldId,
                          })
                        }
                      >
                        <CheckCheck className="size-3" />
                        Already settled (N/A)
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="size-6 p-0"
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
                      className="size-6 p-0"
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
                  className="w-full rounded border border-input bg-card px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
            );
          })}

          {hiddenCount > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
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
        className="flex flex-col gap-2 sm:flex-row sm:items-center"
      >
        <input
          type="text"
          value={customText}
          onChange={(e) => setCustomText(e.target.value)}
          placeholder="Add custom question..."
          className="min-w-0 flex-1 rounded border border-input bg-background px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          className="h-8 shrink-0 gap-1 text-xs"
        >
          <Plus className="size-3.5" />
          Add custom question
        </Button>
      </form>

      <div className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/40 p-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-foreground">
            Client Email Draft Preview
          </span>
          <span className="font-mono text-[11px] text-muted-foreground">
            {selectedCount} question{selectedCount === 1 ? "" : "s"}
          </span>
        </div>
        <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-foreground">
          {emailPreview}
        </pre>
      </div>
    </div>
  );
}
