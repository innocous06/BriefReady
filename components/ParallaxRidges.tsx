"use client";

import * as React from "react";
import { ArrowDown } from "lucide-react";

const HERO_LETTERS = [
  { char: "B", baseY: -8, depth: 92 },
  { char: "R", baseY: 6, depth: 70 },
  { char: "I", baseY: -12, depth: 108 },
  { char: "E", baseY: 4, depth: 82 },
  { char: "F", baseY: -6, depth: 100 },
  { char: "R", baseY: 8, depth: 76 },
  { char: "E", baseY: -10, depth: 112 },
  { char: "A", baseY: 2, depth: 86 },
  { char: "D", baseY: -8, depth: 96 },
  { char: "Y", baseY: 6, depth: 72 },
] as const;

export function ParallaxRidges({
  onScrollCueClick,
}: {
  onScrollCueClick?: () => void;
}) {
  const heroRef = React.useRef<HTMLElement>(null);

  React.useEffect(() => {
    const el = heroRef.current;
    if (!el) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) {
      el.style.setProperty("--p", "0");
      return;
    }

    let rafId: number | null = null;
    const updateProgress = () => {
      rafId = null;
      const travel = Math.max(360, el.offsetHeight * 0.85);
      const raw = window.scrollY / travel;
      const clamped = Math.min(1, Math.max(0, raw));
      el.style.setProperty("--p", clamped.toFixed(4));
    };

    const onScroll = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(updateProgress);
      }
    };

    updateProgress();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    <section
      ref={heroRef}
      style={{ ["--p" as string]: "0" }}
      className="relative overflow-hidden border-b border-border/80 pt-10 sm:pt-14"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col items-center text-center">
          <p className="font-mono text-[11px] font-medium tracking-[0.2em] text-muted-foreground uppercase">
            Scope redliner for messy client requests
          </p>

          {/* Oversized staggered serif wordmark receding behind layered SVG waves */}
          <div
            aria-label="BRIEFREADY"
            className="relative z-10 mt-6 flex w-full select-none items-baseline justify-center gap-0.5 sm:mt-8 sm:gap-1.5"
            style={{
              opacity: "calc(1 - var(--p, 0) * 0.45)",
            }}
          >
            {HERO_LETTERS.map((item, idx) => (
              <span
                key={`${item.char}-${idx}`}
                className="inline-block font-serif text-[clamp(2.8rem,10.5vw,8.4rem)] leading-[0.88] font-semibold tracking-tight text-foreground will-change-transform"
                style={{
                  transform: `translate3d(0, calc(${item.baseY}px + var(--p, 0) * ${item.depth}px), 0)`,
                }}
              >
                {item.char}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Multi-layer continuous tiling paper waves with vertical scroll parallax */}
      <div
        aria-hidden="true"
        className="pointer-events-none relative -mt-8 h-32 w-full overflow-hidden sm:-mt-12 sm:h-44"
      >
        {/* Back wave (200% width periodic path sliding continuously left) */}
        <div
          className="absolute inset-0 z-10 will-change-transform"
          style={{
            transform: "translate3d(0, calc(var(--p, 0) * -10px), 0)",
          }}
        >
          <svg
            viewBox="0 0 2880 200"
            preserveAspectRatio="none"
            className="animate-wave-back h-full w-[200%] will-change-transform"
          >
            <path
              d="M0,112 C240,68 480,68 720,112 C960,156 1200,156 1440,112 C1680,68 1920,68 2160,112 C2400,156 2640,156 2880,112 L2880,200 L0,200 Z"
              fill="var(--secondary)"
              stroke="var(--border)"
              strokeWidth="1.3"
            />
          </svg>
        </div>

        {/* Mid wave sliding right */}
        <div
          className="absolute inset-0 z-20 will-change-transform"
          style={{
            transform: "translate3d(0, calc(var(--p, 0) * -22px), 0)",
          }}
        >
          <svg
            viewBox="0 0 2880 200"
            preserveAspectRatio="none"
            className="animate-wave-mid h-full w-[200%] will-change-transform"
          >
            <path
              d="M0,132 C240,170 480,170 720,132 C960,94 1200,94 1440,132 C1680,170 1920,170 2160,132 C2400,94 2640,94 2880,132 L2880,200 L0,200 Z"
              fill="var(--muted)"
              stroke="var(--border)"
              strokeWidth="1.3"
            />
          </svg>
        </div>

        {/* Front wave matching page paper surface */}
        <div
          className="absolute inset-0 z-30 will-change-transform"
          style={{
            transform: "translate3d(0, calc(var(--p, 0) * -36px), 0)",
          }}
        >
          <svg
            viewBox="0 0 2880 200"
            preserveAspectRatio="none"
            className="animate-wave-front h-full w-[200%] will-change-transform"
          >
            <path
              d="M0,152 C80,126 160,126 240,152 C320,178 400,178 480,152 C560,126 640,126 720,152 C800,178 880,178 960,152 C1040,126 1120,126 1200,152 C1280,178 1360,178 1440,152 C1520,126 1600,126 1680,152 C1760,178 1840,178 1920,152 C2000,126 2080,126 2160,152 C2240,178 2320,178 2400,152 C2480,126 2560,126 2640,152 C2720,178 2800,178 2880,152 L2880,200 L0,200 Z"
              fill="var(--background)"
              stroke="var(--brand)"
              strokeOpacity="0.45"
              strokeWidth="1.4"
            />
          </svg>
        </div>
      </div>

      {/* Crisp foreground ledge below wave crest */}
      <div className="relative z-30 bg-background pb-8 pt-2">
        <div className="mx-auto flex max-w-4xl flex-col items-center gap-4 px-4 text-center sm:px-6">
          <p className="max-w-xl font-sans text-base leading-relaxed text-muted-foreground sm:text-lg">
            The AI may suggest. Deterministic code checks grounding and safety.
            The human signs off.
          </p>

          <button
            type="button"
            onClick={onScrollCueClick}
            className="tactile-press inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 font-mono text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowDown className="size-3" />
            <span>Scroll to audit a request</span>
          </button>
        </div>
      </div>
    </section>
  );
}
