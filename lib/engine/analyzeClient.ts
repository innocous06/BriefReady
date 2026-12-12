import {
  RawExtractionPayloadSchema,
  type BriefAnalysis,
} from "@/lib/types/brief";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";
import { runRuleOnlyFallback } from "@/lib/engine/fallback";
import { maskPII } from "@/lib/engine/masker";
import {
  buildHybridAnalysis,
  prepareRequestForAI,
} from "@/lib/engine/pipeline";

export const MAX_REQUEST_CHARS = 5000;
export const MAX_PRIOR_CONTEXT_CHARS = 2000;
const DEFAULT_TIMEOUT_MS = 20_000;

export interface AnalyzeClientOptions {
  forceFallback?: boolean;
  priorContext?: string;
  customApiKey?: string;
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
  if (originalText.length > MAX_REQUEST_CHARS) {
    throw new Error(
      `Client request exceeds the ${MAX_REQUEST_CHARS}-character limit.`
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
      analysis: runRuleOnlyFallback(originalText),
      fallbackReason: "Manual fallback mode enabled",
    };
  }

  const prepared = prepareRequestForAI(originalText);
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
        analysis: runRuleOnlyFallback(originalText),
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
        analysis: runRuleOnlyFallback(originalText),
        fallbackReason: "Invalid response schema from /api/analyze",
      };
    }

    return {
      analysis: buildHybridAnalysis(originalText, parsed.data.items, prepared),
    };
  } catch (err) {
    const reason =
      err instanceof Error && err.name === "AbortError"
        ? "AI request timed out"
        : "AI service unreachable";
    return {
      analysis: runRuleOnlyFallback(originalText),
      fallbackReason: reason,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
