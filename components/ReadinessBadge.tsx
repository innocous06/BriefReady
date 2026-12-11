"use client";

import * as React from "react";
import { Moon, Sun, ShieldCheck, AlertTriangle } from "lucide-react";
import type { BriefAnalysis } from "@/lib/types/brief";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  isDark: boolean;
  onToggleTheme: () => void;
}

export function ReadinessBadge({
  analysis,
  fallbackReason,
  forceFallback,
  onToggleFallback,
  isDark,
  onToggleTheme,
}: ReadinessBadgeProps) {
  const score = analysis?.readinessScore ?? 0;
  const earned = analysis?.weightedEarned ?? 0;
  const total = analysis?.weightedTotal ?? 27;
  const isFallbackMode = analysis ? analysis.mode === "fallback" : forceFallback;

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
