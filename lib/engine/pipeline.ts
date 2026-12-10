import type {
  BriefAnalysis,
  OffsetReplacement,
  RawExtractionItem,
  ScanHint,
} from "@/lib/types/brief";
import { maskPII } from "@/lib/engine/masker";
import { scanMaskedText } from "@/lib/engine/scanner";
import { evaluateSafetyGuards } from "@/lib/engine/guards";
import {
  buildPrioritizedQuestions,
  calculateReadiness,
} from "@/lib/engine/readiness";

export interface PreparedAIRequest {
  originalText: string;
  maskedText: string;
  replacements: OffsetReplacement[];
  scanHints: ScanHint[];
}

export function prepareRequestForAI(originalText: string): PreparedAIRequest {
  const { maskedText, replacements } = maskPII(originalText);
  const scanHints = scanMaskedText(maskedText);
  return {
    originalText,
    maskedText,
    replacements,
    scanHints,
  };
}

export function buildHybridAnalysis(
  originalText: string,
  rawItems: readonly RawExtractionItem[],
  prepared?: PreparedAIRequest
): BriefAnalysis {
  const prep = prepared ?? prepareRequestForAI(originalText);
  const fields = evaluateSafetyGuards(
    originalText,
    prep.maskedText,
    prep.replacements,
    rawItems
  );
  const { readinessScore, weightedEarned, weightedTotal } =
    calculateReadiness(fields);
  const questions = buildPrioritizedQuestions(fields);

  return {
    mode: "hybrid",
    originalText,
    maskedText: prep.maskedText,
    replacements: prep.replacements,
    scanHints: prep.scanHints,
    fields,
    questions,
    readinessScore,
    weightedEarned,
    weightedTotal,
  };
}
