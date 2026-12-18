import { beforeEach, describe, expect, it, vi } from "vitest";
import { runLocalAuditorPass } from "@/lib/engine/auditor";
import { runAuditorPassClient } from "@/lib/engine/analyzeClient";
import { runRuleOnlyFallback } from "@/lib/engine/fallback";
import { buildHybridAnalysis, prepareRequestForAI } from "@/lib/engine/pipeline";
import { resetRateLimiter } from "@/lib/ai/rateLimit";
import type { VerifiedItem } from "@/lib/types/brief";

const mockAuditCreate = vi.fn();

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    interactions = {
      create: mockAuditCreate,
    };
  },
}));

import { POST as AUDIT_POST } from "@/app/api/audit/route";

function makeAuditRequest(
  body: unknown,
  headers: Record<string, string> = {}
): Request {
  return new Request("http://localhost/api/audit", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": "127.0.0.99",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function makeItem(
  overrides: Partial<VerifiedItem> & Pick<VerifiedItem, "id" | "fieldId" | "value">
): VerifiedItem {
  return {
    polarity: "include",
    status: "confirmed",
    evidenceSpan: overrides.value,
    maskedStart: 0,
    maskedEnd: overrides.value.length,
    origStart: 0,
    origEnd: overrides.value.length,
    contextClause: overrides.value,
    flags: [],
    ...overrides,
  };
}

describe("Local & Hybrid Auditor Pass", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimiter();
    process.env.GEMINI_API_KEY = "test-key-auditor";
    process.env.AUDITOR_BACKEND = "flash-lite";
  });

  it("runLocalAuditorPass downgrades bare implicit-scope capabilities and keeps concrete controls untouched", () => {
    const originalText = [
      "Pages: Home page, Services page.",
      "Core features: Contact form, user login, appointment booking system, CMS and admin dashboard, online checkout and payments, multilingual site, CRM integration, advanced search & filters.",
      "Budget: $3,500. Launch on 2026-12-28. 2 rounds of revisions and 30 days of post-launch bug support.",
    ].join("\n");

    const items: VerifiedItem[] = [
      makeItem({ id: "p1", fieldId: "pages_sections", value: "Home page" }),
      makeItem({ id: "p2", fieldId: "pages_sections", value: "Services page" }),
      makeItem({ id: "cf_form", fieldId: "core_features", value: "Contact form" }),
      makeItem({ id: "cf_login", fieldId: "core_features", value: "user login" }),
      makeItem({
        id: "cf_booking",
        fieldId: "core_features",
        value: "appointment booking system",
      }),
      makeItem({
        id: "cf_cms",
        fieldId: "core_features",
        value: "CMS and admin dashboard",
      }),
      makeItem({
        id: "cf_pay",
        fieldId: "core_features",
        value: "online checkout and payments",
      }),
      makeItem({
        id: "cf_i18n",
        fieldId: "core_features",
        value: "multilingual site",
      }),
      makeItem({
        id: "tc_crm",
        fieldId: "technical_constraints",
        value: "CRM integration",
      }),
      makeItem({
        id: "cf_search",
        fieldId: "core_features",
        value: "advanced search & filters",
      }),
      makeItem({ id: "b1", fieldId: "budget", value: "$3,500" }),
      makeItem({ id: "d1", fieldId: "deadline", value: "2026-12-28" }),
      makeItem({ id: "r1", fieldId: "revisions", value: "2 rounds of revisions" }),
      makeItem({
        id: "s1",
        fieldId: "post_launch_support",
        value: "30 days of post-launch bug support",
      }),
    ];

    const verdicts = runLocalAuditorPass(originalText, items);
    const byId = new Map(verdicts.map((v) => [v.itemId, v]));

    expect(byId.get("p1")?.verdict).toBe("keep");
    expect(byId.get("p2")?.verdict).toBe("keep");
    expect(byId.get("cf_form")?.verdict).toBe("keep");
    expect(byId.get("b1")?.verdict).toBe("keep");
    expect(byId.get("d1")?.verdict).toBe("keep");
    expect(byId.get("r1")?.verdict).toBe("keep");
    expect(byId.get("s1")?.verdict).toBe("keep");

    expect(byId.get("cf_login")?.verdict).toBe("downgrade");
    expect(byId.get("cf_booking")?.verdict).toBe("downgrade");
    expect(byId.get("cf_cms")?.verdict).toBe("downgrade");
    expect(byId.get("cf_pay")?.verdict).toBe("downgrade");
    expect(byId.get("cf_i18n")?.verdict).toBe("downgrade");
    expect(byId.get("tc_crm")?.verdict).toBe("downgrade");
    expect(byId.get("cf_search")?.verdict).toBe("downgrade");
  });

  it("runLocalAuditorPass keeps explicitly specified capabilities cleanly", () => {
    const originalText = [
      "Need Email/password login via Supabase Auth with password reset and 2 roles.",
      "Use Stripe Checkout for 3 fixed products, no subscriptions.",
      "Calendly booking with Google Calendar timezone rules and 24h cancellation.",
      "Build with Sanity CMS for editable fields and roles.",
      "English and Spanish with copy supplied by client.",
      "HubSpot integration syncing leads on form submission.",
      "Search products filtered by category and price.",
    ].join("\n");

    const items: VerifiedItem[] = [
      makeItem({
        id: "k_auth",
        fieldId: "core_features",
        value: "Email/password login via Supabase Auth with password reset and 2 roles",
        contextClause:
          "Need Email/password login via Supabase Auth with password reset and 2 roles.",
      }),
      makeItem({
        id: "k_stripe",
        fieldId: "core_features",
        value: "Stripe Checkout for 3 fixed products, no subscriptions",
        contextClause:
          "Use Stripe Checkout for 3 fixed products, no subscriptions.",
      }),
      makeItem({
        id: "k_cal",
        fieldId: "core_features",
        value: "Calendly booking",
        contextClause:
          "Calendly booking with Google Calendar timezone rules and 24h cancellation.",
      }),
      makeItem({
        id: "k_cms",
        fieldId: "technical_constraints",
        value: "Sanity CMS",
        contextClause: "Build with Sanity CMS for editable fields and roles.",
      }),
      makeItem({
        id: "k_i18n",
        fieldId: "core_features",
        value: "English and Spanish translations",
        contextClause: "English and Spanish with copy supplied by client.",
      }),
      makeItem({
        id: "k_crm",
        fieldId: "technical_constraints",
        value: "CRM integration with HubSpot",
        contextClause: "HubSpot integration syncing leads on form submission.",
      }),
      makeItem({
        id: "k_search",
        fieldId: "core_features",
        value: "Product search",
        contextClause: "Search products filtered by category and price.",
      }),
    ];

    const verdicts = runLocalAuditorPass(originalText, items);
    expect(verdicts.every((v) => v.verdict === "keep")).toBe(true);
  });

  it("POST /api/audit handles valid verdicts, forwards custom key, rejects gibberish, and signals fallback on error", async () => {
    mockAuditCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({
        verdicts: [
          {
            itemId: "item_login",
            verdict: "downgrade",
            reason: "Auth flow and roles are unspecified.",
            assumptionTag: "auth_login",
            suggestedQuestion: "Which login providers and roles are required?",
          },
        ],
      }),
    });

    const okRes = await AUDIT_POST(
      makeAuditRequest(
        {
          maskedText: "Build a portal with Home page and user login.",
          items: [
            {
              id: "item_login",
              fieldId: "core_features",
              value: "user login",
              evidenceSpan: "user login",
              contextClause: "Build a portal with Home page and user login.",
            },
          ],
        },
        { "x-gemini-api-key": "custom-audit-key-12345" }
      )
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      verdicts: Array<{ itemId: string; verdict: string }>;
    };
    expect(okJson.verdicts[0]?.verdict).toBe("downgrade");

    const badRes = await AUDIT_POST(
      makeAuditRequest({ maskedText: "asdf qwer zxcv", items: [] })
    );
    expect(badRes.status).toBe(400);

    mockAuditCreate.mockRejectedValueOnce(new Error("429 resource exhausted"));
    const rateRes = await AUDIT_POST(
      makeAuditRequest({
        maskedText: "Build a site with user login and Contact form.",
        items: [
          {
            id: "item_login",
            fieldId: "core_features",
            value: "user login",
            evidenceSpan: "user login",
            contextClause: "Build a site with user login and Contact form.",
          },
        ],
      })
    );
    expect(rateRes.status).toBe(429);
    const rateJson = (await rateRes.json()) as { fallbackRecommended: boolean };
    expect(rateJson.fallbackRecommended).toBe(true);
  });

  it("runAuditorPassClient skips fetch in forceFallback and falls back locally on /api/audit failure", async () => {
    const prepared = prepareRequestForAI(
      "Need a SaaS site with user login and budget of $3,500."
    );
    const analysis = buildHybridAnalysis(
      "Need a SaaS site with user login and budget of $3,500.",
      [
        {
          fieldId: "core_features",
          value: "user login",
          polarity: "include",
          proposedStatus: "confirmed",
          evidenceSpan: "user login",
        },
      ],
      prepared
    );

    const fakeFetch = vi.fn(async () => new Response("Service Down", { status: 503 }));

    const localResult = await runAuditorPassClient(analysis, {
      forceFallback: true,
      fetchFn: fakeFetch as typeof fetch,
    });
    expect(fakeFetch).not.toHaveBeenCalled();
    expect(localResult.source).toBe("local");
    expect(
      localResult.verdicts.some((v) => v.verdict === "downgrade")
    ).toBe(true);

    const failoverResult = await runAuditorPassClient(analysis, {
      forceFallback: false,
      fetchFn: fakeFetch as typeof fetch,
    });
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    expect(failoverResult.source).toBe("local");
    expect(failoverResult.status).toBe("local_fallback");
    expect(
      failoverResult.verdicts.some((v) => v.verdict === "downgrade")
    ).toBe(true);

    const emptyFallback = runRuleOnlyFallback("Hi there team please call me.");
    const skipped = await runAuditorPassClient(emptyFallback, {
      forceFallback: true,
    });
    expect(skipped.status).toBe("skipped");
  });

  it("runLocalAuditorPass catches E07 hidden-scope traps while keeping bounded Intercom/HIPAA embeds", () => {
    const text =
      "Core features: real-time live chat, AI chatbot trained on our docs, multi-tenant client portal, HIPAA-compliant intake forms, Intercom widget embed, HIPAA Jotform HIPAA embed.";
    const verdicts = runLocalAuditorPass(text, [
      makeItem({ id: "t1", fieldId: "core_features", value: "real-time live chat" }),
      makeItem({
        id: "t2",
        fieldId: "core_features",
        value: "AI chatbot trained on our docs",
      }),
      makeItem({
        id: "t3",
        fieldId: "core_features",
        value: "multi-tenant client portal",
      }),
      makeItem({
        id: "t4",
        fieldId: "technical_constraints",
        value: "HIPAA-compliant intake forms",
      }),
      makeItem({
        id: "c1",
        fieldId: "core_features",
        value: "live chat via Intercom widget embed",
        contextClause: "live chat via Intercom widget embed.",
      }),
    ]);

    const byId = new Map(verdicts.map((v) => [v.itemId, v]));
    expect(byId.get("t1")?.verdict).toBe("downgrade");
    expect(byId.get("t2")?.verdict).toBe("downgrade");
    expect(byId.get("t3")?.verdict).toBe("downgrade");
    expect(byId.get("t4")?.verdict).toBe("downgrade");
    expect(byId.get("c1")?.verdict).toBe("keep");
  });
});
