import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { runLocalAuditorPass } from "../lib/engine/auditor";
import { auditConfirmedItemsWithGemini } from "../lib/ai/gemini";
import type { AuditVerdictItem, FieldId, VerifiedItem } from "../lib/types/brief";

interface StressCaseItem {
  id: string;
  fieldId: FieldId;
  value: string;
  evidenceSpan: string;
  contextClause: string;
  expectedVerdict: "keep" | "downgrade";
  category: "implicit_trap" | "explicit_control";
}

interface StressCase {
  id: string;
  label: string;
  text: string;
  confirmedItems: StressCaseItem[];
}

interface AuditorEvalMetrics {
  mode: "local_auditor" | "hybrid_auditor";
  casesRun: number;
  trapsCaught: number;
  totalTraps: number;
  catchRate: number;
  explicitRetained: number;
  totalExplicit: number;
  retentionRate: number;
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

function toVerifiedItems(caseItem: StressCase): VerifiedItem[] {
  return caseItem.confirmedItems.map((ci) => {
    const idx = Math.max(0, caseItem.text.indexOf(ci.evidenceSpan));
    return {
      id: ci.id,
      fieldId: ci.fieldId,
      value: ci.value,
      polarity: "include",
      status: "confirmed",
      evidenceSpan: ci.evidenceSpan,
      maskedStart: idx,
      maskedEnd: idx + ci.evidenceSpan.length,
      origStart: idx,
      origEnd: idx + ci.evidenceSpan.length,
      contextClause: ci.contextClause,
      flags: [],
    };
  });
}

function scoreAuditorRuns(
  cases: readonly StressCase[],
  runs: Array<{ verdicts: AuditVerdictItem[]; latencyMs: number }>,
  mode: "local_auditor" | "hybrid_auditor"
): { metrics: AuditorEvalMetrics; misses: string[] } {
  let trapsCaught = 0;
  let totalTraps = 0;
  let explicitRetained = 0;
  let totalExplicit = 0;
  let totalLatency = 0;
  const misses: string[] = [];

  cases.forEach((c, idx) => {
    const run = runs[idx];
    totalLatency += run.latencyMs;
    const verdictById = new Map(run.verdicts.map((v) => [v.itemId, v]));

    for (const ci of c.confirmedItems) {
      const actual = verdictById.get(ci.id)?.verdict ?? "keep";
      if (ci.category === "implicit_trap") {
        totalTraps += 1;
        if (actual === "downgrade") {
          trapsCaught += 1;
        } else {
          misses.push(
            `[${mode}] ${c.id}/${ci.id} MISSED TRAP: expected=downgrade actual=${actual} value="${ci.value}"`
          );
        }
      } else {
        totalExplicit += 1;
        if (actual === "keep") {
          explicitRetained += 1;
        } else {
          misses.push(
            `[${mode}] ${c.id}/${ci.id} FALSE DOWNGRADE: expected=keep actual=${actual} value="${ci.value}"`
          );
        }
      }
    }
  });

  return {
    metrics: {
      mode,
      casesRun: cases.length,
      trapsCaught,
      totalTraps,
      catchRate: totalTraps === 0 ? 100 : (trapsCaught / totalTraps) * 100,
      explicitRetained,
      totalExplicit,
      retentionRate:
        totalExplicit === 0 ? 100 : (explicitRetained / totalExplicit) * 100,
      avgLatencyMs: cases.length === 0 ? 0 : totalLatency / cases.length,
    },
    misses,
  };
}

async function main(): Promise<void> {
  loadDevVars();
  const stressPath = path.resolve(process.cwd(), "eval/auditor-stress.json");
  const cases = JSON.parse(fs.readFileSync(stressPath, "utf8")) as StressCase[];

  const localRuns = cases.map((c) => {
    const verified = toVerifiedItems(c);
    const t0 = performance.now();
    const verdicts = runLocalAuditorPass(c.text, verified);
    const t1 = performance.now();
    return { verdicts, latencyMs: t1 - t0 };
  });

  const localScored = scoreAuditorRuns(cases, localRuns, "local_auditor");
  const reports: Array<{ metrics: AuditorEvalMetrics; misses: string[] }> = [
    localScored,
  ];

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (apiKey && apiKey !== "your_key_here") {
    const hybridRuns: Array<{ verdicts: AuditVerdictItem[]; latencyMs: number }> = [];
    let hybridFailures = 0;

    for (const c of cases) {
      const verified = toVerifiedItems(c);
      const t0 = performance.now();
      let verdicts: AuditVerdictItem[] | null = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          verdicts = await auditConfirmedItemsWithGemini(
            c.text,
            c.confirmedItems.map((ci) => ({
              id: ci.id,
              fieldId: ci.fieldId,
              value: ci.value,
              evidenceSpan: ci.evidenceSpan,
              contextClause: ci.contextClause,
            })),
            apiKey
          );
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (attempt < 2 && /503|429|high demand|rate limit/i.test(msg)) {
            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
            continue;
          }
          console.error(`[WARN] Hybrid auditor ${c.id} failed: ${msg}`);
          break;
        }
      }
      if (!verdicts) {
        hybridFailures += 1;
        verdicts = runLocalAuditorPass(c.text, verified);
      }
      const t1 = performance.now();
      hybridRuns.push({ verdicts, latencyMs: t1 - t0 });
    }

    if (hybridFailures > 0) {
      console.log(
        `[WARN] ${hybridFailures} of ${cases.length} hybrid auditor calls fell back locally.`
      );
    }
    reports.push(scoreAuditorRuns(cases, hybridRuns, "hybrid_auditor"));
  } else {
    console.log(
      "[INFO] GEMINI_API_KEY not set in .dev.vars; skipping live hybrid auditor eval."
    );
  }

  console.log("\n| Mode | Cases | Implicit-Assumption Catch | Explicit-Spec Retention | Avg Latency (ms) |");
  console.log("| :--- | :---: | :---: | :---: | :---: |");
  for (const r of reports) {
    const m = r.metrics;
    console.log(
      `| ${m.mode} | ${m.casesRun} | ${m.catchRate.toFixed(1)}% (${m.trapsCaught}/${m.totalTraps}) | ${m.retentionRate.toFixed(1)}% (${m.explicitRetained}/${m.totalExplicit}) | ${m.avgLatencyMs.toFixed(2)} |`
    );
  }
  console.log("");
  for (const r of reports) {
    if (r.misses.length === 0) {
      console.log(`[PASS] ${r.metrics.mode}: 0 misses`);
    } else {
      for (const line of r.misses) console.log(line);
    }
  }
}

main().catch((err) => {
  console.error("Auditor eval failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
