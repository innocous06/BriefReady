"use client";

import * as React from "react";
import { Check, Copy, X } from "lucide-react";
import { toast } from "sonner";
import {
  CLIPBOARD_FALLBACK_EVENT,
  type ClipboardFallbackDetail,
} from "@/lib/engine/clipboard";
import { Button } from "@/components/ui/button";

export function ClipboardModal() {
  const [detail, setDetail] = React.useState<ClipboardFallbackDetail | null>(
    null
  );
  const [copiedRetry, setCopiedRetry] = React.useState(false);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    const handler = (event: Event) => {
      const custom = event as CustomEvent<ClipboardFallbackDetail>;
      if (custom.detail?.text !== undefined) {
        setDetail(custom.detail);
        setCopiedRetry(false);
      }
    };
    window.addEventListener(CLIPBOARD_FALLBACK_EVENT, handler);
    return () => window.removeEventListener(CLIPBOARD_FALLBACK_EVENT, handler);
  }, []);

  React.useEffect(() => {
    if (!detail) return;
    const raf = window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDetail(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [detail]);

  if (!detail) return null;

  const handleSelectAndRetryCopy = async () => {
    const el = textareaRef.current;
    if (el) {
      el.focus();
      el.select();
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(detail.text);
        setCopiedRetry(true);
        toast.success("Copied to clipboard");
        return;
      }
    } catch {
      // Clipboard API remains blocked; keep text selected for manual Ctrl+C
    }
    toast.info("Press Ctrl+C (Cmd+C on Mac) to copy the selected text.");
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="clipboard-fallback-title"
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={() => setDetail(null)}
    >
      <div
        className="paper-card flex w-full max-w-2xl flex-col gap-3 rounded-2xl p-5 text-foreground shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border pb-3">
          <div className="flex flex-col gap-0.5">
            <h2
              id="clipboard-fallback-title"
              className="font-serif text-base font-semibold text-foreground"
            >
              {detail.title}
            </h2>
            <p className="text-xs text-muted-foreground">
              Browser clipboard access was blocked. Text below is pre-selected
              - press Ctrl+C (or Cmd+C) to copy cleanly.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Close export modal"
            onClick={() => setDetail(null)}
            className="size-8 rounded-full p-0 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </Button>
        </div>

        <textarea
          ref={textareaRef}
          readOnly
          value={detail.text}
          aria-label="Exportable text output"
          onFocus={(e) => e.currentTarget.select()}
          className="min-h-[260px] w-full resize-y rounded-xl border border-input bg-background p-3.5 font-mono text-xs leading-relaxed text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        />

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleSelectAndRetryCopy()}
            className="tactile-press h-8 gap-1.5 rounded-full border-border bg-card px-3.5 text-xs"
          >
            {copiedRetry ? (
              <>
                <Check className="size-3.5 text-[#2B7A58] dark:text-[#59C39F]" />
                Copied
              </>
            ) : (
              <>
                <Copy className="size-3.5 text-muted-foreground" />
                Select All &amp; Copy
              </>
            )}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => setDetail(null)}
            className="tactile-press h-8 rounded-full bg-brand px-4 text-xs font-medium text-brand-foreground"
          >
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}
