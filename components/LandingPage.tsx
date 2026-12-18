"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, Lock, Moon, Sun } from "lucide-react";
import { SAMPLE_REQUESTS, type SampleRequest } from "@/lib/rules/samples";
import { maskPII } from "@/lib/engine/masker";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";
import { MAX_REQUEST_CHARS, MAX_THREAD_CHARS } from "@/lib/engine/analyzeClient";
import { parseMessageThread } from "@/lib/engine/threadParser";
import { useBriefReadyTheme } from "@/lib/theme";
import { IntroLoader } from "@/components/IntroLoader";
import { ParallaxRidges } from "@/components/ParallaxRidges";
import { PipelineOverview } from "@/components/PipelineOverview";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const PENDING_INTAKE_KEY = "briefready_pending_intake";
const PROJECT_TYPES = ["Website", "E-commerce", "Web App", "Portfolio"] as const;
type ProjectType = (typeof PROJECT_TYPES)[number];

interface BakeryClauseDemo {
  id: string;
  fieldLabel: string;
  statusLabel: string;
  statusBadgeClass: string;
  slice: string;
  risk: string;
  decide: string;
}

const BAKERY_DEMO_TEXT =
  "Hi, I need a modern website for my bakery.\nWe want 5 pages and it should be live by 10 May.\nWe don't need a blog yet.\nBudget is flexible, we can talk.";

function buildBakerySliceLabel(phrase: string): string {
  const start = BAKERY_DEMO_TEXT.indexOf(phrase);
  if (start === -1) return `slice: "${phrase}"`;
  return `slice[${start}..${start + phrase.length}]: "${phrase}"`;
}

const BAKERY_CLAUSSES: Record<string, BakeryClauseDemo> = {
  modern: {
    id: "modern",
    fieldLabel: "Design References",
    statusLabel: "Unclear",
    statusBadgeClass:
      "border-[#9E6118]/30 bg-[#F4E9D8] text-[#8F5512] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/18 dark:text-[#E0A055]",
    slice: buildBakerySliceLabel("modern"),
    risk: 'Subjective term "modern" leaves visual polish open to rework later.',
    decide: "Ask for 2-3 reference URLs and layout likes before quoting.",
  },
  pages: {
    id: "pages",
    fieldLabel: "Pages & Sections",
    statusLabel: "Confirmed",
    statusBadgeClass:
      "border-[#2B7A58]/30 bg-[#2B7A58]/10 text-[#2B7A58] dark:border-[#59C39F]/35 dark:bg-[#59C39F]/16 dark:text-[#59C39F]",
    slice: buildBakerySliceLabel("5 pages"),
    risk: "Verbatim match inside masked text with no vague or negated markers.",
    decide: "Locked into deliverables once client confirms the 5 page names.",
  },
  deadline: {
    id: "deadline",
    fieldLabel: "Launch Deadline",
    statusLabel: "Confirmed",
    statusBadgeClass:
      "border-[#2B7A58]/30 bg-[#2B7A58]/10 text-[#2B7A58] dark:border-[#59C39F]/35 dark:bg-[#59C39F]/16 dark:text-[#59C39F]",
    slice: buildBakerySliceLabel("live by 10 May"),
    risk: "Concrete launch date verified word-for-word against the client message.",
    decide: "Confirmed baseline deadline; verify year and content handoff date.",
  },
  blog: {
    id: "blog",
    fieldLabel: "Core Features",
    statusLabel: "Unclear",
    statusBadgeClass:
      "border-[#9E6118]/30 bg-[#F4E9D8] text-[#8F5512] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/18 dark:text-[#E0A055]",
    slice: buildBakerySliceLabel("We don't need a blog yet"),
    risk: "Negation cue (don't): building a blog wastes hours or triggers disputes.",
    decide: "Confirm Out of Scope so blog stays out of Deliverables Checklist.",
  },
  budget: {
    id: "budget",
    fieldLabel: "Budget",
    statusLabel: "Unclear",
    statusBadgeClass:
      "border-[#9E6118]/30 bg-[#F4E9D8] text-[#8F5512] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/18 dark:text-[#E0A055]",
    slice: buildBakerySliceLabel("Budget is flexible"),
    risk: 'Vague term "flexible" hides pricing mismatch until build hours are spent.',
    decide: "Ask for a concrete budget ceiling before writing a proposal.",
  },
};

function summarizePiiPreview(text: string): string {
  if (!text.trim()) return "0 PII";
  const counts = { EMAIL: 0, PHONE: 0, URL: 0 };
  for (const r of maskPII(text).replacements) {
    counts[r.type] += 1;
  }
  const parts: string[] = [];
  if (counts.EMAIL > 0) {
    parts.push(`${counts.EMAIL} email${counts.EMAIL > 1 ? "s" : ""}`);
  }
  if (counts.PHONE > 0) {
    parts.push(`${counts.PHONE} phone${counts.PHONE > 1 ? "s" : ""}`);
  }
  if (counts.URL > 0) {
    parts.push(`${counts.URL} URL${counts.URL > 1 ? "s" : ""}`);
  }
  if (parts.length === 0) return "0 PII";
  return `${parts.join(", ")} will be masked locally`;
}

export function LandingPage() {
  const router = useRouter();
  const { isDark, toggleTheme } = useBriefReadyTheme();
  const [projectType, setProjectType] = React.useState<ProjectType>("Website");
  const [requestText, setRequestText] = React.useState("");
  const [formWarning, setFormWarning] = React.useState<string | null>(null);
  const [activeDemoKey, setActiveDemoKey] = React.useState<string>("modern");

  const composerRef = React.useRef<HTMLElement>(null);

  const piiSummary = React.useMemo(
    () => summarizePiiPreview(requestText),
    [requestText]
  );

  const parsedThread = React.useMemo(
    () => parseMessageThread(requestText),
    [requestText]
  );
  const effectiveMaxChars = parsedThread.isThread
    ? MAX_THREAD_CHARS
    : MAX_REQUEST_CHARS;

  const handleLoadSample = (sample: SampleRequest) => {
    setRequestText(sample.text);
    setFormWarning(null);
  };

  const handleAuditSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const quality = detectNonProjectInput(requestText);
    if (quality.rejected) {
      setFormWarning(
        quality.reason ?? "Paste a valid English client request before auditing."
      );
      return;
    }
    if (requestText.length > effectiveMaxChars) {
      setFormWarning(
        parsedThread.isThread
          ? `Message thread exceeds the ${MAX_THREAD_CHARS.toLocaleString()}-character limit.`
          : `Request exceeds the ${MAX_REQUEST_CHARS.toLocaleString()}-character limit.`
      );
      return;
    }

    try {
      sessionStorage.setItem(
        PENDING_INTAKE_KEY,
        JSON.stringify({
          text: requestText,
          projectType,
          autoAnalyze: true,
        })
      );
    } catch {
      // Proceed even if sessionStorage is restricted
    }

    router.push("/workspace");
  };

  const activeDemo = BAKERY_CLAUSSES[activeDemoKey] ?? BAKERY_CLAUSSES.modern;

  return (
    <div className="flex min-h-screen flex-col text-foreground">
      <IntroLoader />

      {/* Crisp single-row top navigation bar */}
      <header className="sticky top-0 z-30 shrink-0 border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-baseline gap-2.5">
            <Link
              href="/"
              className="font-serif text-lg font-semibold tracking-tight text-foreground sm:text-[20px]"
            >
              BriefReady
            </Link>
            <span className="hidden border-l border-border pl-2.5 font-mono text-[10px] font-medium tracking-wider text-muted-foreground uppercase sm:inline-block">
              Team AXILLA
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={toggleTheme}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              className="tactile-press h-8 gap-1.5 rounded-full border-border bg-background/70 px-3 text-xs font-medium shadow-none hover:bg-secondary/70"
            >
              {isDark ? (
                <Sun className="size-3.5 text-[#E0A055]" />
              ) : (
                <Moon className="size-3.5 text-muted-foreground" />
              )}
              <span className="hidden sm:inline">
                {isDark ? "Light" : "Dark"}
              </span>
            </Button>

            <Link
              href="/workspace"
              className="tactile-press inline-flex h-8 items-center gap-1.5 rounded-full bg-brand px-4 text-xs font-semibold text-brand-foreground shadow-xs hover:brightness-110"
            >
              Open Workspace
              <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <main className="flex flex-1 flex-col">
        {/* Scroll-Parallax Architectural Hero */}
        <ParallaxRidges
          onScrollCueClick={() =>
            composerRef.current?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            })
          }
        />

        {/* Instant-Start Composer Card directly below the hero fold */}
        <section
          id="instant-composer"
          ref={composerRef}
          aria-label="Instant-Start Scope Composer"
          className="mx-auto w-full max-w-4xl scroll-mt-20 px-4 py-10 sm:px-6 sm:py-12"
        >
          <form
            onSubmit={handleAuditSubmit}
            className="paper-card flex flex-col gap-4 rounded-2xl p-5 sm:p-7"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 font-mono text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Project type:
                </span>
                {PROJECT_TYPES.map((typeOption) => {
                  const selected = projectType === typeOption;
                  return (
                    <button
                      key={typeOption}
                      type="button"
                      onClick={() => setProjectType(typeOption)}
                      className={`tactile-press rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                        selected
                          ? "border-brand bg-brand/12 text-foreground font-semibold"
                          : "border-border bg-secondary/50 text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {typeOption}
                    </button>
                  );
                })}
              </div>

              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {parsedThread.isThread
                  ? `Thread: ${parsedThread.turns.length} turns, ${parsedThread.speakers.length} speakers - `
                  : ""}
                {requestText.length.toLocaleString()} /{" "}
                {effectiveMaxChars.toLocaleString()}
              </span>
            </div>

            <Textarea
              value={requestText}
              onChange={(e) => {
                const next = e.target.value;
                setRequestText(next);
                if (formWarning) {
                  const q = next.trim()
                    ? detectNonProjectInput(next)
                    : { rejected: false };
                  const nextThread = parseMessageThread(next);
                  const nextMax = nextThread.isThread
                    ? MAX_THREAD_CHARS
                    : MAX_REQUEST_CHARS;
                  if (!q.rejected && next.length <= nextMax) {
                    setFormWarning(null);
                  }
                }
              }}
              rows={5}
              placeholder="Paste a messy WhatsApp, email, DM, or multi-turn thread (threads up to 25,000 chars distilled locally)..."
              aria-label="Paste client request to audit"
              className="min-h-[140px] resize-y rounded-xl border-border bg-background/60 px-4 py-3 font-sans text-[15px] leading-relaxed text-foreground placeholder:font-sans placeholder:text-sm placeholder:text-muted-foreground/80 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 font-mono text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Samples:
              </span>
              {SAMPLE_REQUESTS.map((sample, idx) => (
                <Button
                  key={sample.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleLoadSample(sample)}
                  className="tactile-press h-7 rounded-full border-border bg-secondary/50 px-3 text-[11px] font-medium shadow-none hover:bg-secondary"
                >
                  Sample {idx + 1}:{" "}
                  {sample.id === "R11"
                    ? "Vague (R11)"
                    : sample.id === "R09"
                      ? "Realistic + Traps (R09)"
                      : sample.id === "R04"
                        ? "Detailed (R04)"
                        : "Multi-Turn Thread (R3)"}
                </Button>
              ))}
            </div>

            {formWarning ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-xl border border-[#9E6118]/35 bg-[#F4E9D8]/70 px-3.5 py-2.5 text-xs text-[#73430B] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/14 dark:text-[#E9BE82]"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>{formWarning}</span>
              </div>
            ) : null}

            <div className="flex flex-col gap-3 border-t border-border/80 pt-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#2B7A58]/25 bg-[#2B7A58]/8 px-3 py-1 text-[11px] font-medium text-foreground dark:border-[#59C39F]/30 dark:bg-[#59C39F]/12">
                <Lock className="size-3 shrink-0 text-[#2B7A58] dark:text-[#59C39F]" />
                <span className="truncate whitespace-nowrap">{piiSummary}</span>
              </div>

              <Button
                type="submit"
                size="sm"
                className="tactile-press h-9 gap-1.5 rounded-full bg-brand px-5 text-xs font-semibold text-brand-foreground shadow-xs hover:brightness-110"
              >
                Audit This Request -&gt;
              </Button>
            </div>
          </form>
        </section>

        {/* Compact "No Proof, No Claim" Middle Band */}
        <section
          aria-label="No Proof, No Claim Verification Overview"
          className="border-t border-border/80 bg-secondary/35 py-12"
        >
          <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 sm:px-6">
            <div className="flex flex-col gap-1">
              <span className="font-mono text-[10px] font-semibold tracking-[0.2em] text-muted-foreground uppercase">
                No Proof, No Claim
              </span>
              <h2 className="font-serif text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                Every confirmed line cites an exact, unflagged slice
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              {/* Left: Redlined 4-Line Bakery Request Card */}
              <div className="paper-card flex flex-col gap-4 rounded-2xl p-5 lg:col-span-6">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border/75 pb-2.5 text-[11px] font-medium text-muted-foreground">
                  <span className="underline decoration-[2px] decoration-[#2B7A58] underline-offset-4 text-foreground/85 dark:decoration-[#59C39F]">
                    Confirmed
                  </span>
                  <span className="underline decoration-wavy decoration-[1.5px] decoration-[#9E6118] underline-offset-4 text-foreground/85 dark:decoration-[#E0A055]">
                    Unclear / Negated
                  </span>
                </div>

                <div className="font-sans text-[15px] leading-[1.85] text-foreground sm:text-[16px]">
                  <span>Hi, I need a </span>
                  <button
                    type="button"
                    onClick={() => setActiveDemoKey("modern")}
                    className={`mark-clone inline cursor-pointer rounded-[2px] py-0.5 text-left underline decoration-wavy decoration-[1.5px] decoration-[#9E6118] underline-offset-[5px] hover:bg-[#F4E9D8]/85 dark:decoration-[#E0A055] dark:hover:bg-[#E0A055]/18 ${
                      activeDemoKey === "modern"
                        ? "bg-[#F3E5D0] ring-1 ring-[#9E6118]/30 dark:bg-[#E0A055]/22"
                        : ""
                    }`}
                  >
                    modern
                  </button>
                  <span> website for my bakery.</span>
                  <br />
                  <span>We want </span>
                  <button
                    type="button"
                    onClick={() => setActiveDemoKey("pages")}
                    className={`mark-clone inline cursor-pointer rounded-[2px] py-0.5 text-left underline decoration-[2px] decoration-[#2B7A58] underline-offset-[5px] hover:bg-[#2B7A58]/10 dark:decoration-[#59C39F] dark:hover:bg-[#59C39F]/16 ${
                      activeDemoKey === "pages"
                        ? "bg-[#E3F2EA] ring-1 ring-[#2B7A58]/35 dark:bg-[#59C39F]/20"
                        : ""
                    }`}
                  >
                    5 pages
                  </button>
                  <span> and it should be </span>
                  <button
                    type="button"
                    onClick={() => setActiveDemoKey("deadline")}
                    className={`mark-clone inline cursor-pointer rounded-[2px] py-0.5 text-left underline decoration-[2px] decoration-[#2B7A58] underline-offset-[5px] hover:bg-[#2B7A58]/10 dark:decoration-[#59C39F] dark:hover:bg-[#59C39F]/16 ${
                      activeDemoKey === "deadline"
                        ? "bg-[#E3F2EA] ring-1 ring-[#2B7A58]/35 dark:bg-[#59C39F]/20"
                        : ""
                    }`}
                  >
                    live by 10 May
                  </button>
                  <span>.</span>
                  <br />
                  <button
                    type="button"
                    onClick={() => setActiveDemoKey("blog")}
                    className={`mark-clone inline cursor-pointer rounded-[2px] py-0.5 text-left underline decoration-wavy decoration-[1.5px] decoration-[#9E6118] underline-offset-[5px] hover:bg-[#F4E9D8]/85 dark:decoration-[#E0A055] dark:hover:bg-[#E0A055]/18 ${
                      activeDemoKey === "blog"
                        ? "bg-[#F3E5D0] ring-1 ring-[#9E6118]/30 dark:bg-[#E0A055]/22"
                        : ""
                    }`}
                  >
                    We don&apos;t need a blog yet
                  </button>
                  <span>.</span>
                  <br />
                  <button
                    type="button"
                    onClick={() => setActiveDemoKey("budget")}
                    className={`mark-clone inline cursor-pointer rounded-[2px] py-0.5 text-left underline decoration-wavy decoration-[1.5px] decoration-[#9E6118] underline-offset-[5px] hover:bg-[#F4E9D8]/85 dark:decoration-[#E0A055] dark:hover:bg-[#E0A055]/18 ${
                      activeDemoKey === "budget"
                        ? "bg-[#F3E5D0] ring-1 ring-[#9E6118]/30 dark:bg-[#E0A055]/22"
                        : ""
                    }`}
                  >
                    Budget is flexible
                  </button>
                  <span>, we can talk.</span>
                </div>

                {/* Inline anchored inspector preview bar */}
                <div className="flex flex-col gap-2 rounded-xl border border-border bg-[#FAF8F4] p-3 text-[11px] dark:bg-secondary/80">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {activeDemo.fieldLabel}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase ${activeDemo.statusBadgeClass}`}
                      >
                        {activeDemo.statusLabel}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {activeDemo.slice}
                    </span>
                  </div>
                  <div className="leading-relaxed text-muted-foreground">
                    <span className="font-semibold text-[#9E6118] dark:text-[#E0A055]">
                      Risk:{" "}
                    </span>
                    <span className="text-foreground/90">
                      {activeDemo.risk}{" "}
                    </span>
                    <span className="font-semibold text-foreground">
                      Decide:{" "}
                    </span>
                    <span>{activeDemo.decide}</span>
                  </div>
                </div>
              </div>

              {/* Right: Concise 3-Row Baseline Contrast */}
              <div className="paper-card overflow-hidden rounded-2xl lg:col-span-6">
                <div className="grid grid-cols-12 border-b border-border bg-secondary/55 px-4 py-2.5 font-mono text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                  <div className="col-span-3">Invariant</div>
                  <div className="col-span-4">Generic Chatbot</div>
                  <div className="col-span-5 text-[#2B7A58] dark:text-[#59C39F]">
                    BriefReady
                  </div>
                </div>

                <div className="divide-y divide-border text-xs leading-relaxed">
                  <div className="grid grid-cols-12 gap-3 px-4 py-4">
                    <div className="col-span-3 font-medium text-foreground">
                      Unstated scope
                    </div>
                    <div className="col-span-4 text-muted-foreground">
                      Fills gaps silently and invents deliverables when prompt
                      feels thin.
                    </div>
                    <div className="col-span-5 text-foreground">
                      <span className="font-mono font-semibold text-[#2B7A58] dark:text-[#59C39F]">
                        0.0%
                      </span>{" "}
                      false confirmations (0/104 across 12 eval requests) via
                      exact slice verification.
                    </div>
                  </div>

                  <div className="grid grid-cols-12 gap-3 px-4 py-4">
                    <div className="col-span-3 font-medium text-foreground">
                      Client privacy
                    </div>
                    <div className="col-span-4 text-muted-foreground">
                      Sends pasted emails, phone numbers, and client URLs raw to
                      the model.
                    </div>
                    <div className="col-span-5 text-foreground">
                      Deterministic local PII masking before upload; zero server
                      storage or logs.
                    </div>
                  </div>

                  <div className="grid grid-cols-12 gap-3 px-4 py-4">
                    <div className="col-span-3 font-medium text-foreground">
                      Traps &amp; outages
                    </div>
                    <div className="col-span-4 text-muted-foreground">
                      Turns competitor pricing or &quot;no blog yet&quot; into
                      real scope; stalls offline.
                    </div>
                    <div className="col-span-5 text-foreground">
                      <span className="font-mono font-semibold text-[#2B7A58] dark:text-[#59C39F]">
                        100.0%
                      </span>{" "}
                      guard trap block rate (22/22) and local rule-only fallback
                      under 20 ms.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works & Workspace Signal Decoder */}
        <PipelineOverview />
      </main>

      <footer className="mt-auto shrink-0 border-t border-border/80 bg-background/60">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-3.5 text-[11px] text-muted-foreground sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-serif font-semibold text-foreground">
              BriefReady
            </span>
            <span aria-hidden="true" className="text-border">
              |
            </span>
            <span>English client requests & multi-turn threads</span>
            <span aria-hidden="true" className="text-border">
              |
            </span>
            <span>Does not estimate price or feasibility</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] tracking-wide">
            <span>CLIENT MASKING / ZERO SERVER STORAGE</span>
            <span aria-hidden="true" className="text-border">
              |
            </span>
            <Link
              href="/workspace"
              className="font-semibold text-foreground underline decoration-dotted underline-offset-4 hover:text-brand"
            >
              OPEN WORKSPACE
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
