import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimiter } from "@/lib/ai/rateLimit";
import {
  extractBriefWithGemini,
  repairJsonOutput,
} from "@/lib/ai/gemini";
import { analyzeRequest } from "@/lib/engine/analyzeClient";

const mockCreate = vi.fn();
const mockConstruct = vi.fn();

vi.mock("@google/genai", () => {
  return {
    GoogleGenAI: class MockGoogleGenAI {
      constructor(opts?: { apiKey?: string }) {
        mockConstruct(opts);
      }
      interactions = {
        create: mockCreate,
      };
    },
  };
});

import { POST } from "@/app/api/analyze/route";

function makeRequest(body: unknown, ip = "203.0.113.10"): Request {
  return new Request("http://localhost/api/analyze", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "cf-connecting-ip": ip,
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/analyze", () => {
  beforeEach(() => {
    resetRateLimiter();
    mockCreate.mockReset();
    mockConstruct.mockReset();
    process.env.GEMINI_API_KEY = "test-key";
    delete process.env.GEMINI_MODEL;
  });

  it("returns validated items for a valid masked payload", async () => {
    mockCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({
        items: [
          {
            fieldId: "pages_sections",
            value: "5 pages",
            polarity: "include",
            proposedStatus: "confirmed",
            evidenceSpan: "5 pages",
          },
        ],
      }),
    });

    const res = await POST(
      makeRequest({
        maskedText: "We want 5 pages.",
        scanHints: [
          {
            type: "number",
            text: "5 pages",
            start: 8,
            end: 15,
            fieldId: "pages_sections",
          },
        ],
      })
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as { items: Array<{ fieldId: string }> };
    expect(json.items).toHaveLength(1);
    expect(json.items[0].fieldId).toBe("pages_sections");

    const callArgs = mockCreate.mock.calls[0][0];
    expect(callArgs.store).toBe(false);
    expect(callArgs.model).toBe("gemini-3.5-flash-lite");
    expect(callArgs.generation_config.thinking_level).toBe("minimal");
  });

  it("uses thinking_level 'low' for non-flash-lite models", async () => {
    process.env.GEMINI_MODEL = "gemini-3.8-flash";
    mockCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({ items: [] }),
    });

    const res = await POST(makeRequest({ maskedText: "We want 5 pages." }));
    expect(res.status).toBe(200);
    const callArgs = mockCreate.mock.calls[0][0];
    expect(callArgs.model).toBe("gemini-3.8-flash");
    expect(callArgs.generation_config.thinking_level).toBe("low");
  });

  it("returns HTTP 400 when input exceeds 5,500 characters", async () => {
    const res = await POST(
      makeRequest({
        maskedText: "a".repeat(5501),
      })
    );

    expect(res.status).toBe(400);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("preserves leading whitespace in maskedText so scanHints offsets stay aligned and accepts token-expanded payloads up to 5,500 chars", async () => {
    mockCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({ items: [] }),
    });

    const expanded = "   " + "word ".repeat(1002);
    const res = await POST(makeRequest({ maskedText: expanded }));

    expect(res.status).toBe(200);
    const callArgs = mockCreate.mock.calls[0][0];
    expect(callArgs.input).toContain(expanded);
  });

  it("retries once when attempt 1 returns malformed JSON and succeeds on attempt 2", async () => {
    mockCreate
      .mockResolvedValueOnce({
        output_text: "{not-valid-json",
      })
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          items: [
            {
              fieldId: "deadline",
              value: "10 May",
              polarity: "include",
              proposedStatus: "confirmed",
              evidenceSpan: "10 May",
            },
          ],
        }),
      });

    const res = await POST(
      makeRequest({ maskedText: "Launch by 10 May." })
    );

    expect(res.status).toBe(200);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    const json = (await res.json()) as { items: Array<{ fieldId: string }> };
    expect(json.items[0].fieldId).toBe("deadline");
  });

  it("returns HTTP 503 with fallbackRecommended: true on LLM outage", async () => {
    mockCreate.mockRejectedValue(new Error("Upstream 503 unavailable"));

    const res = await POST(
      makeRequest({ maskedText: "Build a site with 5 pages." })
    );

    expect(res.status).toBe(503);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    const json = (await res.json()) as {
      error: string;
      fallbackRecommended: boolean;
    };
    expect(json.fallbackRecommended).toBe(true);
  });

  it("recovers cleanly when a single transient 503 succeeds on retry", async () => {
    mockCreate
      .mockRejectedValueOnce(new Error("Upstream 503 service_unavailable"))
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          items: [
            {
              fieldId: "budget",
              value: "$3,500",
              polarity: "include",
              proposedStatus: "confirmed",
              evidenceSpan: "$3,500",
            },
          ],
        }),
      });

    const res = await POST(
      makeRequest({ maskedText: "Budget is $3,500." })
    );

    expect(res.status).toBe(200);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it("returns HTTP 429 with fallbackRecommended: true when rate limit is exceeded", async () => {
    mockCreate.mockResolvedValue({
      output_text: JSON.stringify({ items: [] }),
    });

    const ip = "198.51.100.42";
    for (let i = 0; i < 20; i += 1) {
      const ok = await POST(
        makeRequest({ maskedText: "We need 5 pages." }, ip)
      );
      expect(ok.status).toBe(200);
    }

    const blocked = await POST(
      makeRequest({ maskedText: "We need 5 pages." }, ip)
    );
    expect(blocked.status).toBe(429);
    const json = (await blocked.json()) as {
      error: string;
      fallbackRecommended: boolean;
    };
    expect(json.error).toBe("rate_limited");
    expect(json.fallbackRecommended).toBe(true);
  });

  it("forwards optional maskedPriorContext into PRIOR_CONTEXT_READ_ONLY and rejects >2200 chars with HTTP 400", async () => {
    mockCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({ items: [] }),
    });

    const ok = await POST(
      makeRequest({
        maskedText: "Launch by May 10.",
        maskedPriorContext: "Client contact [EMAIL_1] prefers staging first.",
      })
    );
    expect(ok.status).toBe(200);
    const callArgs = mockCreate.mock.calls[0][0];
    expect(callArgs.input).toContain("PRIOR_CONTEXT_READ_ONLY");
    expect(callArgs.input).toContain("[EMAIL_1]");

    const tooLong = await POST(
      makeRequest({
        maskedText: "Launch by May 10.",
        maskedPriorContext: "x".repeat(2201),
      })
    );
    expect(tooLong.status).toBe(400);
  });

  it("analyzeRequest masks PII in priorContext locally before sending to /api/analyze", async () => {
    let sentBody: Record<string, unknown> = {};
    const fakeFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    });

    await analyzeRequest("We need 5 pages.", {
      priorContext: "Call alex@client.io at +1 (415) 555-0194.",
      fetchFn: fakeFetch as typeof fetch,
    });

    expect(sentBody.maskedPriorContext).toBe(
      "Call [EMAIL_1] at [PHONE_1]."
    );
    expect(String(sentBody.maskedPriorContext)).not.toContain("alex@client.io");
  });

  it("uses x-gemini-api-key header override when provided and rejects invalid header format", async () => {
    delete process.env.GEMINI_API_KEY;
    mockCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({ items: [] }),
    });

    const ok = await POST(
      new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": "203.0.113.55",
          "x-gemini-api-key": "custom-tester-key-12345",
        },
        body: JSON.stringify({ maskedText: "Launch by May 10." }),
      })
    );
    expect(ok.status).toBe(200);
    expect(mockConstruct).toHaveBeenCalledWith({
      apiKey: "custom-tester-key-12345",
    });

    const bad = await POST(
      new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": "203.0.113.55",
          "x-gemini-api-key": "bad key",
        },
        body: JSON.stringify({ maskedText: "Launch by May 10." }),
      })
    );
    expect(bad.status).toBe(400);
    const badJson = (await bad.json()) as {
      error: string;
      details?: string;
      fallbackRecommended: boolean;
    };
    expect(badJson.error).toBe("invalid_request");
    expect(badJson.details).toMatch(/custom Gemini API key/i);
    expect(badJson.fallbackRecommended).toBe(false);
  });

  it("returns HTTP 401 with error 'invalid_api_key' and fallbackRecommended: true when Gemini rejects the key", async () => {
    const err = Object.assign(new Error("API key not valid. Please pass a valid API key."), {
      status: 400,
    });
    mockCreate.mockRejectedValueOnce(err);

    const res = await POST(makeRequest({ maskedText: "We need 5 pages." }));
    expect(res.status).toBe(401);
    const json = (await res.json()) as {
      error: string;
      fallbackRecommended: boolean;
    };
    expect(json.error).toBe("invalid_api_key");
    expect(json.fallbackRecommended).toBe(true);
  });

  it("analyzeRequest forwards x-gemini-api-key header only when customApiKey is provided", async () => {
    let seenHeaders: Record<string, string> = {};
    const fakeFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenHeaders = (init?.headers ?? {}) as Record<string, string>;
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    });

    await analyzeRequest("We need 5 pages.", {
      customApiKey: "  custom-tester-key-override-12345  ",
      fetchFn: fakeFetch as typeof fetch,
    });
    expect(seenHeaders["x-gemini-api-key"]).toBe("custom-tester-key-override-12345");

    await analyzeRequest("We need 5 pages.", {
      fetchFn: fakeFetch as typeof fetch,
    });
    expect(seenHeaders["x-gemini-api-key"]).toBeUndefined();
  });

  it("rejects non-project input in both analyzeRequest and POST /api/analyze before calling Gemini", async () => {
    const fakeFetch = vi.fn();
    await expect(
      analyzeRequest("asdf qwer zxcv uiop", {
        fetchFn: fakeFetch as typeof fetch,
      })
    ).rejects.toThrow(/keyboard-mash|nonsensical/i);
    expect(fakeFetch).not.toHaveBeenCalled();

    const routeMash = await POST(
      makeRequest({ maskedText: "asdf qwer zxcv uiop" })
    );
    expect(routeMash.status).toBe(400);
    expect(mockCreate).not.toHaveBeenCalled();

    const routeShort = await POST(
      makeRequest({ maskedText: "Website soon" })
    );
    expect(routeShort.status).toBe(400);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("repairs <think> tags, trailing commas, and unclosed JSON containers before Zod validation", () => {
    const dirty = `<think>Reasoning about scope...</think>
\`\`\`json
{
  "items": [
    {
      "fieldId": "budget",
      "value": "$3,000",
      "polarity": "include",
      "proposedStatus": "confirmed",
      "evidenceSpan": "$3,000",
    },
  ]
`;
    const repaired = repairJsonOutput(dirty) as {
      items: Array<{ fieldId: string; evidenceSpan: string }>;
    };
    expect(repaired.items).toHaveLength(1);
    expect(repaired.items[0].fieldId).toBe("budget");
    expect(repaired.items[0].evidenceSpan).toBe("$3,000");
  });

  it("skips schema repair retry when less than 50% of timeout budget remains", async () => {
    mockCreate.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({ output_text: "{not-valid-json" });
          }, 120);
        })
    );

    await expect(
      extractBriefWithGemini(
        "Need 5 pages by May 10.",
        [],
        "test-key",
        undefined,
        200
      )
    ).rejects.toThrow(/schema validation/i);

    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("retries once when Gemini returns 0 items on a message with >= 2 concrete scanHints and triggers recoverable fallback if still empty", async () => {
    const hints = [
      {
        type: "number" as const,
        text: "5 pages",
        start: 8,
        end: 15,
        fieldId: "pages_sections" as const,
      },
      {
        type: "money" as const,
        text: "$3,500",
        start: 28,
        end: 34,
        fieldId: "budget" as const,
      },
    ];

    mockCreate
      .mockResolvedValueOnce({ output_text: JSON.stringify({ items: [] }) })
      .mockResolvedValueOnce({ output_text: JSON.stringify({ items: [] }) });

    const res = await POST(
      makeRequest({
        maskedText: "We need 5 pages on a budget of $3,500.",
        scanHints: hints,
      })
    );

    expect(res.status).toBe(502);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    const json = (await res.json()) as {
      error: string;
      fallbackRecommended: boolean;
    };
    expect(json.error).toBe("empty_ai_output");
    expect(json.fallbackRecommended).toBe(true);

    const clientResult = await analyzeRequest(
      "We need 5 pages on a budget of $3,500.",
      {
        fetchFn: (async () =>
          new Response(JSON.stringify(json), {
            status: 502,
          })) as typeof fetch,
      }
    );
    expect(clientResult.analysis.mode).toBe("fallback");
    expect(clientResult.fallbackReason).toBe("empty_ai_output");
    expect(clientResult.analysis.fields.budget.status).toBe("confirmed");
  });
});
