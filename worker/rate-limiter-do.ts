import { z } from 'zod';
import {
  createEmptyRateLimitState,
  evaluateRateLimit,
  type RateLimitBucket,
  type RateLimiterAdapter,
  type RateLimitState,
} from './lib/rate-limit';

const CheckBodySchema = z.object({
  bucket: z.enum(['extract', 'apply']),
});

const CheckResponseSchema = z.object({
  allowed: z.boolean(),
  limit: z.number(),
  remaining: z.number(),
  retryAfterSeconds: z.number(),
});

const STORAGE_KEY = 'rate_limit_state';

export class RateLimiterDO {
  private readonly state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  public async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return Response.json(
        { ok: false, error: { code: 'VALIDATION_ERROR', message: 'Method not allowed' } },
        { status: 405 },
      );
    }

    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return Response.json(
        { ok: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid JSON body' } },
        { status: 400 },
      );
    }

    const parsed = CheckBodySchema.safeParse(raw);
    if (!parsed.success) {
      return Response.json(
        { ok: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid rate limit bucket' } },
        { status: 400 },
      );
    }

    const current =
      (await this.state.storage.get<RateLimitState>(STORAGE_KEY)) ??
      createEmptyRateLimitState();

    const decision = evaluateRateLimit(current, parsed.data.bucket, Date.now());
    await this.state.storage.put(STORAGE_KEY, decision.nextState);

    return Response.json({
      allowed: decision.allowed,
      limit: decision.limit,
      remaining: decision.remaining,
      retryAfterSeconds: decision.retryAfterSeconds,
    });
  }
}

export class DurableObjectRateLimiter implements RateLimiterAdapter {
  constructor(private readonly namespace: DurableObjectNamespace) {}

  public async check(ip: string, bucket: RateLimitBucket) {
    const id = this.namespace.idFromName(ip);
    const stub = this.namespace.get(id);
    const response = await stub.fetch('https://rate-limiter.internal/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucket }),
    });

    const json: unknown = await response.json();
    return CheckResponseSchema.parse(json);
  }
}
