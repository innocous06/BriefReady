export const AUDIT_CATEGORY_COPY = {
  auth_login: {
    reason:
      "Mentions login or user accounts without specifying sign-in methods, password reset, or user role permissions.",
    suggestedQuestion:
      "For authentication, which sign-in methods (e.g., email/password, Google SSO, magic link), password reset flow, and user roles are needed?",
  },
  payments_checkout: {
    reason:
      "Mentions payments or checkout without specifying processor, one-time vs recurring pricing, taxes, or refunds.",
    suggestedQuestion:
      "Which payment provider (e.g., Stripe, Razorpay) should be used, is pricing one-time or subscription, and do you need tax/refund handling?",
  },
  booking_scheduling: {
    reason:
      "Mentions booking or appointments without specifying an embed tool or timezone, buffer, cancellation, or deposit rules.",
    suggestedQuestion:
      "Will booking use an existing tool embed (like Calendly) or custom calendar rules (timezones, buffer times, cancellations, deposits)?",
  },
  cms_admin: {
    reason:
      "Mentions a CMS or dashboard without naming the platform, editable fields/collections, metrics, or admin permissions.",
    suggestedQuestion:
      "Which CMS platform is expected (or custom), which exact collections/metrics appear on the dashboard, and who gets admin edit access?",
  },
  multilingual: {
    reason:
      "Mentions multi-language support without naming both the target languages and who provides translated copy.",
    suggestedQuestion:
      "Which exact languages are required for v1, and will your team supply translations or expect automated/agency copy?",
  },
  third_party_integration: {
    reason:
      "Mentions CRM/API/ERP sync without naming the external system, synced records, and sync direction.",
    suggestedQuestion:
      "Which external system (e.g., HubSpot, Salesforce, NetSuite) should integrate, which entities sync, and is sync one-way or two-way?",
  },
  search_filtering: {
    reason:
      "Mentions search or advanced filters without specifying which entities are indexed or which filter criteria apply.",
    suggestedQuestion:
      "Which items should be searchable (e.g., catalog products, docs, listings) and which exact filter attributes should be supported?",
  },
} as const;

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const s =
    (err as { status?: number; statusCode?: number }).status ??
    (err as { statusCode?: number }).statusCode;
  return typeof s === "number" ? s : undefined;
}

export function isRateLimitError(err: unknown): boolean {
  if (getHttpStatus(err) === 429) return true;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /429|too_many_requests|rate limit|resource_exhausted|quota/i.test(msg);
}

export function isInvalidApiKeyError(err: unknown): boolean {
  const status = getHttpStatus(err);
  if (status === 401 || status === 403) return true;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /api[_\s-]?key[_\s-]?(invalid|not[_\s-]?valid|expired)|permission_denied|unauthenticated/i.test(
    msg
  );
}

export function isTransientApiError(
  err: unknown,
  includeRateLimitAndTimeout = false
): boolean {
  const status = getHttpStatus(err);
  if (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    (includeRateLimitAndTimeout && status === 429)
  ) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (
    /503|service_unavailable|high demand|temporarily unavailable|ECONNRESET|ETIMEDOUT/i.test(
      msg
    )
  ) {
    return true;
  }
  return (
    includeRateLimitAndTimeout &&
    /429|rate limit|resource_exhausted|timed out/i.test(msg)
  );
}

export function sanitizeApiError(err: unknown): string {
  const status = getHttpStatus(err);
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === "string" && err.trim()
        ? err
        : "Unknown upstream error";
  const redacted = rawMsg
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/([?&]key=)[^&\s"']+/gi, "$1[REDACTED_KEY]");
  const safeMsg = redacted.slice(0, 180);
  return status ? `HTTP ${status}: ${safeMsg}` : safeMsg;
}

export async function runWithTimeout<T>(
  promise: Promise<T>,
  remainingMs: number,
  onTimeout?: () => Error
): Promise<T> {
  if (remainingMs <= 0 && !onTimeout) {
    throw new Error("AI timeout budget exhausted");
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(onTimeout ? onTimeout() : new Error("AI request timed out")),
          Math.max(50, remainingMs)
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
