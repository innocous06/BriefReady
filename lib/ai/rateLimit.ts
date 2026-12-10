export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

const DEFAULT_LIMIT = 20;
const DEFAULT_WINDOW_MS = 60_000;
const MAX_BUCKETS = 5_000;

const buckets = new Map<string, number[]>();

export function getClientIp(headers: Headers): string {
  const cfIp = headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  return "local";
}

export function checkRateLimit(
  ip: string,
  limit = DEFAULT_LIMIT,
  windowMs = DEFAULT_WINDOW_MS,
  now = Date.now()
): RateLimitResult {
  const cutoff = now - windowMs;
  const existing = buckets.get(ip) ?? [];
  const active = existing.filter((ts) => ts > cutoff);

  if (active.length >= limit) {
    buckets.set(ip, active);
    const oldest = active[0] ?? now;
    return {
      allowed: false,
      remaining: 0,
      resetAt: oldest + windowMs,
    };
  }

  active.push(now);
  if (!buckets.has(ip) && buckets.size >= MAX_BUCKETS) {
    const firstKey = buckets.keys().next().value;
    if (firstKey !== undefined) {
      buckets.delete(firstKey);
    }
  }
  buckets.set(ip, active);

  const oldest = active[0] ?? now;
  return {
    allowed: true,
    remaining: Math.max(0, limit - active.length),
    resetAt: oldest + windowMs,
  };
}

export function resetRateLimiter(): void {
  buckets.clear();
}
