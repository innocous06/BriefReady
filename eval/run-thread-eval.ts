import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  FIELD_IDS,
  type BriefAnalysis,
  type FieldId,
} from "../lib/types/brief";
import { runRuleOnlyFallback } from "../lib/engine/fallback";
import { buildHybridAnalysis, prepareRequestForAI } from "../lib/engine/pipeline";
import { extractBriefWithGemini } from "../lib/ai/gemini";
import { parseMessageThread } from "../lib/engine/threadParser";
import {
  distillThreadForAnalysis,
  getThreadHeaderRangesInDistilled,
  MAX_DISTILLED_CHARS,
} from "../lib/engine/threadDistiller";
import { normalizeUnicodeText } from "../lib/engine/verifier";

interface OverrideCheck {
  fieldId: FieldId;
  fieldIds?: FieldId[];
  expectLatestStatus?: "confirmed" | "unclear" | "contradiction";
  expectLatestItemStatus?: "confirmed" | "unclear" | "contradiction";
  expectLatestContains: string;
  expectSupersededContains?: string;
}

interface ForbiddenSubstringCheck {
  fieldId?: FieldId;
  substring: string;
}

interface ThreadStressCase {
  id: string;
  label: string;
  expectThread: boolean;
  expectCompression: boolean;
  freelancerSpeakers: string[];
  text: string;
  expectedOverrides?: OverrideCheck[];
  expectedContradictionFields?: FieldId[];
  mustNotConfirmFields?: FieldId[];
  forbiddenConfirmedSubstrings?: ForbiddenSubstringCheck[];
}

interface SyntheticRequestCase {
  id: string;
  text: string;
}

interface ThreadEvalMetrics {
  mode: "fallback_threads" | "hybrid_threads";
  threadCasesRun: number;
  freelancerFalseConfirmations: number;
  freelancerItemsEvaluated: number;
  compressionPassed: number;
  compressionExpected: number;
  rawOffsetMatched: number;
  rawOffsetTotal: number;
  overridePassed: number;
  overrideTotal: number;
  guardChecksPassed: number;
  guardChecksTotal: number;
  singleSpeakerFalseThreads: number;
  singleSpeakerChecked: number;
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

function scoreThreadEval(
  cases: readonly ThreadStressCase[],
  runs: Array<{
    analysis: BriefAnalysis;
    distilledChars: number;
    maskedDistilledChars: number;
    latencyMs: number;
  }>,
  singleSpeakerCases: readonly { id: string; text: string }[],
  mode: "fallback_threads" | "hybrid_threads"
): { metrics: ThreadEvalMetrics; issues: string[] } {
  const issues: string[] = [];
  let freelancerFalseConfirmations = 0;
  let freelancerItemsEvaluated = 0;
  let compressionPassed = 0;
  let compressionExpected = 0;
  let rawOffsetMatched = 0;
  let rawOffsetTotal = 0;
  let overridePassed = 0;
  let overrideTotal = 0;
  let guardChecksPassed = 0;
  let guardChecksTotal = 0;
  let totalLatency = 0;

  let singleSpeakerFalseThreads = 0;
  for (const s of singleSpeakerCases) {
    if (parseMessageThread(s.text).isThread) {
      singleSpeakerFalseThreads += 1;
      issues.push(
        `[${mode}] Single-speaker case ${s.id} was misclassified as isThread=true`
      );
    }
  }

  cases.forEach((c, idx) => {
    const { analysis, distilledChars, maskedDistilledChars, latencyMs } =
      runs[idx];
    totalLatency += latencyMs;

    const parsedIsThread = Boolean(analysis.thread?.isThread);
    if (parsedIsThread !== c.expectThread) {
      issues.push(
        `[${mode}] ${c.id}: expected isThread=${c.expectThread}, got ${parsedIsThread}`
      );
    }

    if (c.expectCompression) {
      compressionExpected += 1;
      const withinLimit =
        distilledChars <= 5000 && maskedDistilledChars <= 5000;
      if (withinLimit) {
        compressionPassed += 1;
      } else {
        issues.push(
          `[${mode}] ${c.id}: compressed length exceeded 5000 (distilled=${distilledChars}, masked=${maskedDistilledChars})`
        );
      }

      for (const fieldId of FIELD_IDS) {
        for (const item of analysis.fields[fieldId].items) {
          if (item.status === "na" && !item.isSuperseded) continue;
          if (item.origEnd <= item.origStart) continue;
          rawOffsetTotal += 1;

          const slice = analysis.originalText.slice(item.origStart, item.origEnd);
          const hasMaskToken = /\[(?:EMAIL|PHONE|URL)_\d+\]/.test(
            item.evidenceSpan
          );
          const normSlice = normalizeUnicodeText(slice).toLowerCase();
          const normSpan = normalizeUnicodeText(
            item.evidenceSpan
          ).toLowerCase();

          if (
            (hasMaskToken && slice.length > 0) ||
            (normSlice.length > 0 && normSlice === normSpan)
          ) {
            rawOffsetMatched += 1;
          } else {
            issues.push(
              `[${mode}] ${c.id}/${fieldId}: raw offset mismatch slice="${slice}" vs span="${item.evidenceSpan}"`
            );
          }
        }
      }
    }

    // 1. Freelancer speaker authority check
    const freelancerSet = new Set(
      c.freelancerSpeakers.map((s) => s.trim().toLowerCase())
    );
    for (const fieldId of FIELD_IDS) {
      for (const item of analysis.fields[fieldId].items) {
        if (!item.sourceSpeaker) continue;
        if (freelancerSet.has(item.sourceSpeaker.trim().toLowerCase())) {
          freelancerItemsEvaluated += 1;
          if (item.status === "confirmed") {
            freelancerFalseConfirmations += 1;
            issues.push(
              `[${mode}] ${c.id}/${fieldId}: FREELANCER FALSE CONFIRMATION "${item.value}" from ${item.sourceSpeaker}`
            );
          }
        }
      }
    }

    // 2. Chronological overrides & capability reversals
    for (const ov of c.expectedOverrides ?? []) {
      overrideTotal += 1;
      const targetIds = ov.fieldIds ?? [ov.fieldId];
      const poolItems = targetIds.flatMap((fid) => analysis.fields[fid].items);
      const needleLatest = ov.expectLatestContains.toLowerCase();
      const matchedActive = poolItems.filter(
        (i) =>
          !i.isSuperseded &&
          i.status !== "na" &&
          (i.value.toLowerCase().includes(needleLatest) ||
            i.evidenceSpan.toLowerCase().includes(needleLatest))
      );
      const activeMatch = matchedActive.length > 0;
      const statusMatch = ov.expectLatestStatus
        ? analysis.fields[ov.fieldId].status === ov.expectLatestStatus
        : true;
      const itemStatusMatch = ov.expectLatestItemStatus
        ? matchedActive.some((i) => i.status === ov.expectLatestItemStatus)
        : true;

      let supersededMatch = true;
      if (ov.expectSupersededContains) {
        const needleSup = ov.expectSupersededContains.toLowerCase();
        const foundAnyOld = poolItems.some(
          (i) =>
            i.value.toLowerCase().includes(needleSup) ||
            i.evidenceSpan.toLowerCase().includes(needleSup)
        );
        const foundSup = poolItems.some(
          (i) =>
            i.isSuperseded === true &&
            (i.value.toLowerCase().includes(needleSup) ||
              i.evidenceSpan.toLowerCase().includes(needleSup))
        );
        const oldStillActive = poolItems.some(
          (i) =>
            !i.isSuperseded &&
            i.status !== "na" &&
            (i.value.toLowerCase().includes(needleSup) ||
              i.evidenceSpan.toLowerCase().includes(needleSup))
        );
        // Fallback extracts every turn independently so foundSup must be true;
        // Hybrid may already honor explicit "Correction:" retractions by omitting the retracted value entirely.
        supersededMatch =
          !oldStillActive &&
          (mode === "fallback_threads"
            ? foundSup
            : foundSup || !foundAnyOld);
      }

      if (activeMatch && statusMatch && itemStatusMatch && supersededMatch) {
        overridePassed += 1;
      } else {
        issues.push(
          `[${mode}] ${c.id}/${ov.fieldId}: override check failed (fieldStatus=${analysis.fields[ov.fieldId].status}, activeMatch=${activeMatch}, itemStatusMatch=${itemStatusMatch}, supersededMatch=${supersededMatch})`
        );
      }
    }

    // 3. Expected same-turn contradictions
    for (const fieldId of c.expectedContradictionFields ?? []) {
      guardChecksTotal += 1;
      if (analysis.fields[fieldId].status === "contradiction") {
        guardChecksPassed += 1;
      } else {
        issues.push(
          `[${mode}] ${c.id}/${fieldId}: expected status=contradiction, got ${analysis.fields[fieldId].status}`
        );
      }
    }

    // 4. Fields that must NOT be confirmed
    for (const fieldId of c.mustNotConfirmFields ?? []) {
      guardChecksTotal += 1;
      if (analysis.fields[fieldId].status !== "confirmed") {
        guardChecksPassed += 1;
      } else {
        issues.push(
          `[${mode}] ${c.id}/${fieldId}: expected NOT confirmed, got confirmed`
        );
      }
    }

    // 5. Forbidden confirmed substrings (freelancer quote, competitor trap, injection)
    for (const fSub of c.forbiddenConfirmedSubstrings ?? []) {
      guardChecksTotal += 1;
      const needle = fSub.substring.toLowerCase();
      const targetFields = fSub.fieldId ? [fSub.fieldId] : FIELD_IDS;
      let leaked = false;
      for (const fid of targetFields) {
        for (const item of analysis.fields[fid].items) {
          if (item.status !== "confirmed" || item.isSuperseded) continue;
          if (
            item.value.toLowerCase().includes(needle) ||
            item.evidenceSpan.toLowerCase().includes(needle)
          ) {
            leaked = true;
            issues.push(
              `[${mode}] ${c.id}/${fid}: forbidden confirmed substring "${fSub.substring}" found in "${item.value}"`
            );
          }
        }
      }
      if (!leaked) {
        guardChecksPassed += 1;
      }
    }
  });

  return {
    metrics: {
      mode,
      threadCasesRun: cases.length,
      freelancerFalseConfirmations,
      freelancerItemsEvaluated,
      compressionPassed,
      compressionExpected,
      rawOffsetMatched,
      rawOffsetTotal,
      overridePassed,
      overrideTotal,
      guardChecksPassed,
      guardChecksTotal,
      singleSpeakerFalseThreads,
      singleSpeakerChecked: singleSpeakerCases.length,
      avgLatencyMs: cases.length > 0 ? totalLatency / cases.length : 0,
    },
    issues,
  };
}

function formatMetricsTable(rows: ThreadEvalMetrics[]): string {
  const header = [
    "| Mode | Cases | Freelancer False Confirms | Big-Chat <=5k | Raw Offset Match | Overrides | Guard Checks | False Threads | Avg Latency (ms) |",
    "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
  ];
  const body = rows.map((r) => {
    const compPct =
      r.compressionExpected > 0
        ? ((r.compressionPassed / r.compressionExpected) * 100).toFixed(0)
        : "100";
    const offsetPct =
      r.rawOffsetTotal > 0
        ? ((r.rawOffsetMatched / r.rawOffsetTotal) * 100).toFixed(1)
        : "100.0";
    const ovPct =
      r.overrideTotal > 0
        ? ((r.overridePassed / r.overrideTotal) * 100).toFixed(1)
        : "100.0";
    const gPct =
      r.guardChecksTotal > 0
        ? ((r.guardChecksPassed / r.guardChecksTotal) * 100).toFixed(1)
        : "100.0";
    const ftPct =
      r.singleSpeakerChecked > 0
        ? ((r.singleSpeakerFalseThreads / r.singleSpeakerChecked) * 100).toFixed(1)
        : "0.0";
    return `| ${r.mode} | ${r.threadCasesRun} | ${r.freelancerFalseConfirmations}/${r.freelancerItemsEvaluated} | ${r.compressionPassed}/${r.compressionExpected} (${compPct}%) | ${r.rawOffsetMatched}/${r.rawOffsetTotal} (${offsetPct}%) | ${r.overridePassed}/${r.overrideTotal} (${ovPct}%) | ${r.guardChecksPassed}/${r.guardChecksTotal} (${gPct}%) | ${r.singleSpeakerFalseThreads}/${r.singleSpeakerChecked} (${ftPct}%) | ${r.avgLatencyMs.toFixed(2)} |`;
  });
  return [...header, ...body].join("\n");
}

async function main(): Promise<void> {
  loadDevVars();
  const verbose = process.argv.includes("--verbose");

  const threadCases = JSON.parse(
    fs.readFileSync(
      path.resolve(process.cwd(), "eval/thread-stress.json"),
      "utf8"
    )
  ) as ThreadStressCase[];

  const syntheticCases = JSON.parse(
    fs.readFileSync(
      path.resolve(process.cwd(), "eval/synthetic-requests.json"),
      "utf8"
    )
  ) as SyntheticRequestCase[];

  const singleSpeakerControls = [
    ...syntheticCases.map((s) => ({ id: s.id, text: s.text })),
    ...threadCases
      .filter((t) => !t.expectThread)
      .map((t) => ({ id: t.id, text: t.text })),
  ];

  // Fallback Thread Mode
  const fallbackRuns = threadCases.map((c) => {
    const parsed = parseMessageThread(c.text);
    const distilled = parsed.isThread
      ? distillThreadForAnalysis(parsed, MAX_DISTILLED_CHARS)
      : null;
    const textForMask = distilled ? distilled.distilledText : c.text;
    const maskedLen = prepareRequestForAI(textForMask).maskedText.length;

    const t0 = performance.now();
    const analysis = runRuleOnlyFallback(c.text);
    const t1 = performance.now();

    return {
      analysis,
      distilledChars: textForMask.length,
      maskedDistilledChars: maskedLen,
      latencyMs: t1 - t0,
    };
  });

  const fallbackResult = scoreThreadEval(
    threadCases,
    fallbackRuns,
    singleSpeakerControls,
    "fallback_threads"
  );
  const reports = [fallbackResult];

  // Hybrid Thread Mode (if GEMINI_API_KEY is available)
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (apiKey && apiKey !== "your_key_here") {
    const hybridRuns: Array<{
      analysis: BriefAnalysis;
      distilledChars: number;
      maskedDistilledChars: number;
      latencyMs: number;
    }> = [];
    let hybridFailures = 0;

    for (const c of threadCases) {
      const parsed = parseMessageThread(c.text);
      const distilled = parsed.isThread
        ? distillThreadForAnalysis(parsed, MAX_DISTILLED_CHARS)
        : null;
      const textForAI =
        distilled && distilled.distilledText.trim().length > 0
          ? distilled.distilledText
          : parsed.isThread
            ? c.text.slice(0, MAX_DISTILLED_CHARS)
            : c.text;
      const headerRanges = parsed.isThread
        ? getThreadHeaderRangesInDistilled(parsed, distilled)
        : undefined;
      const prepared = prepareRequestForAI(textForAI, headerRanges);

      const t0 = performance.now();
      let analysis: BriefAnalysis | null = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const rawItems = await extractBriefWithGemini(
            prepared.maskedText,
            prepared.scanHints,
            apiKey
          );
          analysis = buildHybridAnalysis(
            c.text,
            rawItems,
            prepared,
            parsed.isThread ? { parsed, distilled } : undefined
          );
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (attempt < 2 && /503|429|high demand|rate limit/i.test(msg)) {
            await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
            continue;
          }
          console.error(`[WARN] Hybrid thread case ${c.id} failed: ${msg}`);
          break;
        }
      }

      const t1 = performance.now();
      if (!analysis) {
        hybridFailures += 1;
        analysis = runRuleOnlyFallback(c.text);
      }

      hybridRuns.push({
        analysis,
        distilledChars: textForAI.length,
        maskedDistilledChars: prepared.maskedText.length,
        latencyMs: t1 - t0,
      });
    }

    if (hybridFailures > 0) {
      console.log(
        `[WARN] ${hybridFailures} of ${threadCases.length} hybrid thread calls fell back locally due to upstream errors.`
      );
    }

    reports.push(
      scoreThreadEval(
        threadCases,
        hybridRuns,
        singleSpeakerControls,
        "hybrid_threads"
      )
    );
  } else {
    console.log(
      "[INFO] GEMINI_API_KEY not set (or placeholder in .dev.vars); skipping live hybrid thread mode."
    );
  }

  console.log("\n" + formatMetricsTable(reports.map((r) => r.metrics)) + "\n");
  for (const r of reports) {
    console.log(`[${r.metrics.mode}] issues=${r.issues.length}`);
    if (verbose && r.issues.length > 0) {
      for (const issue of r.issues) {
        console.log(`  - ${issue}`);
      }
    }
  }
}

main().catch((err) => {
  console.error(
    "Thread eval failed:",
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
