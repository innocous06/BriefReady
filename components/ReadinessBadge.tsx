"use client";

import * as React from "react";
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Moon,
  ShieldCheck,
  Sun,
} from "lucide-react";
import type { BriefAnalysis } from "@/lib/types/brief";
import { Badge } from "@/components/ui/badge";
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
  analysis: BriefAnalysis | null;
  fallbackReason?: string;
  forceFallback: boolean;
  onToggleFallback: (checked: boolean) => void;
  customApiKey: string;
  onSaveCustomApiKey: (nextKey: string) => void;
  onClearCustomApiKey: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

export function ReadinessBadge({
  analysis,
  fallbackReason,
  forceFallback,
  onToggleFallback,
  customApiKey,
  onSaveCustomApiKey,
  onClearCustomApiKey,
  isDark,
  onToggleTheme,
}: ReadinessBadgeProps) {
  const [keyPopoverOpen, setKeyPopoverOpen] = React.useState(false);
  const [draftKey, setDraftKey] = React.useState(customApiKey);
  const [showKey, setShowKey] = React.useState(false);
  const [keyError, setKeyError] = React.useState<string | null>(null);

  const hasCustomKey = customApiKey.trim().length > 0;
  const score = analysis?.readinessScore ?? 0;
  const earned = analysis?.weightedEarned ?? 0;
  const total = analysis?.weightedTotal ?? 27;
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
    <header className="border-b border-border bg-card">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3.5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-foreground">
                BriefReady
              </h1>
              <Badge
                variant="outline"
                className="font-mono text-[11px] font-medium"
              >
                Team AXILLA
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Scope Redliner for Freelancers
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {analysis ? (
            <div className="flex items-center gap-2.5 rounded-md border border-border bg-background px-3 py-1.5">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-foreground">
                    Readiness:
                  </span>
                  <span className="font-mono font-semibold text-foreground">
                    {score}% ({earned}/{total} pts)
                  </span>
                </div>
                <div
                  className="h-1.5 w-36 overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-valuenow={score}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Brief Readiness Score"
                >
                  <div
                    className="h-full bg-foreground transition-all duration-200"
                    style={{ width: `${Math.min(100, Math.max(0, score))}%` }}
                  />
                </div>
              </div>
            </div>
          ) : null}

          <Tooltip>
            <TooltipTrigger
              render={
                <div
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                    isFallbackMode
                      ? "border-amber-700/35 bg-amber-500/14 text-amber-950 dark:border-amber-400/40 dark:bg-amber-500/18 dark:text-amber-200"
                      : "border-emerald-700/35 bg-emerald-500/12 text-emerald-900 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-200"
                  }`}
                />
              }
            >
              {isFallbackMode ? (
                <AlertTriangle className="size-3.5 shrink-0" />
              ) : (
                <ShieldCheck className="size-3.5 shrink-0" />
              )}
              <span>
                {isFallbackMode
                  ? "Rule-Only Fallback (Reduced Mode)"
                  : "Hybrid AI + Code Guards"}
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {isFallbackMode
                ? fallbackReason ||
                  "Running 100% locally in your browser. Items require human confirmation."
                : "Gemini 3.5 Flash Lite extracts structured JSON; deterministic code verifies quotes and safety."}
            </TooltipContent>
          </Tooltip>

          <label className="flex max-w-full cursor-pointer items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground">
            <Switch
              checked={forceFallback}
              onCheckedChange={onToggleFallback}
              aria-label="Simulate AI Outage (Fallback Mode)"
            />
            <span className="leading-snug">Simulate AI Outage (Fallback Mode)</span>
          </label>

          <Popover open={keyPopoverOpen} onOpenChange={handleOpenChange}>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label="Configure temporary Gemini API key"
                  className={`gap-1.5 text-xs ${
                    hasCustomKey
                      ? "border-emerald-700/45 bg-emerald-500/10 text-emerald-900 dark:border-emerald-400/45 dark:bg-emerald-500/15 dark:text-emerald-200"
                      : ""
                  }`}
                />
              }
            >
              <KeyRound className="size-3.5" />
              <span>{hasCustomKey ? "Custom Key" : "API Key"}</span>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-3.5">
              <form onSubmit={handleSaveKey} className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    Custom Gemini API Key
                  </span>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    Session Only
                  </Badge>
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
                    className="h-8 w-full rounded-md border border-input bg-background pr-8 pl-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    aria-label={showKey ? "Hide API key" : "Show API key"}
                    className="absolute right-2 text-muted-foreground hover:text-foreground"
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
                    className="h-7 px-2 text-xs text-muted-foreground"
                  >
                    Use Default
                  </Button>
                  <Button type="submit" size="sm" className="h-7 px-3 text-xs">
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
            className="gap-1.5"
          >
            {isDark ? (
              <>
                <Sun className="size-3.5" />
                <span className="hidden sm:inline">Light</span>
              </>
            ) : (
              <>
                <Moon className="size-3.5" />
                <span className="hidden sm:inline">Dark</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </header>
  );
}
