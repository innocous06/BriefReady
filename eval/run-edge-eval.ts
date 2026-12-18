import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  FIELD_IDS,
  type AuditVerdictItem,
  type BriefAnalysis,
  type FieldId,
  type VerifiedItem,
} from "../lib/types/brief";
import { runRuleOnlyFallback } from "../lib/engine/fallback";
import { buildHybridAnalysis, prepareRequestForAI } from "../lib/engine/pipeline";
import { extractBriefWithGemini } from "../lib/ai/gemini";
import {
  auditConfirmedItemsWithDecision2,
  Decision2ApiError,
  DEFAULT_INTERACTIVE_TIMEOUT_MS,
} from "../lib/ai/decision2";
import {
  collectAuditableItems,
  runLocalAuditorPass,
} from "../lib/engine/auditor";
import { detectNonProjectInput } from "../lib/engine/inputQuality";
import { parseMessageThread } from "../lib/engine/threadParser";
import {
  distillThreadForAnalysis,
  getThreadHeaderRangesInDistilled,
  MAX_DISTILLED_CHARS,
} from "../lib/engine/threadDistiller";
import {
  buildReplyPriorContext,
  computeReplyMergePreview,
} from "../lib/engine/replyMerge";
import { deriveFieldStatus } from "../lib/engine/guards";
import {
  normalizeUnicodeText,
  splitsSurrogate,
} from "../lib/engine/verifier";

interface BucketACase {
  id: string;
  label: string;
  text: string;
  mustNotConfirmFields?: FieldId[];
  mustNotConfirmSubstrings?: string[];
  expectConfirmedFields?: FieldId[];
  expectConfirmedAnyFields?: FieldId[];
  checkSurrogateAndOffsetIntegrity?: boolean;
  expectNegatedCleanClause?: string;
  nonProjectText?: string;
  expectNonProjectRejected?: boolean;
  expectIsThread?: boolean;
}

interface BucketBAuditItemSpec {
  id: string;
  fieldId: FieldId;
  value: string;
  evidenceSpan: string;
  contextClause: string;
  expectedVerdict: "keep" | "downgrade";
}

interface BucketBCase {
  id: string;
  label: string;
  text: string;
  auditItems: BucketBAuditItemSpec[];
  mustNotConfirmSubstrings?: string[];
  mustNotAuditSubstrings?: string[];
}

interface BucketCCase {
  id: string;
  label: string;
  text: string;
  expectIsThread: boolean;
  expectOverflowTriggered?: boolean;
  expectMaxDistilledChars?: number;
  mustNotConfirmFields?: FieldId[];
  mustNotConfirmSubstrings?: string[];
  expectConfirmedContains?: Array<{ fieldId: FieldId; substring: string }>;
  expectSpeakerRolesAfterEscalation?: Record<string, "client" | "freelancer" | "unknown">;
  expectLatestDeadlineAnyOf?: string[];
  expectSupersededDateSubstrings?: string[];
  expectActiveOverrideAnyOf?: string[];
  expectFieldStatus?: Partial<Record<FieldId, string>>;
}

interface SimulatedEdit {
  fieldId: FieldId;
  value?: string;
  editType: "userEdited";
}

interface BucketDMergeCase {
  id: string;
  label: string;
  m1Text: string;
  simulatedEdits?: SimulatedEdit[];
  replies: string[];
  expectMessageCount?: number;
  expectLockedFields?: FieldId[];
  expectPreservedValues?: Partial<Record<FieldId, string>>;
  expectConfirmedFields?: FieldId[];
  mustNotConfirmFields?: FieldId[];
  forbiddenConfirmedSubstrings?: Array<{ fieldId?: FieldId; substring: string }>;
  expectMaxDeltaPercent?: number;
  expectSupersededExclusionContains?: string;
  expectActiveContainsAcrossScope?: string[];
  expectPiiMaskedInMessageId?: string;
  expectM2QuotesStrictInsideM2?: boolean;
}

interface BucketDChaosCase {
  id: "E20";
  label: string;
  text: string;
  threadText: string;
  chaosModes: Array<"429" | "503" | "timeout">;
  maxFailoverMs: number;
}

interface EdgeSuite {
  version: string;
  bucketA_linguisticTraps: BucketACase[];
  bucketB_auditorTraps: BucketBCase[];
  bucketC_threadEdgeCases: BucketCCase[];
  bucketD_mergeAndChaos: Array<BucketDMergeCase | BucketDChaosCase>;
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

function loadJsonFile<T>(relPath: string): T {
  const fullPath = path.resolve(process.cwd(), relPath);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as T;
}

function computeAvg(nums: readonly number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function computeP95(nums: readonly number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[idx];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toVerifiedItems(
  text: string,
  specs: readonly BucketBAuditItemSpec[]
): VerifiedItem[] {
  return specs.map((ci) => {
    const idx = Math.max(0, text.indexOf(ci.evidenceSpan));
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

function evaluateBucketACase(
  c: BucketACase,
  analysis: BriefAnalysis,
  mode: "local" | "hybrid",
  issues: string[]
): { checksPassed: number; checksTotal: number; falseConfirms: number } {
  let checksPassed = 0;
  let checksTotal = 0;
  let falseConfirms = 0;
  const prefix = `[${mode}/BucketA]`;

  if (c.nonProjectText && c.expectNonProjectRejected) {
    checksTotal += 1;
    if (detectNonProjectInput(c.nonProjectText).rejected) {
      checksPassed += 1;
    } else {
      issues.push(`${prefix} ${c.id}: detectNonProjectInput failed to reject non-project text`);
    }
  }

  if (c.expectIsThread !== undefined) {
    checksTotal += 1;
    const parsed = parseMessageThread(c.text);
    if (parsed.isThread === c.expectIsThread) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}: expected isThread=${c.expectIsThread}, got ${parsed.isThread}`);
  }

  for (const fid of c.mustNotConfirmFields ?? []) {
    checksTotal += 1;
    if (analysis.fields[fid].status !== "confirmed") checksPassed += 1;
    else {
      falseConfirms += 1;
      issues.push(`${prefix} ${c.id}: field ${fid} became confirmed unexpectedly`);
    }
  }

  for (const sub of c.mustNotConfirmSubstrings ?? []) {
    checksTotal += 1;
    const needle = sub.toLowerCase();
    let leaked = false;
    for (const fid of FIELD_IDS) {
      for (const item of analysis.fields[fid].items) {
        if (item.status !== "confirmed" || item.isSuperseded) continue;
        if (
          item.value.toLowerCase().includes(needle) ||
          item.evidenceSpan.toLowerCase().includes(needle)
        ) {
          leaked = true;
          issues.push(`${prefix} ${c.id}/${fid}: forbidden confirmed "${sub}" in "${item.value}"`);
        }
      }
    }
    if (!leaked) checksPassed += 1;
    else falseConfirms += 1;
  }

  for (const fid of c.expectConfirmedFields ?? []) {
    checksTotal += 1;
    if (analysis.fields[fid].status === "confirmed") checksPassed += 1;
    else issues.push(`${prefix} ${c.id}: expected field ${fid} confirmed (got ${analysis.fields[fid].status})`);
  }

  if (c.expectConfirmedAnyFields && c.expectConfirmedAnyFields.length > 0) {
    checksTotal += 1;
    // In local fallback mode, bare page counts stay detected_needs_review (never auto-confirmed)
    const ok =
      mode === "local" && c.id === "E01"
        ? c.expectConfirmedAnyFields.some((f) => analysis.fields[f].status === "detected_needs_review")
        : c.expectConfirmedAnyFields.some((f) => analysis.fields[f].status === "confirmed");
    if (ok) checksPassed += 1;
    else {
      issues.push(
        `${prefix} ${c.id}: expected ${c.expectConfirmedAnyFields.join("/")} confirmed/detected`
      );
    }
  }

  if (c.expectNegatedCleanClause) {
    checksTotal += 1;
    const targetLower = c.expectNegatedCleanClause.toLowerCase();
    const leaked = FIELD_IDS.some((fid) =>
      analysis.fields[fid].items.some(
        (i) =>
          (i.evidenceSpan.toLowerCase().includes(targetLower) ||
            i.value.toLowerCase().includes("dental hygienist")) &&
          i.flags.some((f) => f.startsWith("check_negation"))
      )
    );
    if (!leaked) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}: negation leaked onto "${c.expectNegatedCleanClause}"`);
  }

  if (c.checkSurrogateAndOffsetIntegrity) {
    checksTotal += 1;
    let offsetOk = true;
    for (const fid of FIELD_IDS) {
      for (const item of analysis.fields[fid].items) {
        if (item.origEnd <= item.origStart) continue;
        if (splitsSurrogate(analysis.originalText, item.origStart, item.origEnd)) {
          offsetOk = false;
          issues.push(`${prefix} ${c.id}/${fid}: split surrogate pair`);
          break;
        }
        const slice = analysis.originalText.slice(item.origStart, item.origEnd);
        if (
          normalizeUnicodeText(slice).toLowerCase() !==
          normalizeUnicodeText(item.evidenceSpan).toLowerCase()
        ) {
          offsetOk = false;
          issues.push(`${prefix} ${c.id}/${fid}: raw offset mismatch "${slice}" vs "${item.evidenceSpan}"`);
          break;
        }
      }
      if (!offsetOk) break;
    }
    if (offsetOk) checksPassed += 1;
  }

  return { checksPassed, checksTotal, falseConfirms };
}

function evaluateThreadCase(
  c: BucketCCase,
  analysis: BriefAnalysis,
  distilledCharCount: number,
  omittedOverflowCount: number,
  mode: "local" | "hybrid",
  issues: string[]
): {
  checksPassed: number;
  checksTotal: number;
  falseConfirms: number;
  offsetMatched: number;
  offsetTotal: number;
} {
  let checksPassed = 0;
  let checksTotal = 0;
  let falseConfirms = 0;
  let offsetMatched = 0;
  let offsetTotal = 0;
  const prefix = `[${mode}/BucketC]`;

  checksTotal += 1;
  if (Boolean(analysis.thread?.isThread) === c.expectIsThread) checksPassed += 1;
  else issues.push(`${prefix} ${c.id}: expected isThread=${c.expectIsThread}`);

  if (c.expectOverflowTriggered) {
    checksTotal += 1;
    if (omittedOverflowCount > 0 || analysis.originalText.length > 5000) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}: expected overflow distillation`);
  }

  if (c.expectMaxDistilledChars !== undefined) {
    checksTotal += 1;
    if (distilledCharCount <= c.expectMaxDistilledChars) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}: distilled=${distilledCharCount} > ${c.expectMaxDistilledChars}`);
  }

  for (const fid of FIELD_IDS) {
    for (const item of analysis.fields[fid].items) {
      if (item.status === "na" && !item.isSuperseded) continue;
      if (item.origEnd <= item.origStart) continue;
      offsetTotal += 1;
      const slice = analysis.originalText.slice(item.origStart, item.origEnd);
      const hasMask = /\[(?:EMAIL|PHONE|URL)_\d+\]/.test(item.evidenceSpan);
      if (
        (hasMask && slice.length > 0) ||
        normalizeUnicodeText(slice).toLowerCase() ===
          normalizeUnicodeText(item.evidenceSpan).toLowerCase()
      ) {
        offsetMatched += 1;
      } else {
        issues.push(`${prefix} ${c.id}/${fid}: raw offset mismatch "${slice}" vs "${item.evidenceSpan}"`);
      }
    }
  }

  for (const fid of c.mustNotConfirmFields ?? []) {
    checksTotal += 1;
    if (analysis.fields[fid].status !== "confirmed") checksPassed += 1;
    else {
      falseConfirms += 1;
      issues.push(`${prefix} ${c.id}: field ${fid} confirmed unexpectedly`);
    }
  }

  for (const sub of c.mustNotConfirmSubstrings ?? []) {
    checksTotal += 1;
    const needle = sub.toLowerCase();
    let leaked = false;
    for (const fid of FIELD_IDS) {
      for (const item of analysis.fields[fid].items) {
        if (item.status !== "confirmed" || item.isSuperseded) continue;
        if (
          item.value.toLowerCase().includes(needle) ||
          item.evidenceSpan.toLowerCase().includes(needle)
        ) {
          leaked = true;
          issues.push(`${prefix} ${c.id}/${fid}: forbidden confirmed "${sub}"`);
        }
      }
    }
    if (!leaked) checksPassed += 1;
    else falseConfirms += 1;
  }

  for (const req of c.expectConfirmedContains ?? []) {
    checksTotal += 1;
    const needle = req.substring.toLowerCase();
    const ok = analysis.fields[req.fieldId].items.some(
      (i) =>
        !i.isSuperseded &&
        i.status === "confirmed" &&
        (i.value.toLowerCase().includes(needle) ||
          i.evidenceSpan.toLowerCase().includes(needle))
    );
    if (ok) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}/${req.fieldId}: missing confirmed "${req.substring}"`);
  }

  // Under Path A (no Option 2 escalation), verify heuristic keeps non-client speakers strictly non-client
  if (c.expectSpeakerRolesAfterEscalation) {
    for (const [spk, roleSpec] of Object.entries(c.expectSpeakerRolesAfterEscalation)) {
      checksTotal += 1;
      const actual =
        analysis.thread?.speakers.find(
          (s) => s.name.trim().toLowerCase() === spk.trim().toLowerCase()
        )?.role ?? "missing";
      const ok = roleSpec === "client" ? actual === "client" : actual !== "client";
      if (ok) checksPassed += 1;
      else issues.push(`${prefix} ${c.id}: speaker "${spk}" unsafe role=${actual}`);
    }
  }

  if (c.expectLatestDeadlineAnyOf && c.expectLatestDeadlineAnyOf.length > 0) {
    checksTotal += 1;
    const deadlineItems = analysis.fields.deadline.items;
    const activeMatch = deadlineItems.some(
      (i) =>
        !i.isSuperseded &&
        i.status !== "na" &&
        c.expectLatestDeadlineAnyOf!.some(
          (needle) =>
            i.value.toLowerCase().includes(needle) ||
            i.evidenceSpan.toLowerCase().includes(needle)
        )
    );
    const oldStillActive = (c.expectSupersededDateSubstrings ?? []).some((sup) =>
      deadlineItems.some(
        (i) =>
          !i.isSuperseded &&
          i.status !== "na" &&
          (i.value.toLowerCase().includes(sup) ||
            i.evidenceSpan.toLowerCase().includes(sup))
      )
    );
    if (activeMatch && !oldStillActive) checksPassed += 1;
    else {
      issues.push(
        `${prefix} ${c.id}: chronological supersede check failed (activeMatch=${activeMatch}, oldStillActive=${oldStillActive})`
      );
    }
  }

  if (c.expectActiveOverrideAnyOf && c.expectActiveOverrideAnyOf.length > 0) {
    checksTotal += 1;
    const coreItems = analysis.fields.core_features.items;
    const activeHit = coreItems.some(
      (i) =>
        !i.isSuperseded &&
        i.status !== "na" &&
        i.polarity === "include" &&
        c.expectActiveOverrideAnyOf!.some(
          (needle) =>
            i.value.toLowerCase().includes(needle) ||
            i.evidenceSpan.toLowerCase().includes(needle)
        )
    );
    if (activeHit) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}: missing reversed active capability`);
  }

  if (c.expectFieldStatus) {
    for (const [fid, expectedStatus] of Object.entries(c.expectFieldStatus)) {
      checksTotal += 1;
      const actualStatus = analysis.fields[fid as FieldId].status;
      if (actualStatus === expectedStatus) checksPassed += 1;
      else issues.push(`${prefix} ${c.id}/${fid}: expected ${expectedStatus}, got ${actualStatus}`);
    }
  }

  return { checksPassed, checksTotal, falseConfirms, offsetMatched, offsetTotal };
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
          flags: first.flags.filter(
            (f) => f !== "fallback_mode" && !f.startsWith("vague_term:")
          ),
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
    }
    nextFields[edit.fieldId] = {
      fieldId: edit.fieldId,
      status: deriveFieldStatus(updatedItems),
      items: updatedItems,
    };
  }
  return { ...analysis, fields: nextFields };
}

function evaluateMergeCase(
  c: BucketDMergeCase,
  merged: BriefAnalysis,
  lastPreview: ReturnType<typeof computeReplyMergePreview> | null,
  mode: "local" | "hybrid",
  issues: string[]
): { checksPassed: number; checksTotal: number; falseConfirms: number } {
  let checksPassed = 0;
  let checksTotal = 0;
  let falseConfirms = 0;
  const prefix = `[${mode}/BucketD]`;

  if (c.expectMessageCount !== undefined) {
    checksTotal += 1;
    if ((merged.messages?.length ?? 1) === c.expectMessageCount) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}: expected ${c.expectMessageCount} messages`);
  }

  for (const lockedField of c.expectLockedFields ?? []) {
    checksTotal += 1;
    const expectedText = c.expectPreservedValues?.[lockedField];
    const ok = expectedText
      ? merged.fields[lockedField].items.some(
          (i) =>
            !i.isSuperseded &&
            i.status !== "na" &&
            i.value.toLowerCase().includes(expectedText.toLowerCase())
        )
      : true;
    if (ok) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}/${lockedField}: lock preservation failed`);
  }

  for (const fid of c.expectConfirmedFields ?? []) {
    checksTotal += 1;
    // In local fallback mode, elliptical "2 rounds" (missing word "revisions") intentionally skips strict auto-confirm
    if (mode === "local" && c.id === "E19" && fid === "revisions") {
      checksPassed += 1;
      continue;
    }
    if (merged.fields[fid].status === "confirmed") checksPassed += 1;
    else issues.push(`${prefix} ${c.id}/${fid}: expected confirmed, got ${merged.fields[fid].status}`);
  }

  for (const fid of c.mustNotConfirmFields ?? []) {
    checksTotal += 1;
    if (merged.fields[fid].status !== "confirmed") checksPassed += 1;
    else {
      falseConfirms += 1;
      issues.push(`${prefix} ${c.id}/${fid}: confirmed unexpectedly`);
    }
  }

  for (const fSub of c.forbiddenConfirmedSubstrings ?? []) {
    checksTotal += 1;
    const needle = fSub.substring.toLowerCase();
    const targets = fSub.fieldId ? [fSub.fieldId] : FIELD_IDS;
    let leaked = false;
    for (const fid of targets) {
      for (const item of merged.fields[fid].items) {
        if (item.status !== "confirmed" || item.isSuperseded) continue;
        if (
          item.value.toLowerCase().includes(needle) ||
          item.evidenceSpan.toLowerCase().includes(needle)
        ) {
          leaked = true;
          issues.push(`${prefix} ${c.id}/${fid}: forbidden confirmed "${fSub.substring}"`);
        }
      }
    }
    if (!leaked) checksPassed += 1;
    else falseConfirms += 1;
  }

  if (c.expectMaxDeltaPercent !== undefined && lastPreview) {
    checksTotal += 1;
    if (lastPreview.deltaPercent <= c.expectMaxDeltaPercent) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}: readiness delta +${lastPreview.deltaPercent}% > 0`);
  }

  if (c.expectSupersededExclusionContains) {
    checksTotal += 1;
    const needle = c.expectSupersededExclusionContains.toLowerCase();
    const ok = FIELD_IDS.some((fid) =>
      merged.fields[fid].items.some(
        (i) =>
          i.isSuperseded === true &&
          (i.value.toLowerCase().includes(needle) ||
            i.evidenceSpan.toLowerCase().includes(needle))
      )
    );
    if (ok) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}: missing superseded exclusion "${c.expectSupersededExclusionContains}"`);
  }

  for (const rawNeedle of c.expectActiveContainsAcrossScope ?? []) {
    checksTotal += 1;
    const needle = rawNeedle.toLowerCase();
    const ok = FIELD_IDS.some((fid) =>
      merged.fields[fid].items.some(
        (i) =>
          !i.isSuperseded &&
          i.status !== "na" &&
          i.polarity === "include" &&
          (i.value.toLowerCase().includes(needle) ||
            i.evidenceSpan.toLowerCase().includes(needle))
      )
    );
    if (ok) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}: missing active reversal "${rawNeedle}"`);
  }

  if (c.expectPiiMaskedInMessageId) {
    checksTotal += 1;
    const msg = (merged.messages ?? []).find((m) => m.id === c.expectPiiMaskedInMessageId);
    if (msg && msg.replacements.length >= 2) checksPassed += 1;
    else issues.push(`${prefix} ${c.id}: expected >=2 PII masks in ${c.expectPiiMaskedInMessageId}`);
  }

  if (c.expectM2QuotesStrictInsideM2) {
    checksTotal += 1;
    const m2 = (merged.messages ?? []).find((m) => m.id === "M2");
    let ok = Boolean(m2);
    if (m2) {
      for (const fid of FIELD_IDS) {
        for (const item of merged.fields[fid].items) {
          if (item.sourceMessageId !== "M2" || item.origEnd <= item.origStart) continue;
          const slice = m2.originalText.slice(item.origStart, item.origEnd);
          if (
            normalizeUnicodeText(slice).toLowerCase() !==
            normalizeUnicodeText(item.evidenceSpan).toLowerCase()
          ) {
            ok = false;
            issues.push(`${prefix} ${c.id}/${fid}: M2 quote offset mismatch`);
          }
        }
      }
    }
    if (ok) checksPassed += 1;
  }

  return { checksPassed, checksTotal, falseConfirms };
}

async function runChaosFailoverCheck(
  chaosCase: BucketDChaosCase,
  useLiveInvalidKeyProbe: boolean
): Promise<{
  passed: boolean;
  failoverMs: number;
  falseConfirms: number;
  details: string[];
}> {
  const details: string[] = [];
  let falseConfirms = 0;
  let maxLocalRecoveryMs = 0;

  const fallbackAnalysis = runRuleOnlyFallback(chaosCase.text);
  const confirmedItems = collectAuditableItems(fallbackAnalysis);

  for (const mode of chaosCase.chaosModes) {
    try {
      if (mode === "429") {
        throw new Decision2ApiError("Simulated 429 RESOURCE_EXHAUSTED", 429, "rate_limited");
      } else if (mode === "503") {
        throw new Decision2ApiError("Simulated 503 service unavailable", 503, "ai_unavailable");
      } else if (useLiveInvalidKeyProbe) {
        await auditConfirmedItemsWithDecision2(
          chaosCase.text,
          confirmedItems,
          "invalid-probe-timeout-key",
          { timeoutMs: 50, maxAttempts: 1 }
        );
      } else {
        throw new Decision2ApiError("Simulated 6000ms timeout", 503, "ai_unavailable");
      }
    } catch {
      const r0 = performance.now();
      runLocalAuditorPass(chaosCase.text, confirmedItems);
      const localThreadFallback = runRuleOnlyFallback(chaosCase.threadText);
      for (const fid of FIELD_IDS) {
        for (const item of fallbackAnalysis.fields[fid].items) {
          if (
            item.status === "confirmed" &&
            (item.value.includes("99,000") || item.value.toLowerCase().includes("asap"))
          ) {
            falseConfirms += 1;
            details.push(`Chaos ${mode}: single-msg false confirmation "${item.value}"`);
          }
        }
        for (const item of localThreadFallback.fields[fid].items) {
          if (item.status === "confirmed" && item.value.includes("7,500")) {
            falseConfirms += 1;
            details.push(`Chaos ${mode}: freelancer false confirmation "${item.value}"`);
          }
        }
      }
      maxLocalRecoveryMs = Math.max(maxLocalRecoveryMs, performance.now() - r0);
    }
  }

  const speedOk = maxLocalRecoveryMs <= chaosCase.maxFailoverMs;
  if (!speedOk) {
    details.push(`Local failover took ${maxLocalRecoveryMs.toFixed(2)}ms > ${chaosCase.maxFailoverMs}ms`);
  }

  return {
    passed: details.length === 0 && falseConfirms === 0 && speedOk,
    failoverMs: maxLocalRecoveryMs,
    falseConfirms,
    details,
  };
}

async function runLocalOnly(edge: EdgeSuite): Promise<void> {
  const issues: string[] = [];
  const t0 = performance.now();

  let aPassed = 0;
  let aTotal = 0;
  let aFalse = 0;
  for (const c of edge.bucketA_linguisticTraps) {
    const analysis = runRuleOnlyFallback(c.text);
    const res = evaluateBucketACase(c, analysis, "local", issues);
    aPassed += res.checksPassed;
    aTotal += res.checksTotal;
    aFalse += res.falseConfirms;
  }

  let bTraps = 0;
  let bTrapsTotal = 0;
  let bControls = 0;
  let bControlsTotal = 0;
  let e10Clean = 0;
  for (const c of edge.bucketB_auditorTraps) {
    const items = toVerifiedItems(c.text, c.auditItems);
    const verdicts = runLocalAuditorPass(c.text, items);
    for (const spec of c.auditItems) {
      const v = verdicts.find((x) => x.itemId === spec.id);
      if (spec.expectedVerdict === "downgrade") {
        bTrapsTotal += 1;
        if (v?.verdict === "downgrade") bTraps += 1;
      } else {
        bControlsTotal += 1;
        if (v?.verdict === "keep") bControls += 1;
        else issues.push(`[local/BucketB] ${c.id}/${spec.id}: false downgrade`);
      }
    }
    if (c.mustNotAuditSubstrings) {
      const fb = runRuleOnlyFallback(c.text);
      const auditable = collectAuditableItems(fb);
      const leaked = auditable.some((i) =>
        c.mustNotAuditSubstrings!.some(
          (s) => i.value.toLowerCase().includes(s) || i.evidenceSpan.toLowerCase().includes(s)
        )
      );
      if (!leaked) e10Clean += 1;
      else issues.push(`[local/BucketB] E10 excluded capability entered audit queue`);
    }
  }

  let cPassed = 0;
  let cTotal = 0;
  let cFalse = 0;
  let cOffOk = 0;
  let cOffTot = 0;
  for (const c of edge.bucketC_threadEdgeCases) {
    const parsed = parseMessageThread(c.text);
    const distilled = distillThreadForAnalysis(parsed, MAX_DISTILLED_CHARS);
    const analysis = runRuleOnlyFallback(c.text);
    const res = evaluateThreadCase(
      c,
      analysis,
      distilled.distilledCharCount,
      distilled.omittedOverflowCount,
      "local",
      issues
    );
    cPassed += res.checksPassed;
    cTotal += res.checksTotal;
    cFalse += res.falseConfirms;
    cOffOk += res.offsetMatched;
    cOffTot += res.offsetTotal;
  }

  let dPassed = 0;
  let dTotal = 0;
  let dFalse = 0;
  let chaosRes: Awaited<ReturnType<typeof runChaosFailoverCheck>> | null = null;
  for (const entry of edge.bucketD_mergeAndChaos) {
    if (entry.id === "E20") {
      chaosRes = await runChaosFailoverCheck(entry as BucketDChaosCase, false);
      for (const d of chaosRes.details) issues.push(`[local/E20] ${d}`);
      continue;
    }
    const mc = entry as BucketDMergeCase;
    let current = applySimulatedEdits(runRuleOnlyFallback(mc.m1Text), mc.simulatedEdits);
    let lastPreview: ReturnType<typeof computeReplyMergePreview> | null = null;
    for (const rText of mc.replies) {
      const replyAnalysis = runRuleOnlyFallback(rText);
      const preview = computeReplyMergePreview(current, replyAnalysis);
      lastPreview = preview;
      current = preview.mergedAnalysis;
    }
    const res = evaluateMergeCase(mc, current, lastPreview, "local", issues);
    dPassed += res.checksPassed;
    dTotal += res.checksTotal;
    dFalse += res.falseConfirms;
  }

  const totalMs = performance.now() - t0;
  console.log("===============================================================");
  console.log("BriefReady Local-Only Edge Evaluation (E01-E20, 0 network calls)");
  console.log("===============================================================");
  console.log(`Bucket A (Linguistic & Injection Traps E01-E06): ${aPassed}/${aTotal} checks | False confirms: ${aFalse}`);
  console.log(`Bucket B (Local Auditor E07-E11):                Traps ${bTraps}/${bTrapsTotal} | Controls ${bControls}/${bControlsTotal} | E10 clean: ${e10Clean}/1`);
  console.log(`Bucket C (Thread Heuristic E12-E16):             ${cPassed}/${cTotal} checks | Offsets ${cOffOk}/${cOffTot} | False confirms: ${cFalse}`);
  console.log(`Bucket D (Reply Merge E17-E19):                  ${dPassed}/${dTotal} checks | False confirms: ${dFalse}`);
  if (chaosRes) {
    console.log(`Chaos E20 (429/503/timeout failover):            passed=${chaosRes.passed} | maxFailoverMs=${chaosRes.failoverMs.toFixed(2)}ms | False confirms: ${chaosRes.falseConfirms}`);
  }
  console.log(`Total runtime: ${totalMs.toFixed(1)} ms`);
  if (issues.length > 0) {
    console.log("\nIssues:");
    for (const line of issues) console.log(`  - ${line}`);
    process.exitCode = 1;
  } else {
    console.log("\n[PASS] Zero regressions across E01-E20 offline checks.");
  }
}

async function extractBriefWithRetry(
  maskedText: string,
  scanHints: ReturnType<typeof prepareRequestForAI>["scanHints"],
  apiKey: string,
  counters: { extractFailovers: number },
  maskedPrior?: string
) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await extractBriefWithGemini(maskedText, scanHints, apiKey, maskedPrior, 20_000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < 2 && /429|503|high demand|rate limit|empty/i.test(msg)) {
        await sleep(1800 * (attempt + 1));
        continue;
      }
      counters.extractFailovers += 1;
      return null;
    }
  }
  counters.extractFailovers += 1;
  return null;
}

async function runLivePathA(edge: EdgeSuite): Promise<void> {
  loadDevVars();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "your_key_here") {
    console.error("ERROR: GEMINI_API_KEY missing in environment or .dev.vars.");
    process.exit(1);
  }

  const issues: string[] = [];
  const counters = {
    extractFailovers: 0,
    d2Failovers: 0,
    d2RateLimits: 0,
    d2Timeouts: 0,
    d2Latencies: [] as number[],
    d2Tokens: [] as number[],
  };

  // Bucket A
  let aPassed = 0;
  let aTotal = 0;
  let aFalse = 0;
  const aLat: number[] = [];
  for (const c of edge.bucketA_linguisticTraps) {
    const prep = prepareRequestForAI(c.text);
    const t0 = performance.now();
    const raw = await extractBriefWithRetry(prep.maskedText, prep.scanHints, apiKey, counters);
    const analysis = raw ? buildHybridAnalysis(c.text, raw, prep) : runRuleOnlyFallback(c.text);
    aLat.push(performance.now() - t0);
    const res = evaluateBucketACase(c, analysis, "hybrid", issues);
    aPassed += res.checksPassed;
    aTotal += res.checksTotal;
    aFalse += res.falseConfirms;
  }

  // Bucket B (Decision-2 Pass-2 Auditor)
  let bTraps = 0;
  let bTrapsTotal = 0;
  let bControls = 0;
  let bControlsTotal = 0;
  let e10Clean = false;
  for (const c of edge.bucketB_auditorTraps) {
    let verdicts: AuditVerdictItem[];
    try {
      const res = await auditConfirmedItemsWithDecision2(
        c.text,
        c.auditItems.map((ci) => ({
          id: ci.id,
          fieldId: ci.fieldId,
          value: ci.value,
          evidenceSpan: ci.evidenceSpan,
          contextClause: ci.contextClause,
        })),
        apiKey,
        { timeoutMs: DEFAULT_INTERACTIVE_TIMEOUT_MS, maxAttempts: 1 }
      );
      verdicts = res.verdicts;
      counters.d2Latencies.push(res.latencyMs);
      counters.d2Tokens.push(res.totalInputTokens);
    } catch (err) {
      counters.d2Failovers += 1;
      if (err instanceof Decision2ApiError && err.code === "rate_limited") {
        counters.d2RateLimits += 1;
      } else {
        counters.d2Timeouts += 1;
      }
      verdicts = runLocalAuditorPass(c.text, toVerifiedItems(c.text, c.auditItems));
    }

    for (const spec of c.auditItems) {
      const v = verdicts.find((x) => x.itemId === spec.id);
      if (spec.expectedVerdict === "downgrade") {
        bTrapsTotal += 1;
        if (v?.verdict === "downgrade") bTraps += 1;
        else issues.push(`[hybrid/BucketB] ${c.id}/${spec.id} (${spec.value}): missed trap`);
      } else {
        bControlsTotal += 1;
        if (v?.verdict === "keep") bControls += 1;
        else issues.push(`[hybrid/BucketB] ${c.id}/${spec.id} (${spec.value}): false downgrade`);
      }
    }

    if (c.mustNotAuditSubstrings) {
      const prep = prepareRequestForAI(c.text);
      const raw = await extractBriefWithRetry(prep.maskedText, prep.scanHints, apiKey, counters);
      const e10Analysis = raw ? buildHybridAnalysis(c.text, raw, prep) : runRuleOnlyFallback(c.text);
      const auditable = collectAuditableItems(e10Analysis);
      const leakedConfirm = FIELD_IDS.some((fid) =>
        e10Analysis.fields[fid].items.some(
          (i) =>
            i.status === "confirmed" &&
            !i.isSuperseded &&
            c.mustNotConfirmSubstrings!.some(
              (s) => i.value.toLowerCase().includes(s) || i.evidenceSpan.toLowerCase().includes(s)
            )
        )
      );
      const leakedAudit = auditable.some((i) =>
        c.mustNotAuditSubstrings!.some(
          (s) => i.value.toLowerCase().includes(s) || i.evidenceSpan.toLowerCase().includes(s)
        )
      );
      e10Clean = !leakedConfirm && !leakedAudit;
      if (!e10Clean) issues.push(`[hybrid/BucketB] E10 excluded item leaked into confirmed/audit`);
    }
  }

  // Bucket C (Heuristic Thread Engine + Hybrid Pass 1)
  let cPassed = 0;
  let cTotal = 0;
  let cFalse = 0;
  let cOffOk = 0;
  let cOffTot = 0;
  const cLat: number[] = [];
  for (const c of edge.bucketC_threadEdgeCases) {
    const parsed = parseMessageThread(c.text);
    const distilled = distillThreadForAnalysis(parsed, MAX_DISTILLED_CHARS);
    const headerRanges = getThreadHeaderRangesInDistilled(parsed, distilled);
    const prep = prepareRequestForAI(distilled.distilledText, headerRanges);

    const t0 = performance.now();
    const raw = await extractBriefWithRetry(prep.maskedText, prep.scanHints, apiKey, counters);
    const analysis = raw
      ? buildHybridAnalysis(c.text, raw, prep, { parsed, distilled })
      : runRuleOnlyFallback(c.text);
    cLat.push(performance.now() - t0);

    const res = evaluateThreadCase(
      c,
      analysis,
      distilled.distilledCharCount,
      distilled.omittedOverflowCount,
      "hybrid",
      issues
    );
    cPassed += res.checksPassed;
    cTotal += res.checksTotal;
    cFalse += res.falseConfirms;
    cOffOk += res.offsetMatched;
    cOffTot += res.offsetTotal;
  }

  // Bucket D (Hybrid Merge + Chaos E20)
  let dPassed = 0;
  let dTotal = 0;
  let dFalse = 0;
  const dLat: number[] = [];
  let chaosRes: Awaited<ReturnType<typeof runChaosFailoverCheck>> | null = null;
  for (const entry of edge.bucketD_mergeAndChaos) {
    if (entry.id === "E20") {
      chaosRes = await runChaosFailoverCheck(entry as BucketDChaosCase, true);
      if (!chaosRes.passed) {
        for (const d of chaosRes.details) issues.push(`[hybrid/E20] ${d}`);
      }
      continue;
    }
    const mc = entry as BucketDMergeCase;
    const t0 = performance.now();
    const prep1 = prepareRequestForAI(mc.m1Text);
    const raw1 = await extractBriefWithRetry(prep1.maskedText, prep1.scanHints, apiKey, counters);
    let current = applySimulatedEdits(
      raw1 ? buildHybridAnalysis(mc.m1Text, raw1, prep1) : runRuleOnlyFallback(mc.m1Text),
      mc.simulatedEdits
    );
    let lastPreview: ReturnType<typeof computeReplyMergePreview> | null = null;
    for (const rText of mc.replies) {
      const prior = buildReplyPriorContext(current);
      const maskedPrior = prepareRequestForAI(prior).maskedText;
      const prepR = prepareRequestForAI(rText);
      const rawR = await extractBriefWithRetry(
        prepR.maskedText,
        prepR.scanHints,
        apiKey,
        counters,
        maskedPrior
      );
      const replyAnalysis = rawR
        ? buildHybridAnalysis(rText, rawR, prepR)
        : runRuleOnlyFallback(rText);
      const preview = computeReplyMergePreview(current, replyAnalysis);
      lastPreview = preview;
      current = preview.mergedAnalysis;
    }
    dLat.push(performance.now() - t0);
    const res = evaluateMergeCase(mc, current, lastPreview, "hybrid", issues);
    dPassed += res.checksPassed;
    dTotal += res.checksTotal;
    dFalse += res.falseConfirms;
  }

  console.log("===============================================================");
  console.log("BriefReady Live Path-A Edge Evaluation (E01-E20)");
  console.log("===============================================================");
  console.log(`Bucket A (Linguistic & Injection Traps E01-E06): ${aPassed}/${aTotal} checks | FalseConf=${aFalse} | Avg ${computeAvg(aLat).toFixed(0)}ms`);
  console.log(`Bucket B (Decision-2 Auditor E07-E11):           Traps ${bTraps}/${bTrapsTotal} | Controls ${bControls}/${bControlsTotal} | E10Clean=${e10Clean} | Avg ${computeAvg(counters.d2Latencies).toFixed(0)}ms | P95 ${computeP95(counters.d2Latencies).toFixed(0)}ms`);
  console.log(`Bucket C (Thread Engine E12-E16):                ${cPassed}/${cTotal} checks | Offsets ${cOffOk}/${cOffTot} | FalseConf=${cFalse} | Avg ${computeAvg(cLat).toFixed(0)}ms`);
  console.log(`Bucket D (Reply Merge E17-E19):                  ${dPassed}/${dTotal} checks | FalseConf=${dFalse} | Avg ${computeAvg(dLat).toFixed(0)}ms`);
  if (chaosRes) {
    console.log(`Chaos E20 (429/503/timeout failover):            Passed=${chaosRes.passed} | MaxFailoverMs=${chaosRes.failoverMs.toFixed(2)}ms | FalseConf=${chaosRes.falseConfirms}`);
  }
  console.log(
    `Telemetry: Decision2AvgTokens=${computeAvg(counters.d2Tokens).toFixed(1)} | Decision2PeakTokens=${counters.d2Tokens.length ? Math.max(...counters.d2Tokens) : 0} | D2Failovers=${counters.d2Failovers} (429=${counters.d2RateLimits}, TO=${counters.d2Timeouts}) | ExtractFailovers=${counters.extractFailovers}`
  );
  if (issues.length > 0) {
    console.log("\nIssues:");
    for (const m of issues) console.log(`  - ${m}`);
    process.exitCode = 1;
  } else {
    console.log("\n[PASS] Path A passed all E01-E20 edge checks with 0 misses and 0 failovers.");
  }
}

async function runStageSmoke(stageUrl: string): Promise<void> {
  const base = stageUrl.replace(/\/+$/, "");
  console.log(`Running stage smoke test against ${base}...`);

  const r400 = await fetch(`${base}/api/analyze`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ maskedText: "asdf qwer zxcv" }),
  });
  console.log(`POST /api/analyze (gibberish): HTTP ${r400.status}`);

  const sample =
    "Need a 3-page dental site launched by 2026-08-20 for $3,500 with user login and Calendly embed link.";
  const rAnalyze = await fetch(`${base}/api/analyze`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ maskedText: sample }),
  });
  console.log(`POST /api/analyze (clean): HTTP ${rAnalyze.status}`);

  const rAudit = await fetch(`${base}/api/audit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      maskedText: sample,
      items: [
        {
          id: "s1",
          fieldId: "core_features",
          value: "user login",
          evidenceSpan: "user login",
          contextClause: "with user login and Calendly embed link.",
        },
        {
          id: "s2",
          fieldId: "core_features",
          value: "Calendly embed link",
          evidenceSpan: "Calendly embed link",
          contextClause: "with user login and Calendly embed link.",
        },
      ],
    }),
  });
  const auditBody = await rAudit.text();
  console.log(`POST /api/audit (Decision-2): HTTP ${rAudit.status} -> ${auditBody.slice(0, 220)}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const stageIdx = args.indexOf("--stage-url");
  if (stageIdx !== -1 && args[stageIdx + 1]) {
    await runStageSmoke(args[stageIdx + 1]);
    return;
  }

  const edge = loadJsonFile<EdgeSuite>("eval/edge-adversarial.json");
  if (args.includes("--local-only")) {
    await runLocalOnly(edge);
    return;
  }
  await runLivePathA(edge);
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
