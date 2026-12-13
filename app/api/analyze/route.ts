import { NextResponse } from "next/server";
import { z } from "zod";
import { ScanHintSchema } from "@/lib/types/brief";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";
import {
  extractBriefWithGemini,
  GeminiAnalysisError,
} from "@/lib/ai/gemini";
import { checkRateLimit, getClientIp } from "@/lib/ai/rateLimit";

const CUSTOM_KEY_PATTERN = /^\S{10,256}$/;

const AnalyzeRequestSchema = z.object({
  maskedText: z
    .string()
    .max(5500, "maskedText exceeds 5500 characters")
    .refine((s) => s.trim().length >= 1, "maskedText must not be empty"),
  scanHints: z.array(ScanHintSchema).optional(),
  maskedPriorContext: z
    .string()
    .max(2200, "maskedPriorContext exceeds 2200 characters")
    .optional(),
});

export async function POST(request: Request) {
  const ip = getClientIp(request.headers);
  const rate = checkRateLimit(ip);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "rate_limited", fallbackRecommended: true },
      { status: 429 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "invalid_json", fallbackRecommended: false },
      { status: 400 }
    );
  }

  const parsed = AnalyzeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "invalid_request",
        details: parsed.error.issues[0]?.message ?? "Invalid payload",
        fallbackRecommended: false,
      },
      { status: 400 }
    );
  }

  const inputQuality = detectNonProjectInput(parsed.data.maskedText);
  if (inputQuality.rejected) {
    return NextResponse.json(
      {
        error: "invalid_request",
        details: inputQuality.reason ?? "Non-project input rejected",
        fallbackRecommended: false,
      },
      { status: 400 }
    );
  }

  const rawCustomKey = request.headers.get("x-gemini-api-key")?.trim();
  if (rawCustomKey && !CUSTOM_KEY_PATTERN.test(rawCustomKey)) {
    return NextResponse.json(
      {
        error: "invalid_request",
        details: "Invalid custom Gemini API key format",
        fallbackRecommended: false,
      },
      { status: 400 }
    );
  }

  try {
    const items = await extractBriefWithGemini(
      parsed.data.maskedText,
      parsed.data.scanHints,
      rawCustomKey || undefined,
      parsed.data.maskedPriorContext
    );
    const concreteHintCount = (parsed.data.scanHints ?? []).filter(
      (h) => h.type !== "vague_term"
    ).length;
    if (items.length === 0 && concreteHintCount >= 2) {
      return NextResponse.json(
        { error: "empty_ai_output", fallbackRecommended: true },
        { status: 502 }
      );
    }
    return NextResponse.json({ items }, { status: 200 });
  } catch (err) {
    if (err instanceof GeminiAnalysisError) {
      return NextResponse.json(
        { error: err.code, fallbackRecommended: true },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      { error: "ai_unavailable", fallbackRecommended: true },
      { status: 503 }
    );
  }
}
