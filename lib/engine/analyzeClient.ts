import {
  AuditVerdictItemSchema,
  RawExtractionPayloadSchema,
  type AuditorBackend,
  type AuditorSource,
  type AuditVerdictItem,
  type AuditorSummary,
  type BriefAnalysis,
  type FieldId,
  type SourceRole,
} from "@/lib/types/brief";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";
import { runRuleOnlyFallback } from "@/lib/engine/fallback";
import { maskPII } from "@/lib/engine/masker";
import {
  collectAuditableItems,
  runLocalAuditorPass,
} from "@/lib/engine/auditor";
import {
  buildHybridAnalysis,
  prepareRequestForAI,
} from "@/lib/engine/pipeline";
import {
  buildReplyPriorContext,
  computeReplyMergePreview,
  type ReplyMergePreview,
} from "@/lib/engine/replyMerge";
import {
  distillThreadForAnalysis,
  getThreadHeaderRangesInDistilled,
  MAX_DISTILLED_CHARS,
  MAX_THREAD_CHARS,
} from "@/lib/engine/threadDistiller";
import { parseMessageThread } from "@/lib/engine/threadParser";
import { z } from "zod";

const DEFAULT_AUDIT_CLIENT_TIMEOUT_MS = 15_000;
const AuditResponseSchema = z.object({
  verdicts: z.array(AuditVerdictItemSchema),
});

export const MAX_REQUEST_CHARS = 5000;
export { MAX_THREAD_CHARS };
export const MAX_PRIOR_CONTEXT_CHARS = 2000;
const DEFAULT_TIMEOUT_MS = 20_000;

export interface AnalyzeClientOptions {
  forceFallback?: boolean;
  priorContext?: string;
  customApiKey?: string;
  speakerRoleOverrides?: Readonly<Record<string, SourceRole>>;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export interface AnalyzeClientResult {
  analysis: BriefAnalysis;
  fallbackReason?: string;
}

export async function analyzeRequest(
  originalText: string,
  options: AnalyzeClientOptions = {}
): Promise<AnalyzeClientResult> {
  if (!originalText.trim()) {
    throw new Error("Please paste a client request before analyzing.");
  }

  const parsedThread = parseMessageThread(
    originalText,
    options.speakerRoleOverrides
  );
  const effectiveMaxChars = parsedThread.isThread
    ? MAX_THREAD_CHARS
    : MAX_REQUEST_CHARS;
  if (originalText.length > effectiveMaxChars) {
    throw new Error(
      parsedThread.isThread
        ? `Message thread exceeds the ${MAX_THREAD_CHARS}-character limit.`
        : `Client request exceeds the ${MAX_REQUEST_CHARS}-character limit.`
    );
  }

  const inputQuality = detectNonProjectInput(originalText);
  if (inputQuality.rejected) {
    throw new Error(
      inputQuality.reason ?? "Input does not look like a client project request."
    );
  }
  if (
    options.priorContext &&
    options.priorContext.length > MAX_PRIOR_CONTEXT_CHARS
  ) {
    throw new Error(
      `Prior context exceeds the ${MAX_PRIOR_CONTEXT_CHARS}-character limit.`
    );
  }

  if (options.forceFallback) {
    return {
      analysis: runRuleOnlyFallback(
        originalText,
        options.speakerRoleOverrides
      ),
      fallbackReason: "Manual fallback mode enabled",
    };
  }

  const distilled = parsedThread.isThread
    ? distillThreadForAnalysis(parsedThread, MAX_DISTILLED_CHARS)
    : null;
  const textForAI =
    distilled && distilled.distilledText.trim().length > 0
      ? distilled.distilledText
      : parsedThread.isThread
        ? originalText.slice(0, MAX_DISTILLED_CHARS)
        : originalText;

  const headerRanges = parsedThread.isThread
    ? getThreadHeaderRangesInDistilled(parsedThread, distilled)
    : undefined;
  const prepared = prepareRequestForAI(textForAI, headerRanges);
  const trimmedPrior = options.priorContext?.trim() ?? "";
  const maskedPriorContext = trimmedPrior
    ? maskPII(trimmedPrior).maskedText
    : undefined;
  const fetchImpl = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  );

  const trimmedCustomKey = options.customApiKey?.trim();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (trimmedCustomKey) {
    headers["x-gemini-api-key"] = trimmedCustomKey;
  }

  try {
    const response = await fetchImpl("/api/analyze", {
      method: "POST",
      headers,
      body: JSON.stringify({
        maskedText: prepared.maskedText,
        scanHints: prepared.scanHints,
        ...(maskedPriorContext ? { maskedPriorContext } : {}),
      }),
      signal: controller.signal,
    });

    let data: {
      items?: unknown;
      error?: string;
      fallbackRecommended?: boolean;
    } | null = null;
    let jsonParseFailed = false;
    try {
      data = (await response.json()) as {
        items?: unknown;
        error?: string;
        fallbackRecommended?: boolean;
      } | null;
    } catch {
      // Non-JSON error pages (e.g. proxy 502 HTML) or truncated JSON fall through to fallback
      jsonParseFailed = true;
    }

    if (!response.ok || !data || data.fallbackRecommended) {
      return {
        analysis: runRuleOnlyFallback(
          originalText,
          options.speakerRoleOverrides
        ),
        fallbackReason:
          data?.error ??
          (response.ok && jsonParseFailed
            ? "Malformed JSON response from /api/analyze"
            : `API returned HTTP ${response.status}`),
      };
    }

    const parsed = RawExtractionPayloadSchema.safeParse({ items: data.items });
    if (!parsed.success) {
      return {
        analysis: runRuleOnlyFallback(
          originalText,
          options.speakerRoleOverrides
        ),
        fallbackReason: "Invalid response schema from /api/analyze",
      };
    }

    return {
      analysis: buildHybridAnalysis(
        originalText,
        parsed.data.items,
        prepared,
        parsedThread.isThread ? { parsed: parsedThread, distilled } : undefined
      ),
    };
  } catch (err) {
    const reason =
      err instanceof Error && err.name === "AbortError"
        ? "AI request timed out"
        : "AI service unreachable";
    return {
      analysis: runRuleOnlyFallback(
        originalText,
        options.speakerRoleOverrides
      ),
      fallbackReason: reason,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface RunAuditorClientOptions {
  forceFallback?: boolean;
  customApiKey?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  targetItemIds?: readonly string[];
  maskedTextOverride?: string;
  sourceTextOverride?: string;
}

export interface RunAuditorClientResult {
  verdicts: AuditVerdictItem[];
  source: AuditorSource;
  backend?: AuditorBackend;
  status: AuditorSummary["status"];
  durationMs: number;
  notice?: string;
}

/**
 * Runs non-blocking Pass-2 auditor pass after Pass-1 settles.
 * Falls back locally on offline mode or any HTTP/timeout/network failure.
 */
export async function runAuditorPassClient(
  analysis: BriefAnalysis,
  options: RunAuditorClientOptions = {}
): Promise<RunAuditorClientResult> {
  const startedAt = Date.now();
  const allAuditable = collectAuditableItems(analysis);
  const auditable = options.targetItemIds
    ? allAuditable.filter((item) => options.targetItemIds!.includes(item.id))
    : allAuditable;
  const maskedForAudit = options.maskedTextOverride ?? analysis.maskedText;
  const rawForAudit = options.sourceTextOverride ?? analysis.originalText;

    if (auditable.length === 0) {
    return {
      verdicts: [],
      source: options.forceFallback ? "local" : "hybrid",
      backend: options.forceFallback ? "local" : undefined,
      status: "skipped",
      durationMs: Date.now() - startedAt,
    };
  }

  if (options.forceFallback) {
    const verdicts = runLocalAuditorPass(rawForAudit, auditable);
    return {
      verdicts,
      source: "local",
      backend: "local",
      status: "done",
      durationMs: Date.now() - startedAt,
    };
  }

  const fetchImpl = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  const timeoutId = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_AUDIT_CLIENT_TIMEOUT_MS
  );

  const trimmedCustomKey = options.customApiKey?.trim();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (trimmedCustomKey) {
    headers["x-gemini-api-key"] = trimmedCustomKey;
  }

  try {
    const response = await fetchImpl("/api/audit", {
      method: "POST",
      headers,
      body: JSON.stringify({
        maskedText: maskedForAudit,
        items: auditable.slice(0, 30).map((item) => ({
          id: item.id,
          fieldId: item.fieldId,
          value: item.value,
          evidenceSpan: item.evidenceSpan,
          contextClause: item.contextClause,
        })),
      }),
      signal: controller.signal,
    });

    if (options.signal?.aborted) {
      const abortErr = new Error("Aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }

    let data: {
      verdicts?: unknown;
      source?: unknown;
      error?: string;
      fallbackRecommended?: boolean;
    } | null = null;
    try {
      data = (await response.json()) as {
        verdicts?: unknown;
        source?: unknown;
        error?: string;
        fallbackRecommended?: boolean;
      } | null;
    } catch {
      data = null;
    }

    if (!response.ok || !data || data.fallbackRecommended) {
      const localVerdicts = runLocalAuditorPass(rawForAudit, auditable);
      return {
        verdicts: localVerdicts,
        source: "local",
        backend: "local",
        status: "local_fallback",
        durationMs: Date.now() - startedAt,
        notice: data?.error ?? `Audit API returned HTTP ${response.status}`,
      };
    }

    const parsed = AuditResponseSchema.safeParse({ verdicts: data.verdicts });
    if (!parsed.success) {
      const localVerdicts = runLocalAuditorPass(rawForAudit, auditable);
      return {
        verdicts: localVerdicts,
        source: "local",
        backend: "local",
        status: "local_fallback",
        durationMs: Date.now() - startedAt,
        notice: "Invalid response schema from /api/audit",
      };
    }

    const responseBackend: AuditorBackend =
      data.source === "decision2" ? "decision2" : "flash-lite";

    return {
      verdicts: parsed.data.verdicts,
      source: "hybrid",
      backend: responseBackend,
      status: "done",
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    if (options.signal?.aborted) {
      throw err;
    }
    const localVerdicts = runLocalAuditorPass(rawForAudit, auditable);
    return {
      verdicts: localVerdicts,
      source: "local",
      backend: "local",
      status: "local_fallback",
      durationMs: Date.now() - startedAt,
      notice:
        err instanceof Error && err.name === "AbortError"
          ? "Audit request timed out"
          : "Audit service unreachable",
    };
  } finally {
    clearTimeout(timeoutId);
    if (options.signal) {
      options.signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export interface AnalyzeReplyOptions {
  forceFallback?: boolean;
  customApiKey?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  unlockFields?: readonly FieldId[];
}

export interface AnalyzeReplyResult {
  replyAnalysis: BriefAnalysis;
  preview: ReplyMergePreview;
  fallbackReason?: string;
}

/**
 * Analyzes an incremental client follow-up reply using PII-masked prior state
 * and computes a non-destructive ReplyMergePreview with human edit locks.
 */
export async function analyzeClientReply(
  replyText: string,
  currentAnalysis: BriefAnalysis,
  options: AnalyzeReplyOptions = {}
): Promise<AnalyzeReplyResult> {
  const priorContext = buildReplyPriorContext(currentAnalysis);
  const res = await analyzeRequest(replyText, {
    forceFallback: options.forceFallback,
    priorContext,
    customApiKey: options.customApiKey,
    fetchFn: options.fetchFn,
    timeoutMs: options.timeoutMs,
  });

  const preview = computeReplyMergePreview(currentAnalysis, res.analysis, {
    unlockFields: options.unlockFields,
  });

  return {
    replyAnalysis: res.analysis,
    preview,
    fallbackReason: res.fallbackReason,
  };
}
