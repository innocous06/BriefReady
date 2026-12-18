"use client";

import * as React from "react";
import Link from "next/link";
import {
  ClipboardPaste,
  Eye,
  EyeOff,
  KeyRound,
  Moon,
  Sun,
} from "lucide-react";
import type { BriefAnalysis } from "@/lib/types/brief";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface ReadinessBadgeProps {
  headerRef?: React.Ref<HTMLElement>;
  analysis: BriefAnalysis | null;
  fallbackReason?: string;
  forceFallback: boolean;
  onToggleFallback: (checked: boolean) => void;
  customApiKey: string;
  onSaveCustomApiKey: (nextKey: string) => void;
  onClearCustomApiKey: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onPasteNew?: () => void;
  isInputExpanded?: boolean;
}

export function ReadinessBadge({
  headerRef,
  analysis,
  fallbackReason,
  forceFallback,
  onToggleFallback,
  customApiKey,
  onSaveCustomApiKey,
  onClearCustomApiKey,
  isDark,
  onToggleTheme,
  onPasteNew,
  isInputExpanded = false,
}: ReadinessBadgeProps) {
  const [keyPopoverOpen, setKeyPopoverOpen] = React.useState(false);
  const [draftKey, setDraftKey] = React.useState(customApiKey);
  const [showKey, setShowKey] = React.useState(false);
  const [keyError, setKeyError] = React.useState<string | null>(null);

  const hasCustomKey = customApiKey.trim().length > 0;
  const isFallbackMode = analysis ? analysis.mode === "fallback" : forceFallback;

  const handleOpenChange = (open: boolean) => {
    setKeyPopoverOpen(open);
    if (open) {
      setDraftKey(customApiKey);
      setShowKey(false);
      setKeyError(null);
    }
  };

  const handleSaveKey = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftKey.trim();
    if (!trimmed) {
      onClearCustomApiKey();
      setKeyPopoverOpen(false);
      return;
    }
    if (trimmed.length < 10 || trimmed.length > 256 || /\s/.test(trimmed)) {
      setKeyError("Enter a valid key (10-256 characters, no spaces).");
      return;
    }
    setKeyError(null);
    onSaveCustomApiKey(trimmed);
    setKeyPopoverOpen(false);
  };

  return (
    <header
      ref={headerRef}
      className="no-print sticky top-0 z-30 shrink-0 border-b border-border bg-card"
    >
      <div className="mx-auto max-w-4xl px-4 py-2.5 sm:px-6 xl:max-w-[1360px]">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap">
          <div className="flex items-baseline gap-2.5">
            <Link
              href="/"
              className="font-serif text-lg font-semibold tracking-tight text-foreground transition-opacity hover:opacity-80 sm:text-[20px]"
            >
              BriefReady
            </Link>
            <span className="hidden border-l border-border pl-2.5 font-mono text-[10px] font-medium tracking-wider text-muted-foreground uppercase sm:inline-block">
              Team AXILLA
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap sm:gap-2">
            <Tooltip>
              <TooltipTrigger
                render={
                  <div className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-background/70 px-2.5 font-mono text-[10px] font-medium text-foreground transition-colors" />
                }
              >
                <span
                  aria-hidden="true"
                  className={`size-1.5 shrink-0 rounded-full ${
                    isFallbackMode
                      ? "bg-[#9E6118] dark:bg-[#E0A055]"
                      : "bg-[#2B7A58] dark:bg-[#59C39F]"
                  }`}
                />
                <span>{isFallbackMode ? "Fallback" : "Hybrid"}</span>
              </TooltipTrigger>
              <TooltipContent>
                {isFallbackMode
                  ? fallbackReason ||
                    "Running 100% locally in your browser. Items require human confirmation."
                  : "Pass-1 gemini-3.5-flash-lite extracts JSON, Pass-2 gemini-decision-2 audits hidden scope, and deterministic code checks quotes and safety."}
              </TooltipContent>
            </Tooltip>

            <label className="tactile-press inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background/70 px-2.5 text-[11px] font-medium text-foreground hover:bg-secondary/70">
              <Switch
                size="sm"
                checked={forceFallback}
                onCheckedChange={onToggleFallback}
                aria-label="Simulate AI Outage (Fallback Mode)"
              />
              <span className="hidden whitespace-nowrap leading-none sm:inline">
                Offline
              </span>
            </label>

            <Popover open={keyPopoverOpen} onOpenChange={handleOpenChange}>
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label="Configure temporary Gemini API key"
                    className="tactile-press h-7 gap-1.5 rounded-full border-border bg-background/70 px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary/70"
                  />
                }
              >
                {hasCustomKey ? (
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-[#2B7A58] dark:bg-[#59C39F]"
                  />
                ) : (
                  <KeyRound className="size-3 shrink-0 text-muted-foreground" />
                )}
                <span className="hidden sm:inline">
                  {hasCustomKey ? "Custom Key" : "API Key"}
                </span>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                className="w-80 rounded-2xl border border-border bg-popover p-4 shadow-xl"
              >
                <form
                  onSubmit={handleSaveKey}
                  className="flex flex-col gap-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Custom Gemini API Key
                    </span>
                    <span className="inline-flex h-5 items-center rounded-full border border-border px-2 py-0.5 font-mono text-[10px] font-medium text-foreground">
                      Session Only
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Temporary override if testers hit shared RPM limits. Stored
                    only in this browser tab (sessionStorage) and never saved on
                    our servers.
                  </p>
                  <div className="relative flex items-center">
                    <input
                      type={showKey ? "text" : "password"}
                      value={draftKey}
                      onChange={(e) => {
                        setDraftKey(e.target.value);
                        if (keyError) setKeyError(null);
                      }}
                      placeholder="AIza..."
                      autoComplete="off"
                      spellCheck={false}
                      aria-label="Temporary Gemini API key"
                      className="h-8 w-full rounded-xl border border-input bg-background pr-8 pl-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((prev) => !prev)}
                      aria-label={showKey ? "Hide API key" : "Show API key"}
                      className="absolute right-2.5 text-muted-foreground hover:text-foreground"
                    >
                      {showKey ? (
                        <EyeOff className="size-3.5" />
                      ) : (
                        <Eye className="size-3.5" />
                      )}
                    </button>
                  </div>
                  {keyError ? (
                    <p className="text-[11px] text-destructive">{keyError}</p>
                  ) : null}
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={!hasCustomKey && !draftKey.trim()}
                      onClick={() => {
                        setDraftKey("");
                        setKeyError(null);
                        onClearCustomApiKey();
                        setKeyPopoverOpen(false);
                      }}
                      className="h-7 rounded-full px-2.5 text-xs text-muted-foreground"
                    >
                      Use Default
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      className="h-7 rounded-full bg-brand px-3.5 text-xs text-brand-foreground hover:brightness-110"
                    >
                      Save Key
                    </Button>
                  </div>
                </form>
              </PopoverContent>
            </Popover>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onToggleTheme}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              className="tactile-press h-7 gap-1.5 rounded-full border-border bg-background/70 px-2.5 text-[11px] font-medium shadow-none hover:bg-secondary/70"
            >
              {isDark ? (
                <Sun className="size-3.5 text-[#E0A055]" />
              ) : (
                <Moon className="size-3.5 text-muted-foreground" />
              )}
              <span className="sr-only">
                {isDark ? "Light" : "Dark"}
              </span>
            </Button>

            {analysis && onPasteNew ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onPasteNew}
                className="tactile-press h-7 gap-1.5 rounded-full border-border bg-card px-3 text-[11px] font-medium text-foreground shadow-none hover:bg-secondary"
              >
                <ClipboardPaste className="size-3 text-muted-foreground" />
                <span>{isInputExpanded ? "Hide Input" : "Paste New"}</span>
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </header>
  );
}
