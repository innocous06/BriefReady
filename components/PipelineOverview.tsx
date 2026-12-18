"use client";

import Link from "next/link";
import { ArrowDown, ArrowRight, CornerDownLeft } from "lucide-react";

type BoundaryKind = "local" | "edge";

interface PipelineCheckpoint {
  step: string;
  title: string;
  boundary: BoundaryKind;
  boundaryLabel: string;
  description: string;
}

interface WorkspaceSignalItem {
  code: string;
  context?: string;
  description: string;
}

const CHECKPOINTS: PipelineCheckpoint[] = [
  {
    step: "01",
    title: "Intake & Thread Distiller",
    boundary: "local",
    boundaryLabel: "LOCAL BROWSER",
    description:
      "Rejects non-project text; parses WhatsApp, Slack, and email threads up to 25,000 chars and trims chatter under the 5,000-char ceiling locally.",
  },
  {
    step: "02",
    title: "Reversible PII Masking",
    boundary: "local",
    boundaryLabel: "LOCAL BROWSER",
    description:
      "Replaces emails, phone numbers, and URLs with [EMAIL_1], [PHONE_1], [URL_1] while tracking exact character offsets.",
  },
  {
    step: "03",
    title: "Pass 1 Extraction",
    boundary: "edge",
    boundaryLabel: "STATELESS EDGE / OFFLINE",
    description:
      "gemini-3.5-flash-lite (store: false) proposes structured scope from masked text, or switches cleanly to local rules in under 20 ms with zero network calls.",
  },
  {
    step: "04",
    title: "Verbatim Verifier & Guards",
    boundary: "local",
    boundaryLabel: "LOCAL BROWSER",
    description:
      "Matches every quote word-for-word against your text; blocks vague wording, negations, competitor prices, prompt injections, and non-client pitches.",
  },
  {
    step: "05",
    title: "Pass 2 Auditor & Diff",
    boundary: "edge",
    boundaryLabel: "STATELESS EDGE / LOCAL",
    description:
      'gemini-decision-2 (apiVersion: "v1beta", zero output tokens, 6s cap) scores Pass-1 confirmed features with calibrated confidence and local auditor fallback; override any downgrade anytime.',
  },
  {
    step: "06",
    title: "Reply Merge & Sign-Off",
    boundary: "local",
    boundaryLabel: "LOCAL BROWSER",
    description:
      "Merges follow-up replies (M2, M3), auto-retires answered questions, protects manual edits, restores real PII locally, and exports cleanly.",
  },
];

const WORKSPACE_SIGNALS: WorkspaceSignalItem[] = [
  {
    code: "PII masked",
    context: "/ Inspect Masked Payload",
    description:
      "View the exact redacted message sent to the model to verify raw client contacts never leave your browser.",
  },
  {
    code: "Auditor downgraded",
    context: "(Decision Diff)",
    description:
      "Pass 2 flags confirmed items that hide extra engineering scope; click Override Auditor anytime to lock your call.",
  },
  {
    code: "Client / Freelancer",
    context: "Speaker Pills",
    description:
      "In pasted threads, only client turns can confirm scope; click any pill to change roles instantly with no extra AI call.",
  },
  {
    code: "Add Client Reply",
    context: "& Edit Locks",
    description:
      "Ingest M2/M3 replies with a Readiness delta preview; fields marked Edited by you are protected by default.",
  },
];

const LOCAL_TAG_CLASS =
  "border-[#2B7A58]/25 bg-[#2B7A58]/8 text-[#216146] dark:border-[#59C39F]/30 dark:bg-[#59C39F]/14 dark:text-[#6AD3AE]";

const EDGE_TAG_CLASS =
  "border-[#9E6118]/30 bg-[#F4E9D8] text-[#7D490D] dark:border-[#E0A055]/35 dark:bg-[#E0A055]/16 dark:text-[#E9B472]";

export function PipelineOverview() {
  return (
    <section
      id="how-it-works"
      aria-label="How BriefReady Works"
      className="border-t border-border/80 bg-background/40 py-12 sm:py-14"
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 sm:px-6">
        {/* Section Header */}
        <div className="flex flex-col gap-2">
          <span className="font-mono text-[10px] font-semibold tracking-[0.2em] text-muted-foreground uppercase">
            HOW IT WORKS
          </span>
          <h2 className="font-serif text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Six checkpoints from messy chat to signed brief
          </h2>
          <p className="max-w-2xl font-sans text-sm leading-relaxed text-muted-foreground">
            Almost everything runs locally in your browser. Only two stateless AI
            passes touch the network, and both see masked text only - never raw
            contacts, never stored.
          </p>
        </div>

        {/* Part 1: Trust-Boundary Flowchart */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-muted-foreground">
            <div className="flex items-start gap-2 sm:items-center">
              <span
                className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider uppercase ${LOCAL_TAG_CLASS}`}
              >
                LOCAL BROWSER
              </span>
              <span>runs on device, zero upload</span>
            </div>
            <div className="flex items-start gap-2 sm:items-center">
              <span
                className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider uppercase ${EDGE_TAG_CLASS}`}
              >
                STATELESS EDGE
              </span>
              <span>
                masked text only,{" "}
                <code className="rounded bg-secondary px-1 py-0.5 font-mono text-[10px] text-foreground">
                  store: false
                </code>
                , auto-falls back locally
              </span>
            </div>
          </div>

          <ol className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {CHECKPOINTS.map((item, idx) => {
              const isLast = idx === CHECKPOINTS.length - 1;
              const nextStep = !isLast ? CHECKPOINTS[idx + 1]?.step : null;
              const tagClass =
                item.boundary === "local" ? LOCAL_TAG_CLASS : EDGE_TAG_CLASS;
              const hasHorizontalMd = !isLast && idx % 2 === 0;
              const hasWrapMd = !isLast && idx % 2 === 1;
              const hasHorizontalLg = !isLast && idx % 3 !== 2;
              const hasWrapLg = !isLast && idx % 3 === 2;

              return (
                <li
                  key={item.step}
                  className="relative flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-5"
                >
                  <div className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold text-muted-foreground tabular-nums">
                        {item.step}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[9px] font-semibold tracking-wider uppercase ${tagClass}`}
                      >
                        {item.boundaryLabel}
                      </span>
                    </div>

                    <h3 className="font-sans text-[15px] font-semibold tracking-tight text-foreground">
                      {item.title}
                    </h3>
                    <p className="font-sans text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </div>

                  {/* Physical gap connector pointing straight into the next checkpoint */}
                  {!isLast ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-[10px] left-1/2 z-10 flex size-6 -translate-x-1/2 translate-y-1/2 items-center justify-center rounded-full border border-border bg-background text-muted-foreground md:hidden"
                    >
                      <ArrowDown className="size-3" />
                    </span>
                  ) : null}

                  {hasHorizontalMd ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 -right-[10px] z-10 hidden size-6 translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background text-muted-foreground md:flex lg:hidden"
                    >
                      <ArrowRight className="size-3" />
                    </span>
                  ) : null}

                  {hasWrapMd && nextStep ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-[10px] left-1/2 z-10 hidden -translate-x-1/2 translate-y-1/2 items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 font-mono text-[9px] font-semibold text-muted-foreground md:inline-flex lg:hidden"
                    >
                      <CornerDownLeft className="size-2.5" />
                      <span>step {nextStep}</span>
                    </span>
                  ) : null}

                  {hasHorizontalLg ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 -right-[10px] z-10 hidden size-6 translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background text-muted-foreground lg:flex"
                    >
                      <ArrowRight className="size-3" />
                    </span>
                  ) : null}

                  {hasWrapLg && nextStep ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-[10px] left-1/2 z-10 hidden -translate-x-1/2 translate-y-1/2 items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 font-mono text-[9px] font-semibold text-muted-foreground lg:inline-flex"
                    >
                      <CornerDownLeft className="size-2.5" />
                      <span>step {nextStep}</span>
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>

        {/* Part 2: Compact Workspace Decoder */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <span className="font-mono text-[10px] font-semibold tracking-[0.2em] text-muted-foreground uppercase">
              WORKSPACE DECODER
            </span>
            <h3 className="font-serif text-lg font-semibold tracking-tight text-foreground sm:text-xl">
              What Each Workspace Signal Means
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-border bg-border md:grid-cols-2">
            {WORKSPACE_SIGNALS.map((signal) => (
              <div
                key={signal.code}
                className="flex flex-col gap-1.5 bg-card p-5"
              >
                <div className="flex flex-wrap items-baseline gap-1.5">
                  <code className="rounded bg-secondary/90 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                    {signal.code}
                  </code>
                  {signal.context ? (
                    <span className="font-sans text-xs font-semibold text-foreground">
                      {signal.context}
                    </span>
                  ) : null}
                </div>
                <p className="font-sans text-xs leading-relaxed text-muted-foreground">
                  {signal.description}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Compact Motive Strip */}
        <div className="flex flex-col justify-between gap-4 border-t border-border pt-6 lg:flex-row lg:items-center">
          <div className="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <span className="font-mono text-[10px] font-semibold tracking-wider text-foreground uppercase">
                Zero Server Storage
              </span>
              <p className="font-sans text-xs leading-relaxed text-muted-foreground">
                No database, no accounts, no request logs,{" "}
                <code className="rounded bg-secondary px-1 py-0.5 font-mono text-[10px] text-foreground">
                  store: false
                </code>
                ; drafts stay in browser{" "}
                <code className="rounded bg-secondary px-1 py-0.5 font-mono text-[10px] text-foreground">
                  localStorage
                </code>
                .
              </p>
            </div>

            <div className="flex flex-col gap-1">
              <span className="font-mono text-[10px] font-semibold tracking-wider text-foreground uppercase">
                Zero False Claims
              </span>
              <p className="font-sans text-xs leading-relaxed text-muted-foreground">
                <span className="font-mono font-semibold text-[#216146] dark:text-[#6AD3AE]">
                  0.0%
                </span>{" "}
                false confirmations (0/104) across eval suites; every confirmed
                item cites an exact{" "}
                <code className="rounded bg-secondary px-1 py-0.5 font-mono text-[10px] text-foreground">
                  slice[start..end]
                </code>
                .
              </p>
            </div>
          </div>

          <Link
            href="/workspace"
            className="tactile-press inline-flex h-9 shrink-0 items-center justify-center gap-1.5 self-start rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:bg-secondary lg:self-auto"
          >
            Try a Sample in Workspace
            <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
