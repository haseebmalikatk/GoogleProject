export type RateLimitBucket = 'extract' | 'apply';

export const RATE_LIMITS: Record<RateLimitBucket, number> = {
  extract: 20,
  apply: 10,
};

export const RATE_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export interface RateLimitState {
  extract: number[];
  apply: number[];
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  nextState: RateLimitState;
}

export function createEmptyRateLimitState(): RateLimitState {
  return { extract: [], apply: [] };
}

export function evaluateRateLimit(
  state: RateLimitState,
  bucket: RateLimitBucket,
  nowMs: number,
): RateLimitDecision {
  const cutoff = nowMs - RATE_WINDOW_MS;
  const activeExtract = state.extract.filter((ts) => ts > cutoff);
  const activeApply = state.apply.filter((ts) => ts > cutoff);

  const current = bucket === 'extract' ? activeExtract : activeApply;
  const limit = RATE_LIMITS[bucket];

  if (current.length >= limit) {
    const oldest = current[0] ?? nowMs;
    const retryAfterMs = Math.max(1000, oldest + RATE_WINDOW_MS - nowMs);
    return {
      allowed: false,
      limit,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      nextState: {
        extract: activeExtract,
        apply: activeApply,
      },
    };
  }

  const updatedBucket = [...current, nowMs];
  const nextState: RateLimitState =
    bucket === 'extract'
      ? { extract: updatedBucket, apply: activeApply }
      : { extract: activeExtract, apply: updatedBucket };

  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - updatedBucket.length),
    retryAfterSeconds: 0,
    nextState,
  };
}

export interface RateLimiterAdapter {
  check(ip: string, bucket: RateLimitBucket): Promise<Omit<RateLimitDecision, 'nextState'>>;
}

export class InMemoryRateLimiter implements RateLimiterAdapter {
  private readonly store = new Map<string, RateLimitState>();

  public async check(
    ip: string,
    bucket: RateLimitBucket,
  ): Promise<Omit<RateLimitDecision, 'nextState'>> {
    const now = Date.now();
    const state = this.store.get(ip) ?? createEmptyRateLimitState();
    const decision = evaluateRateLimit(state, bucket, now);
    this.store.set(ip, decision.nextState);
    return {
      allowed: decision.allowed,
      limit: decision.limit,
      remaining: decision.remaining,
      retryAfterSeconds: decision.retryAfterSeconds,
    };
  }
}
