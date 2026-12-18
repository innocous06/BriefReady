import { NextResponse } from "next/server";
import { z } from "zod";
import { FieldIdSchema } from "@/lib/types/brief";
import {
  auditConfirmedItemsWithGemini,
  DEFAULT_AUDIT_TIMEOUT_MS,
} from "@/lib/ai/gemini";
import {
  auditConfirmedItemsWithDecision2,
  DEFAULT_INTERACTIVE_TIMEOUT_MS,
} from "@/lib/ai/decision2";
import { apiErrorResponse, validateApiRouteRequest } from "@/lib/ai/routeGuard";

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

type AuditorBackend = "decision2" | "flash-lite";

function resolveAuditorBackend(request: Request): AuditorBackend | "invalid" {
  const headerBackend = request.headers
    .get("x-auditor-backend")
    ?.trim()
    .toLowerCase();
  if (headerBackend) {
    return headerBackend === "decision2" || headerBackend === "flash-lite"
      ? headerBackend
      : "invalid";
  }
  const envBackend = process.env.AUDITOR_BACKEND?.trim().toLowerCase();
  return envBackend === "flash-lite" ? "flash-lite" : "decision2";
}

export async function POST(request: Request) {
  let backend: AuditorBackend = "decision2";
  const checked = await validateApiRouteRequest({
    request,
    schema: AuditRequestSchema,
    preJsonCheck: (req) => {
      const resolved = resolveAuditorBackend(req);
      if (resolved === "invalid") {
        return NextResponse.json(
          {
            error: "invalid_request",
            details:
              "Invalid x-auditor-backend header (use flash-lite or decision2)",
            fallbackRecommended: false,
          },
          { status: 400 }
        );
      }
      backend = resolved;
      return null;
    },
  });
  if (!checked.ok) {
    return checked.response;
  }

  if (checked.data.items.length === 0) {
    return NextResponse.json(
      { verdicts: [], source: backend === "decision2" ? "decision2" : "hybrid" },
      { status: 200 }
    );
  }

  try {
    if (backend === "decision2") {
      const result = await auditConfirmedItemsWithDecision2(
        checked.data.maskedText,
        checked.data.items,
        checked.customApiKey,
        { timeoutMs: DEFAULT_INTERACTIVE_TIMEOUT_MS, maxAttempts: 1 }
      );
      return NextResponse.json(
        {
          verdicts: result.verdicts.map((v) => ({
            itemId: v.itemId,
            verdict: v.verdict,
            reason: v.reason,
            ...(v.assumptionTag ? { assumptionTag: v.assumptionTag } : {}),
            ...(v.suggestedQuestion
              ? { suggestedQuestion: v.suggestedQuestion }
              : {}),
            auditorConfidence: v.auditorConfidence,
          })),
          source: result.source,
          latencyMs: Math.round(result.latencyMs),
          totalInputTokens: result.totalInputTokens,
        },
        { status: 200 }
      );
    }

    const verdicts = await auditConfirmedItemsWithGemini(
      checked.data.maskedText,
      checked.data.items,
      checked.customApiKey,
      DEFAULT_AUDIT_TIMEOUT_MS
    );
    return NextResponse.json({ verdicts, source: "hybrid" }, { status: 200 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
