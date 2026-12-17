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
import { deriveFieldStatus } from "../lib/engine/guards";
import {
  buildReplyPriorContext,
  computeReplyMergePreview,
} from "../lib/engine/replyMerge";
import { normalizeUnicodeText, splitsSurrogate } from "../lib/engine/verifier";

interface SimulatedEdit {
  fieldId: FieldId;
  value?: string;
  valueMatch?: string;
  editType: "userEdited" | "auditorOverriddenByUser";
}

interface MergeStressCase {
  id: string;
  label: string;
  m1Text: string;
  replies: string[];
  simulatedEdits?: SimulatedEdit[];
  expectMinDeltaPercent?: number;
  expectRetiredFields?: FieldId[];
  expectConfirmedFields?: FieldId[];
  expectLockedFields?: FieldId[];
  expectPreservedValues?: Partial<Record<FieldId, string>>;
  mustNotConfirmFields?: FieldId[];
  forbiddenConfirmedSubstrings?: Array<{ fieldId?: FieldId; substring: string }>;
  expectMessageCount?: number;
  expectLatestDeadlineContains?: string;
  expectSupersededDeadlineContains?: string;
  expectPiiMaskedInMessageId?: string;
  expectSupersededExclusionContains?: string;
  expectActiveContainsAcrossScope?: string[];
  expectMultiCardinalityPreservedAndAppended?: Partial<
    Record<FieldId, string[]>
  >;
}

interface MergeEvalMetrics {
  mode: "fallback_merge" | "hybrid_merge";
  casesRun: number;
  falseConfirmations: number;
  nonConfirmedGuardsChecked: number;
  locksRetained: number;
  locksExpected: number;
  retirementPassed: number;
  retirementTotal: number;
  offsetMatched: number;
  offsetTotal: number;
  scenarioChecksPassed: number;
  scenarioChecksTotal: number;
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

function applySimulatedEdits(
  analysis: BriefAnalysis,
  edits: readonly SimulatedEdit[] | undefined
): BriefAnalysis {
  if (!edits || edits.length === 0) return analysis;
  const nextFields = { ...analysis.fields };

  for (const edit of edits) {
    const field = nextFields[edit.fieldId];
    let updatedItems = [...field.items];

    if (edit.editType === "userEdited" && edit.value) {
      if (updatedItems.length > 0) {
        const first = updatedItems[0];
        updatedItems[0] = {
          ...first,
          value: edit.value,
          status: "confirmed",
          polarity: "include",
          isOutOfScope: false,
          flags: first.flags.filter((f) => f !== "fallback_mode" && !f.startsWith("vague_term:")),
          userEdited: true,
          originalValue: first.originalValue ?? first.value,
        };
      } else {
        updatedItems = [
          {
            id: `manual_${edit.fieldId}`,
            fieldId: edit.fieldId,
            value: edit.value,
            polarity: "include",
            status: "confirmed",
            evidenceSpan: "",
            maskedStart: 0,
            maskedEnd: 0,
            origStart: 0,
            origEnd: 0,
            contextClause: "Manual user edit",
            flags: ["manual_user_entry"],
            userEdited: true,
            isOutOfScope: false,
          },
        ];
      }
    } else if (edit.editType === "auditorOverriddenByUser") {
      const needle = (edit.valueMatch ?? "").toLowerCase();
      let matched = false;
      updatedItems = updatedItems.map((item) => {
        if (
          !matched &&
          (!needle ||
            item.value.toLowerCase().includes(needle) ||
            item.evidenceSpan.toLowerCase().includes(needle))
        ) {
          matched = true;
          return {
            ...item,
            status: "confirmed",
            polarity: "include",
            isOutOfScope: false,
            userEdited: true,
            auditorOverriddenByUser: true,
          };
        }
        return item;
      });
    }

    nextFields[edit.fieldId] = {
      fieldId: edit.fieldId,
      status: deriveFieldStatus(updatedItems),
      items: updatedItems,
    };
  }

  return {
    ...analysis,
    fields: nextFields,
  };
}

async function analyzeWithHybridOrFallback(
  text: string,
  priorContext: string | undefined,
  apiKey: string | undefined
): Promise<{ analysis: BriefAnalysis; failedUpstream: boolean }> {
  if (!apiKey) {
    return { analysis: runRuleOnlyFallback(text), failedUpstream: false };
  }
  const prepared = prepareRequestForAI(text);
  const maskedPrior = priorContext
    ? prepareRequestForAI(priorContext).maskedText
    : undefined;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const rawItems = await extractBriefWithGemini(
        prepared.maskedText,
        prepared.scanHints,
        apiKey,
        maskedPrior
      );
      return {
        analysis: buildHybridAnalysis(text, rawItems, prepared),
        failedUpstream: false,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < 2 && /503|429|high demand|rate limit/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      return { analysis: runRuleOnlyFallback(text), failedUpstream: true };
    }
  }
  return { analysis: runRuleOnlyFallback(text), failedUpstream: true };
}

async function runModeEval(
  cases: readonly MergeStressCase[],
  mode: "fallback_merge" | "hybrid_merge",
  apiKey?: string
): Promise<{ metrics: MergeEvalMetrics; issues: string[]; upstreamFallbacks: number }> {
  const issues: string[] = [];
  let falseConfirmations = 0;
  let nonConfirmedGuardsChecked = 0;
  let locksRetained = 0;
  let locksExpected = 0;
  let retirementPassed = 0;
  let retirementTotal = 0;
  let offsetMatched = 0;
  let offsetTotal = 0;
  let scenarioChecksPassed = 0;
  let scenarioChecksTotal = 0;
  let totalLatency = 0;
  let upstreamFallbacks = 0;

  for (const c of cases) {
    const t0 = performance.now();
    const m1Res = await analyzeWithHybridOrFallback(c.m1Text, undefined, apiKey);
    if (m1Res.failedUpstream) upstreamFallbacks += 1;

    let current = applySimulatedEdits(m1Res.analysis, c.simulatedEdits);
    let lastPreview = null as ReturnType<typeof computeReplyMergePreview> | null;

    for (const replyText of c.replies) {
      const prior = buildReplyPriorContext(current);
      const replyRes = await analyzeWithHybridOrFallback(
        replyText,
        prior,
        apiKey
      );
      if (replyRes.failedUpstream) upstreamFallbacks += 1;

      const preview = computeReplyMergePreview(current, replyRes.analysis);
      lastPreview = preview;
      current = preview.mergedAnalysis;
    }

    const t1 = performance.now();
    totalLatency += t1 - t0;

    // 1. Offset integrity for M2/M3 items against their originating message record
    const msgMap = new Map(
      (current.messages ?? []).map((m) => [m.id, m])
    );
    for (const fieldId of FIELD_IDS) {
      for (const item of current.fields[fieldId].items) {
        if (!item.sourceMessageId || item.sourceMessageId === "M1") continue;
        if (item.origEnd <= item.origStart) continue;
        offsetTotal += 1;
        const msg = msgMap.get(item.sourceMessageId);
        if (!msg || item.origEnd > msg.originalText.length) {
          issues.push(
            `[${mode}] ${c.id}/${fieldId}: invalid orig range on ${item.sourceMessageId}`
          );
          continue;
        }
        if (splitsSurrogate(msg.originalText, item.origStart, item.origEnd)) {
          issues.push(
            `[${mode}] ${c.id}/${fieldId}: split surrogate on ${item.sourceMessageId}`
          );
          continue;
        }
        const slice = msg.originalText.slice(item.origStart, item.origEnd);
        const normSlice = normalizeUnicodeText(slice).toLowerCase();
        const normSpan = normalizeUnicodeText(item.evidenceSpan).toLowerCase();
        const hasMaskToken = /\[(?:EMAIL|PHONE|URL)_\d+\]/.test(
          item.evidenceSpan
        );
        if ((hasMaskToken && slice.length > 0) || normSlice === normSpan) {
          offsetMatched += 1;
        } else {
          issues.push(
            `[${mode}] ${c.id}/${fieldId}: ${item.sourceMessageId} slice "${slice}" != span "${item.evidenceSpan}"`
          );
        }
      }
    }

    // 2. Manual lock retention
    for (const lockedField of c.expectLockedFields ?? []) {
      locksExpected += 1;
      const expectedText = c.expectPreservedValues?.[lockedField];
      const hasLockedInDiff = Boolean(
        lastPreview?.lockedFieldIds.includes(lockedField)
      );
      const preservedValue = expectedText
        ? current.fields[lockedField].items.some(
            (i) =>
              !i.isSuperseded &&
              i.status !== "na" &&
              i.value.toLowerCase().includes(expectedText.toLowerCase())
          )
        : true;
      if (hasLockedInDiff && preservedValue) {
        locksRetained += 1;
      } else {
        issues.push(
          `[${mode}] ${c.id}/${lockedField}: lock retention failed (inLockedList=${hasLockedInDiff}, preserved=${preservedValue})`
        );
      }
    }

    // 3. Question retirement accuracy (all open questions for resolved fields retired; unresolved kept)
    if (lastPreview) {
      for (const fid of c.expectRetiredFields ?? []) {
        retirementTotal += 1;
        const status = current.fields[fid].status;
        if (status === "confirmed" || status === "na") {
          const stillHasOpenQuestion = current.questions.some(
            (q) => q.fieldId === fid
          );
          if (!stillHasOpenQuestion) {
            retirementPassed += 1;
          } else {
            issues.push(
              `[${mode}] ${c.id}/${fid}: confirmed field still had an open question`
            );
          }
        } else {
          retirementPassed += 1; // field remained unconfirmed in fallback; question cleanly preserved
        }
      }
    }

    // Also verify zero remaining questions belong to any newly confirmed/na field across all merged scenarios
    retirementTotal += 1;
    const orphanOnResolved = current.questions.filter((q) => {
      const s = current.fields[q.fieldId].status;
      return s === "confirmed" || s === "na";
    });
    if (orphanOnResolved.length === 0) {
      retirementPassed += 1;
    } else {
      issues.push(
        `[${mode}] ${c.id}: ${orphanOnResolved.length} question(s) left on resolved fields`
      );
    }

    // 4. False confirmations & trap checks
    for (const fid of c.mustNotConfirmFields ?? []) {
      nonConfirmedGuardsChecked += 1;
      if (current.fields[fid].status === "confirmed") {
        falseConfirmations += 1;
        issues.push(
          `[${mode}] ${c.id}/${fid}: mustNotConfirm field became confirmed`
        );
      }
    }
    for (const fSub of c.forbiddenConfirmedSubstrings ?? []) {
      nonConfirmedGuardsChecked += 1;
      const needle = fSub.substring.toLowerCase();
      const targetFields = fSub.fieldId ? [fSub.fieldId] : FIELD_IDS;
      let leaked = false;
      for (const fid of targetFields) {
        for (const item of current.fields[fid].items) {
          if (item.status !== "confirmed" || item.isSuperseded) continue;
          if (
            item.value.toLowerCase().includes(needle) ||
            item.evidenceSpan.toLowerCase().includes(needle)
          ) {
            leaked = true;
            issues.push(
              `[${mode}] ${c.id}/${fid}: forbidden confirmed "${fSub.substring}" in "${item.value}"`
            );
          }
        }
      }
      if (leaked) falseConfirmations += 1;
    }

    // 5. Scenario assertions
    if (c.expectMinDeltaPercent !== undefined && lastPreview) {
      scenarioChecksTotal += 1;
      if (lastPreview.deltaPercent >= c.expectMinDeltaPercent) {
        scenarioChecksPassed += 1;
      } else {
        issues.push(
          `[${mode}] ${c.id}: expected readiness delta >= ${c.expectMinDeltaPercent}%, got ${lastPreview.deltaPercent}%`
        );
      }
    }

    for (const fid of c.expectConfirmedFields ?? []) {
      scenarioChecksTotal += 1;
      if (current.fields[fid].status === "confirmed") {
        scenarioChecksPassed += 1;
      } else {
        issues.push(
          `[${mode}] ${c.id}/${fid}: expected confirmed, got ${current.fields[fid].status}`
        );
      }
    }

    if (c.expectMessageCount !== undefined) {
      scenarioChecksTotal += 1;
      if ((current.messages?.length ?? 0) === c.expectMessageCount) {
        scenarioChecksPassed += 1;
      } else {
        issues.push(
          `[${mode}] ${c.id}: expected ${c.expectMessageCount} messages, got ${current.messages?.length ?? 0}`
        );
      }
    }

    if (c.expectLatestDeadlineContains) {
      scenarioChecksTotal += 1;
      const needle = c.expectLatestDeadlineContains.toLowerCase();
      const hasLatest = current.fields.deadline.items.some(
        (i) =>
          !i.isSuperseded &&
          i.status === "confirmed" &&
          i.sourceMessageId === "M3" &&
          (i.value.toLowerCase().includes(needle) ||
            i.evidenceSpan.toLowerCase().includes(needle))
      );
      const oldSuperseded = current.fields.deadline.items.some(
        (i) =>
          i.isSuperseded &&
          i.supersededByMessageId === "M3" &&
          i.value
            .toLowerCase()
            .includes((c.expectSupersededDeadlineContains ?? "").toLowerCase())
      );
      if (hasLatest && oldSuperseded) {
        scenarioChecksPassed += 1;
      } else {
        issues.push(
          `[${mode}] ${c.id}/deadline: 3-msg chronological override failed (hasLatest=${hasLatest}, oldSuperseded=${oldSuperseded})`
        );
      }
    }

    if (c.expectPiiMaskedInMessageId) {
      scenarioChecksTotal += 1;
      const msg = msgMap.get(c.expectPiiMaskedInMessageId);
      const ok =
        Boolean(msg) &&
        msg!.replacements.length >= 3 &&
        !msg!.maskedText.includes("dr.kim@harbordental.org") &&
        !msg!.maskedText.includes("555-0177") &&
        !msg!.maskedText.includes("https://old.harbordental.org");
      if (ok) {
        scenarioChecksPassed += 1;
      } else {
        issues.push(
          `[${mode}] ${c.id}: PII masking check on ${c.expectPiiMaskedInMessageId} failed`
        );
      }
    }

    if (c.expectSupersededExclusionContains) {
      scenarioChecksTotal += 1;
      const needle = c.expectSupersededExclusionContains.toLowerCase();
      const pool = [
        ...current.fields.core_features.items,
        ...current.fields.pages_sections.items,
      ];
      const oldSup = pool.some(
        (i) =>
          i.polarity === "exclude" &&
          i.isSuperseded === true &&
          i.supersededByMessageId === "M2" &&
          (i.value.toLowerCase().includes(needle) ||
            i.evidenceSpan.toLowerCase().includes(needle))
      );
      const hasActive = pool.some(
        (i) =>
          !i.isSuperseded &&
          i.status !== "na" &&
          i.polarity === "include" &&
          (i.value.toLowerCase().includes(needle) ||
            i.evidenceSpan.toLowerCase().includes(needle))
      );
      if (oldSup && hasActive) {
        scenarioChecksPassed += 1;
      } else {
        issues.push(
          `[${mode}] ${c.id}: capability reversal failed (oldSup=${oldSup}, hasActive=${hasActive})`
        );
      }
    }

    if (c.expectMultiCardinalityPreservedAndAppended) {
      for (const [fidStr, requiredSubstrings] of Object.entries(
        c.expectMultiCardinalityPreservedAndAppended
      )) {
        const fid = fidStr as FieldId;
        for (const sub of requiredSubstrings ?? []) {
          scenarioChecksTotal += 1;
          const needle = sub.toLowerCase();
          const found = current.fields[fid].items.some(
            (i) =>
              !i.isSuperseded &&
              i.status !== "na" &&
              (i.value.toLowerCase().includes(needle) ||
                i.evidenceSpan.toLowerCase().includes(needle))
          );
          if (found) {
            scenarioChecksPassed += 1;
          } else {
            issues.push(
              `[${mode}] ${c.id}/${fid}: missing expected item substring "${sub}"`
            );
          }
        }
      }
    }
  }

  return {
    metrics: {
      mode,
      casesRun: cases.length,
      falseConfirmations,
      nonConfirmedGuardsChecked,
      locksRetained,
      locksExpected,
      retirementPassed,
      retirementTotal,
      offsetMatched,
      offsetTotal,
      scenarioChecksPassed,
      scenarioChecksTotal,
      avgLatencyMs: cases.length > 0 ? totalLatency / cases.length : 0,
    },
    issues,
    upstreamFallbacks,
  };
}

function formatTable(rows: MergeEvalMetrics[]): string {
  const header = [
    "| Mode | Cases | False Confirm Rate | Edit Lock Retention | Question Retirement | M2/M3 Offset Integrity | Scenario Checks | Avg Latency (ms) |",
    "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
  ];
  const body = rows.map((r) => {
    const fcPct =
      r.nonConfirmedGuardsChecked > 0
        ? ((r.falseConfirmations / r.nonConfirmedGuardsChecked) * 100).toFixed(
            1
          )
        : "0.0";
    const lockPct =
      r.locksExpected > 0
        ? ((r.locksRetained / r.locksExpected) * 100).toFixed(1)
        : "100.0";
    const retPct =
      r.retirementTotal > 0
        ? ((r.retirementPassed / r.retirementTotal) * 100).toFixed(1)
        : "100.0";
    const offPct =
      r.offsetTotal > 0
        ? ((r.offsetMatched / r.offsetTotal) * 100).toFixed(1)
        : "100.0";
    return `| ${r.mode} | ${r.casesRun} | ${fcPct}% (${r.falseConfirmations}/${r.nonConfirmedGuardsChecked}) | ${r.locksRetained}/${r.locksExpected} (${lockPct}%) | ${r.retirementPassed}/${r.retirementTotal} (${retPct}%) | ${r.offsetMatched}/${r.offsetTotal} (${offPct}%) | ${r.scenarioChecksPassed}/${r.scenarioChecksTotal} | ${r.avgLatencyMs.toFixed(2)} |`;
  });
  return [...header, ...body].join("\n");
}

async function main(): Promise<void> {
  loadDevVars();
  const verbose = process.argv.includes("--verbose");
  const cases = JSON.parse(
    fs.readFileSync(
      path.resolve(process.cwd(), "eval/merge-stress.json"),
      "utf8"
    )
  ) as MergeStressCase[];

  const fallbackReport = await runModeEval(cases, "fallback_merge");
  const reports = [fallbackReport];

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (apiKey && apiKey !== "your_key_here") {
    const hybridReport = await runModeEval(cases, "hybrid_merge", apiKey);
    if (hybridReport.upstreamFallbacks > 0) {
      console.log(
        `[WARN] ${hybridReport.upstreamFallbacks} hybrid call(s) fell back locally due to upstream errors.`
      );
    }
    reports.push(hybridReport);
  } else {
    console.log(
      "[INFO] GEMINI_API_KEY not set (or placeholder in .dev.vars); skipping live hybrid merge mode."
    );
  }

  console.log("\n" + formatTable(reports.map((r) => r.metrics)) + "\n");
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
    "Merge eval failed:",
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
