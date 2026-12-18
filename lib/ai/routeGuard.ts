import { NextResponse } from "next/server";
import type { z } from "zod";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";
import { Decision2ApiError } from "@/lib/ai/decision2";
import { GeminiAnalysisError } from "@/lib/ai/gemini";
import { checkRateLimit, getClientIp } from "@/lib/ai/rateLimit";

const CUSTOM_KEY_PATTERN = /^\S{10,256}$/;

export type RouteValidationResult<T> =
  | { ok: true; data: T; customApiKey?: string }
  | { ok: false; response: NextResponse };

export async function validateApiRouteRequest<T extends { maskedText: string }>({
  request,
  schema,
  preJsonCheck,
}: {
  request: Request;
  schema: z.ZodType<T>;
  preJsonCheck?: (request: Request) => NextResponse | null;
}): Promise<RouteValidationResult<T>> {
  const ip = getClientIp(request.headers);
  const rate = checkRateLimit(ip);
  if (!rate.allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "rate_limited", fallbackRecommended: true },
        { status: 429 }
      ),
    };
  }

  const preError = preJsonCheck?.(request);
  if (preError) {
    return { ok: false, response: preError };
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "invalid_json", fallbackRecommended: false },
        { status: 400 }
      ),
    };
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "invalid_request",
          details: parsed.error.issues[0]?.message ?? "Invalid payload",
          fallbackRecommended: false,
        },
        { status: 400 }
      ),
    };
  }

  const inputQuality = detectNonProjectInput(parsed.data.maskedText);
  if (inputQuality.rejected) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "invalid_request",
          details: inputQuality.reason ?? "Non-project input rejected",
          fallbackRecommended: false,
        },
        { status: 400 }
      ),
    };
  }

  const rawCustomKey = request.headers.get("x-gemini-api-key")?.trim();
  if (rawCustomKey && !CUSTOM_KEY_PATTERN.test(rawCustomKey)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "invalid_request",
          details: "Invalid custom Gemini API key format",
          fallbackRecommended: false,
        },
        { status: 400 }
      ),
    };
  }

  return {
    ok: true,
    data: parsed.data,
    customApiKey: rawCustomKey || undefined,
  };
}

export function apiErrorResponse(err: unknown): NextResponse {
  if (err instanceof Decision2ApiError || err instanceof GeminiAnalysisError) {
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
