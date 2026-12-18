"use client";

import * as React from "react";

const INTRO_SEEN_KEY = "briefready_intro_seen";

const MICRO_CHECKS = [
  { num: "01", label: "Local PII masking" },
  { num: "02", label: "Verbatim quote grounding" },
  { num: "03", label: "0% silent assumptions" },
] as const;

export function IntroLoader() {
  const [tickIndex, setTickIndex] = React.useState(0);
  const [exiting, setExiting] = React.useState(false);
  const [unmounted, setUnmounted] = React.useState(false);
  const exitTimerRef = React.useRef<number | null>(null);

  const dismiss = React.useCallback((immediate = false) => {
    try {
      sessionStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      // Ignore storage errors
    }
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    if (immediate) {
      document.documentElement.setAttribute("data-intro-done", "1");
      setUnmounted(true);
      return;
    }
    setExiting(true);
    exitTimerRef.current = window.setTimeout(() => {
      document.documentElement.setAttribute("data-intro-done", "1");
      setUnmounted(true);
      exitTimerRef.current = null;
    }, 280);
  }, []);

  React.useEffect(() => {
    let alreadySeen = false;
    let reducedMotion = false;
    try {
      alreadySeen = sessionStorage.getItem(INTRO_SEEN_KEY) === "1";
    } catch {
      alreadySeen = false;
    }
    if (typeof window !== "undefined" && window.matchMedia) {
      reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches;
    }

    if (alreadySeen || reducedMotion) {
      const raf = window.requestAnimationFrame(() => dismiss(true));
      return () => window.cancelAnimationFrame(raf);
    }

    const t1 = window.setTimeout(() => setTickIndex(1), 240);
    const t2 = window.setTimeout(() => setTickIndex(2), 660);
    const t3 = window.setTimeout(() => setTickIndex(3), 1080);
    const tExit = window.setTimeout(() => dismiss(false), 1520);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        dismiss(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.clearTimeout(tExit);
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [dismiss]);

  if (unmounted) return null;

  return (
    <div
      id="briefready-intro-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="BriefReady workspace introduction"
      onClick={() => dismiss(true)}
      className={`studio-grid-surface fixed inset-0 z-50 flex cursor-pointer flex-col items-center justify-center px-6 transition-all duration-300 ease-out ${
        exiting
          ? "pointer-events-none -translate-y-2 opacity-0"
          : "translate-y-0 opacity-100"
      }`}
    >
      {/* 1px horizontal warm amber scan line sweeping across the frame */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-20 overflow-hidden"
      >
        <div className="animate-intro-scan h-px w-full bg-[#9E6118]/75 dark:bg-[#E0A055]/80" />
      </div>

      <div className="relative flex w-full max-w-md flex-col items-center gap-6 text-center">
        <div className="flex flex-col items-center gap-1.5">
          <span className="font-mono text-[10px] tracking-[0.24em] text-muted-foreground uppercase">
            Team AXILLA
          </span>
          <h2 className="font-serif text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">
            BriefReady
          </h2>
        </div>

        <ol className="flex w-full max-w-xs flex-col gap-2 border-y border-border/80 py-4 text-left font-mono text-xs">
          {MICRO_CHECKS.map((item, idx) => {
            const done = tickIndex > idx;
            const active = tickIndex === idx;
            return (
              <li
                key={item.num}
                className={`flex items-center justify-between gap-3 transition-opacity duration-200 ${
                  done
                    ? "opacity-100 text-foreground"
                    : active
                    ? "opacity-90 text-foreground"
                    : "opacity-35 text-muted-foreground"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <span className="text-[10px] text-muted-foreground">
                    {item.num}
                  </span>
                  <span>{item.label}</span>
                </span>
                <span
                  className={`text-[10px] font-semibold ${
                    done
                      ? "text-[#2B7A58] dark:text-[#59C39F]"
                      : "text-muted-foreground"
                  }`}
                >
                  {done ? "[OK]" : "..."}
                </span>
              </li>
            );
          })}
        </ol>

        <span className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">
          Click anywhere or press Esc to skip
        </span>
      </div>
    </div>
  );
}
