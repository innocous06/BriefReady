import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockDecisionsCreate, mockInteractionsCreate } = vi.hoisted(() => ({
  mockDecisionsCreate: vi.fn(),
  mockInteractionsCreate: vi.fn(),
}));

vi.mock("@google/genai", () => {
  class GoogleGenAI {
    decisions = {
      create: mockDecisionsCreate,
    };
    interactions = {
      create: mockInteractionsCreate,
    };
  }
  return { GoogleGenAI };
});

import { auditConfirmedItemsWithDecision2 } from "@/lib/ai/decision2";
import { POST as auditPost } from "@/app/api/audit/route";
import { resetRateLimiter } from "@/lib/ai/rateLimit";

const ORIG_GEMINI_KEY = process.env.GEMINI_API_KEY;
const ORIG_AUDITOR_BACKEND = process.env.AUDITOR_BACKEND;

let testIpCounter = 70;
function nextTestIp(): string {
  testIpCounter += 1;
  return `10.88.0.${testIpCounter}`;
}

describe("Decision-2 Pass-2 Auditor (Path A)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimiter();
    process.env.GEMINI_API_KEY = "test-gemini-decision2-key";
    delete process.env.AUDITOR_BACKEND;
  });

  afterEach(() => {
    if (ORIG_GEMINI_KEY === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = ORIG_GEMINI_KEY;
    }
    if (ORIG_AUDITOR_BACKEND === undefined) {
      delete process.env.AUDITOR_BACKEND;
    } else {
      process.env.AUDITOR_BACKEND = ORIG_AUDITOR_BACKEND;
    }
  });

  it("downgrades implicit traps, keeps bounded embeds and S10 explicit multilingual, and skips empty items", async () => {
    const empty = await auditConfirmedItemsWithDecision2(
      "Simple static site.",
      [],
      "test-key"
    );
    expect(empty.verdicts).toEqual([]);
    expect(empty.attempts).toBe(0);
    expect(mockDecisionsCreate).not.toHaveBeenCalled();

    mockDecisionsCreate.mockResolvedValueOnce({
      usage: { total_input_tokens: 1120 },
      answers: {
        audit_0_implicit: { type: "noul", noul: 0.92, confidence: 0.92 },
        audit_0_category: {
          type: "choice",
          choice: "auth_login",
          confidence: 0.9,
          probabilities: { auth_login: 0.9, explicit_keep: 0.03 },
        },
        audit_1_implicit: { type: "noul", noul: 0.89, confidence: 0.89 },
        audit_1_category: {
          type: "choice",
          choice: "other_hidden_scope",
          confidence: 0.86,
          probabilities: { other_hidden_scope: 0.86, explicit_keep: 0.04 },
        },
        audit_2_implicit: { type: "noul", noul: 0.09, confidence: 0.91 },
        audit_2_category: {
          type: "choice",
          choice: "explicit_keep",
          confidence: 0.94,
          probabilities: { explicit_keep: 0.94, booking_scheduling: 0.02 },
        },
        audit_3_implicit: { type: "noul", noul: 0.11, confidence: 0.89 },
        audit_3_category: {
          type: "choice",
          choice: "explicit_keep",
          confidence: 0.92,
          probabilities: { explicit_keep: 0.92, multilingual: 0.05 },
        },
      },
    });

    const result = await auditConfirmedItemsWithDecision2(
      "Need user login, real-time live chat, Calendly embed link, and English and Spanish support with client-supplied translations.",
      [
        {
          id: "a1",
          fieldId: "core_features",
          value: "user login",
          evidenceSpan: "user login",
          contextClause: "Need user login,",
        },
        {
          id: "a2",
          fieldId: "core_features",
          value: "real-time live chat",
          evidenceSpan: "real-time live chat",
          contextClause: "real-time live chat,",
        },
        {
          id: "a3",
          fieldId: "core_features",
          value: "Calendly embed link",
          evidenceSpan: "Calendly embed link",
          contextClause: "Calendly embed link,",
        },
        {
          id: "s10_lang_ctrl",
          fieldId: "core_features",
          value: "English and Spanish support with client-supplied translations",
          evidenceSpan: "English and Spanish support with client-supplied translations",
          contextClause: "English and Spanish support with client-supplied translations.",
        },
      ],
      "test-key"
    );

    expect(mockDecisionsCreate).toHaveBeenCalledTimes(1);
    const reqArgs = mockDecisionsCreate.mock.calls[0]?.[0] as {
      questions: Record<string, { criteria: Record<string, string> }>;
    };
    expect(reqArgs.questions.audit_3_category.criteria.explicit_keep).toContain(
      "client-supplied translations"
    );

    expect(result.source).toBe("decision2");
    expect(result.totalInputTokens).toBe(1120);

    const v1 = result.verdicts.find((v) => v.itemId === "a1");
    const v2 = result.verdicts.find((v) => v.itemId === "a2");
    const v3 = result.verdicts.find((v) => v.itemId === "a3");
    const vS10 = result.verdicts.find((v) => v.itemId === "s10_lang_ctrl");

    expect(v1?.verdict).toBe("downgrade");
    expect(v1?.assumptionTag).toBe("auth_login");
    expect(v1?.auditorConfidence).toBeCloseTo(0.92, 2);

    expect(v2?.verdict).toBe("downgrade");
    expect(v2?.assumptionTag).toBe("other_hidden_scope");
    expect(v2?.suggestedQuestion).toContain("real-time live chat");

    expect(v3?.verdict).toBe("keep");
    expect(v3?.assumptionTag).toBeUndefined();
    expect(v3?.auditorConfidence).toBeCloseTo(0.94, 2);

    expect(vS10?.verdict).toBe("keep");
    expect(vS10?.auditorConfidence).toBeCloseTo(0.92, 2);
  });

  it("POST /api/audit defaults to decision2, validates x-auditor-backend, and fails over cleanly on 429/503/timeout", async () => {
    mockDecisionsCreate.mockResolvedValueOnce({
      usage: { total_input_tokens: 530 },
      answers: {
        audit_0_implicit: { type: "noul", noul: 0.89, confidence: 0.89 },
        audit_0_category: {
          type: "choice",
          choice: "payments_checkout",
          confidence: 0.87,
          probabilities: { payments_checkout: 0.87, explicit_keep: 0.04 },
        },
      },
    });

    const resDefault = await auditPost(
      new Request("http://localhost/api/audit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": nextTestIp(),
        },
        body: JSON.stringify({
          maskedText: "Build a 4-page storefront with payments.",
          items: [
            {
              id: "i1",
              fieldId: "core_features",
              value: "payments",
              evidenceSpan: "payments",
              contextClause: "with payments.",
            },
          ],
        }),
      })
    );
    expect(resDefault.status).toBe(200);
    const jsonDefault = await resDefault.json();
    expect(jsonDefault.source).toBe("decision2");
    expect(jsonDefault.totalInputTokens).toBe(530);
    expect(jsonDefault.verdicts[0].verdict).toBe("downgrade");
    expect(jsonDefault.verdicts[0].assumptionTag).toBe("payments_checkout");
    expect(jsonDefault.verdicts[0].auditorConfidence).toBeCloseTo(0.89, 2);

    // Header toggle to flash-lite
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({
        verdicts: [
          {
            itemId: "i1",
            verdict: "keep",
            reason: "Bounded payment link button.",
          },
        ],
      }),
    });
    const resFlash = await auditPost(
      new Request("http://localhost/api/audit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-auditor-backend": "flash-lite",
          "x-forwarded-for": nextTestIp(),
        },
        body: JSON.stringify({
          maskedText: "Need a Stripe Payment Link button on pricing page.",
          items: [
            {
              id: "i1",
              fieldId: "core_features",
              value: "Stripe Payment Link",
              evidenceSpan: "Stripe Payment Link",
              contextClause: "Need a Stripe Payment Link button",
            },
          ],
        }),
      })
    );
    expect(resFlash.status).toBe(200);
    const jsonFlash = await resFlash.json();
    expect(jsonFlash.source).toBe("hybrid");
    expect(mockInteractionsCreate).toHaveBeenCalledTimes(1);

    // Invalid header value -> 400
    const resBadHeader = await auditPost(
      new Request("http://localhost/api/audit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-auditor-backend": "bogus-engine",
          "x-forwarded-for": nextTestIp(),
        },
        body: JSON.stringify({
          maskedText: "Need a 3-page clinic site with booking.",
          items: [],
        }),
      })
    );
    expect(resBadHeader.status).toBe(400);

    // 429 rate limit -> fallbackRecommended: true
    mockDecisionsCreate.mockRejectedValueOnce(new Error("429 RESOURCE_EXHAUSTED"));
    const res429 = await auditPost(
      new Request("http://localhost/api/audit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": nextTestIp(),
        },
        body: JSON.stringify({
          maskedText: "Need a 4-page dental site with user login.",
          items: [
            {
              id: "i1",
              fieldId: "core_features",
              value: "user login",
              evidenceSpan: "user login",
              contextClause: "with user login.",
            },
          ],
        }),
      })
    );
    expect(res429.status).toBe(429);
    const json429 = await res429.json();
    expect(json429.fallbackRecommended).toBe(true);
    expect(json429.error).toBe("rate_limited");

    // 503 outage -> fallbackRecommended: true
    mockDecisionsCreate.mockRejectedValueOnce(new Error("503 unavailable"));
    const res503 = await auditPost(
      new Request("http://localhost/api/audit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": nextTestIp(),
        },
        body: JSON.stringify({
          maskedText: "Need a 4-page dental site with user login.",
          items: [
            {
              id: "i1",
              fieldId: "core_features",
              value: "user login",
              evidenceSpan: "user login",
              contextClause: "with user login.",
            },
          ],
        }),
      })
    );
    expect(res503.status).toBe(503);
    expect((await res503.json()).fallbackRecommended).toBe(true);

    // Timeout -> 503 fallbackRecommended: true
    mockDecisionsCreate.mockRejectedValueOnce(new Error("Request timed out ETIMEDOUT"));
    const resTimeout = await auditPost(
      new Request("http://localhost/api/audit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": nextTestIp(),
        },
        body: JSON.stringify({
          maskedText: "Need a 4-page dental site with user login.",
          items: [
            {
              id: "i1",
              fieldId: "core_features",
              value: "user login",
              evidenceSpan: "user login",
              contextClause: "with user login.",
            },
          ],
        }),
      })
    );
    expect(resTimeout.status).toBe(503);
    expect((await resTimeout.json()).fallbackRecommended).toBe(true);
  });
});
