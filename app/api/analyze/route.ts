import { NextResponse } from "next/server";
import { z } from "zod";
import { ScanHintSchema } from "@/lib/types/brief";
import { extractBriefWithGemini } from "@/lib/ai/gemini";
import { apiErrorResponse, validateApiRouteRequest } from "@/lib/ai/routeGuard";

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
  const checked = await validateApiRouteRequest({
    request,
    schema: AnalyzeRequestSchema,
  });
  if (!checked.ok) {
    return checked.response;
  }

  try {
    const items = await extractBriefWithGemini(
      checked.data.maskedText,
      checked.data.scanHints,
      checked.customApiKey,
      checked.data.maskedPriorContext
    );
    const concreteHintCount = (checked.data.scanHints ?? []).filter(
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
    return apiErrorResponse(err);
  }
}
