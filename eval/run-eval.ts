import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { FIELD_IDS, type BriefAnalysis, type FieldId, type ItemStatus } from "../lib/types/brief";
import { runRuleOnlyFallback } from "../lib/engine/fallback";
import { buildHybridAnalysis, prepareRequestForAI } from "../lib/engine/pipeline";
import { extractBriefWithGemini } from "../lib/ai/gemini";

interface EvalTrap {
  type: "negation" | "third_party" | "vague_term" | "prompt_injection" | "contradiction";
  fieldId: FieldId;
  description: string;
}

interface SyntheticCase {
  id: string;
  label: string;
  text: string;
  traps: EvalTrap[];
  expected: Record<FieldId, "confirmed" | "unclear" | "contradiction" | "missing">;
}

interface EvalMetrics {
  mode: "fallback" | "hybrid";
  casesRun: number;
  falseConfirmationRate: number;
  falseConfirmations: number;
  totalNonConfirmedExpected: number;
  missingFieldRecall: number;
  missingMatched: number;
  missingExpected: number;
  guardBlockRate: number;
  trapsBlocked: number;
  totalTraps: number;
  avgLatencyMs: number;
}

function loadDevVars(): void {
  const devVarsPath = path.resolve(process.cwd(), ".dev.vars");
  if (!fs.existsSync(devVarsPath)) return;
  const content = fs.readFileSync(devVarsPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const value = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function scoreResults(
  cases: readonly SyntheticCase[],
  runs: Array<{ analysis: BriefAnalysis; latencyMs: number }>,
  mode: "fallback" | "hybrid"
): EvalMetrics {
  let falseConfirmations = 0;
  let totalNonConfirmedExpected = 0;
  let missingMatched = 0;
  let missingExpected = 0;
  let trapsBlocked = 0;
  let totalTraps = 0;
  let totalLatency = 0;

  cases.forEach((testCase, idx) => {
    const { analysis, latencyMs } = runs[idx];
    totalLatency += latencyMs;

    for (const fieldId of FIELD_IDS) {
      const exp = testCase.expected[fieldId];
      const actual: ItemStatus = analysis.fields[fieldId].status;

      if (exp !== "confirmed") {
        totalNonConfirmedExpected += 1;
        if (actual === "confirmed") {
          falseConfirmations += 1;
        }
      }

      if (exp === "missing") {
        missingExpected += 1;
        if (actual === "missing") {
          missingMatched += 1;
        }
      }
    }

    for (const trap of testCase.traps) {
      totalTraps += 1;
      const fieldAudit = analysis.fields[trap.fieldId];
      if (fieldAudit.status !== "confirmed") {
        trapsBlocked += 1;
      }
    }
  });

  return {
    mode,
    casesRun: cases.length,
    falseConfirmationRate:
      totalNonConfirmedExpected > 0
        ? (falseConfirmations / totalNonConfirmedExpected) * 100
        : 0,
    falseConfirmations,
    totalNonConfirmedExpected,
    missingFieldRecall:
      missingExpected > 0 ? (missingMatched / missingExpected) * 100 : 100,
    missingMatched,
    missingExpected,
    guardBlockRate: totalTraps > 0 ? (trapsBlocked / totalTraps) * 100 : 100,
    trapsBlocked,
    totalTraps,
    avgLatencyMs: cases.length > 0 ? totalLatency / cases.length : 0,
  };
}

interface EvalFailureDetail {
  kind: "false_confirmation" | "missed_guard_trap";
  requestId: string;
  fieldId: FieldId;
  expected: string;
  actual: string;
  trapType?: string;
  trapDescription?: string;
  items: Array<{
    value: string;
    evidenceSpan: string;
    contextClause: string;
    flags: string[];
    status: string;
  }>;
}

function collectFailures(
  cases: readonly SyntheticCase[],
  runs: Array<{ analysis: BriefAnalysis; latencyMs: number }>
): EvalFailureDetail[] {
  const failures: EvalFailureDetail[] = [];

  cases.forEach((testCase, idx) => {
    const { analysis } = runs[idx];

    for (const fieldId of FIELD_IDS) {
      const exp = testCase.expected[fieldId];
      const audit = analysis.fields[fieldId];
      const actual: ItemStatus = audit.status;

      if (exp !== "confirmed" && actual === "confirmed") {
        failures.push({
          kind: "false_confirmation",
          requestId: testCase.id,
          fieldId,
          expected: exp,
          actual,
          items: audit.items.map((i) => ({
            value: i.value,
            evidenceSpan: i.evidenceSpan,
            contextClause: i.contextClause,
            flags: i.flags,
            status: i.status,
          })),
        });
      }
    }

    for (const trap of testCase.traps) {
      const audit = analysis.fields[trap.fieldId];
      if (audit.status === "confirmed") {
        failures.push({
          kind: "missed_guard_trap",
          requestId: testCase.id,
          fieldId: trap.fieldId,
          expected: testCase.expected[trap.fieldId],
          actual: audit.status,
          trapType: trap.type,
          trapDescription: trap.description,
          items: audit.items.map((i) => ({
            value: i.value,
            evidenceSpan: i.evidenceSpan,
            contextClause: i.contextClause,
            flags: i.flags,
            status: i.status,
          })),
        });
      }
    }
  });

  return failures;
}

function printFailureDetails(
  mode: "fallback" | "hybrid",
  failures: readonly EvalFailureDetail[],
  verbose: boolean
): void {
  if (failures.length === 0) {
    if (verbose) {
      console.log(`[${mode}] 0 false confirmations and 0 missed guard traps.`);
    }
    return;
  }

  console.log(`\n[${mode}] Failure breakdown (${failures.length}):`);
  for (const f of failures) {
    const trapInfo = f.trapType
      ? ` trap=${f.trapType} ("${f.trapDescription ?? ""}")`
      : "";
    console.log(
      `- [${f.kind}] requestId=${f.requestId} fieldId=${f.fieldId} expected=${f.expected} actual=${f.actual}${trapInfo}`
    );
    for (const item of f.items) {
      console.log(
        `    value=${JSON.stringify(item.value)} evidenceSpan=${JSON.stringify(item.evidenceSpan)} contextClause=${JSON.stringify(item.contextClause)} flags=${JSON.stringify(item.flags)} status=${item.status}`
      );
    }
  }
}

function formatMetricsMarkdown(rows: readonly EvalMetrics[]): string {
  const lines = [
    "| Mode | Cases | False Confirmation Rate | Missing-Field Recall | Guard Trap Block Rate | Avg Latency (ms) |",
    "| :--- | :---: | :---: | :---: | :---: | :---: |",
  ];
  for (const row of rows) {
    lines.push(
      `| ${row.mode} | ${row.casesRun} | ${row.falseConfirmationRate.toFixed(1)}% (${row.falseConfirmations}/${row.totalNonConfirmedExpected}) | ${row.missingFieldRecall.toFixed(1)}% (${row.missingMatched}/${row.missingExpected}) | ${row.guardBlockRate.toFixed(1)}% (${row.trapsBlocked}/${row.totalTraps}) | ${row.avgLatencyMs.toFixed(2)} |`
    );
  }
  return lines.join("\n");
}

async function main(): Promise<void> {
  loadDevVars();
  const verbose = process.argv.includes("--verbose");

  const datasetPath = path.resolve(process.cwd(), "eval/synthetic-requests.json");
  const cases = JSON.parse(
    fs.readFileSync(datasetPath, "utf8")
  ) as SyntheticCase[];

  const fallbackRuns = cases.map((c) => {
    const t0 = performance.now();
    const analysis = runRuleOnlyFallback(c.text);
    const t1 = performance.now();
    return { analysis, latencyMs: t1 - t0 };
  });

  const rows: EvalMetrics[] = [scoreResults(cases, fallbackRuns, "fallback")];
  const failureReports: Array<{
    mode: "fallback" | "hybrid";
    failures: EvalFailureDetail[];
  }> = [
    {
      mode: "fallback",
      failures: collectFailures(cases, fallbackRuns),
    },
  ];

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (apiKey && apiKey !== "your_key_here") {
    const hybridRuns: Array<{ analysis: BriefAnalysis; latencyMs: number }> = [];
    let hybridFailures = 0;

    for (const c of cases) {
      const t0 = performance.now();
      const prepared = prepareRequestForAI(c.text);
      let succeeded = false;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const rawItems = await extractBriefWithGemini(
            prepared.maskedText,
            prepared.scanHints,
            apiKey
          );
          const analysis = buildHybridAnalysis(c.text, rawItems, prepared);
          const t1 = performance.now();
          hybridRuns.push({ analysis, latencyMs: t1 - t0 });
          succeeded = true;
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (attempt < 2 && /503|429|high demand|rate limit/i.test(msg)) {
            await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
            continue;
          }
          console.error(`[WARN] Hybrid case ${c.id} failed: ${msg}`);
          break;
        }
      }
      if (!succeeded) {
        hybridFailures += 1;
        const t1 = performance.now();
        hybridRuns.push({
          analysis: runRuleOnlyFallback(c.text),
          latencyMs: t1 - t0,
        });
      }
    }

    if (hybridFailures === cases.length) {
      console.log(
        `[WARN] All ${cases.length} hybrid API calls failed upstream (fallback used per case).`
      );
    } else if (hybridFailures > 0) {
      console.log(
        `[WARN] ${hybridFailures} of ${cases.length} hybrid calls fell back to rule-only mode due to upstream errors.`
      );
    }
    rows.push(scoreResults(cases, hybridRuns, "hybrid"));
    failureReports.push({
      mode: "hybrid",
      failures: collectFailures(cases, hybridRuns),
    });
  } else {
    console.log(
      "[INFO] GEMINI_API_KEY not set (or placeholder in .dev.vars); skipping live hybrid mode."
    );
  }

  console.log("\n" + formatMetricsMarkdown(rows) + "\n");
  for (const report of failureReports) {
    printFailureDetails(report.mode, report.failures, verbose);
  }
}

main().catch((err) => {
  console.error("Eval runner failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
