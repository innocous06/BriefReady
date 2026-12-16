import { NextResponse } from "next/server";
import { z } from "zod";
import { FieldIdSchema } from "@/lib/types/brief";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";
import {
  auditConfirmedItemsWithGemini,
  DEFAULT_AUDIT_TIMEOUT_MS,
  GeminiAnalysisError,
} from "@/lib/ai/gemini";
import { checkRateLimit, getClientIp } from "@/lib/ai/rateLimit";

const CUSTOM_KEY_PATTERN = /^\S{10,256}$/;

const AuditInputItemSchema = z.object({
  id: z.string().min(1).max(160),
  fieldId: FieldIdSchema,
  value: z.string().min(1).max(600),
  evidenceSpan: z.string().max(600),
  contextClause: z.string().max(1200),
});

const AuditRequestSchema = z.object({
  maskedText: z
    .string()
    .max(5500, "maskedText exceeds 5500 characters")
    .refine((s) => s.trim().length >= 1, "maskedText must not be empty"),
  items: z
    .array(AuditInputItemSchema)
    .max(30, "items exceeds 30 confirmed entries"),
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

  const parsed = AuditRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "invalid_request",
        details: parsed.error.issues[0]?.message ?? "Invalid audit payload",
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

  if (parsed.data.items.length === 0) {
    return NextResponse.json({ verdicts: [] }, { status: 200 });
  }

  try {
    const verdicts = await auditConfirmedItemsWithGemini(
      parsed.data.maskedText,
      parsed.data.items,
      rawCustomKey || undefined,
      DEFAULT_AUDIT_TIMEOUT_MS
    );
    return NextResponse.json({ verdicts }, { status: 200 });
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
