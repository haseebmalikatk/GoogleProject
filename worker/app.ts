import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import {
  ACCEPTED_MIME_TYPES,
  ApplyRequestSchema,
  ExtractRequestSchema,
  MAX_BODY_BYTES,
  UUID_REGEX,
  type ApplyResponse,
  type ExtractResponse,
} from '../shared/contracts';
import { AppError, errorPayload } from './lib/errors';
import type { GeminiService } from './lib/gemini';
import {
  decodeAndInspectImage,
  decodeBase64ToBytes,
  encodeBytesToBase64,
} from './lib/image';
import type { RateLimiterAdapter } from './lib/rate-limit';
import type { StorageAdapter } from './lib/storage';

export interface AppDependencies {
  storage: StorageAdapter;
  rateLimiter: RateLimiterAdapter;
  getGemini: () => GeminiService;
  allowedOrigins: readonly string[];
}

function resolveClientIp(headers: Headers): string {
  const cfIp = headers.get('cf-connecting-ip');
  if (cfIp && cfIp.trim().length > 0) return cfIp.trim();
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return '127.0.0.1';
}

function isOriginAllowed(origin: string, allowedOrigins: readonly string[]): boolean {
  const normalized = origin.replace(/\/+$/, '');
  return allowedOrigins.some((allowed) => allowed.replace(/\/+$/, '') === normalized);
}

async function readJsonBodyWithLimit(request: Request): Promise<unknown> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      throw new AppError(
        'PAYLOAD_TOO_LARGE',
        'Request body exceeds the 10 MB maximum limit.',
        413,
      );
    }
  }

  const reader = request.body?.getReader();
  if (!reader) {
    throw new AppError('VALIDATION_ERROR', 'Request body is required.', 400);
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new AppError(
        'PAYLOAD_TOO_LARGE',
        'Request body exceeds the 10 MB maximum limit.',
        413,
      );
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder('utf-8', { fatal: false }).decode(combined);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Request body must be valid JSON.', 400);
  }
}

export function createFieldEditApp(deps: AppDependencies): Hono {
  const app = new Hono();

  // Strict CORS locked to configured Pages origin(s)
  app.use('/api/*', async (c, next) => {
    const origin = c.req.header('origin');
    const requestUrlOrigin = new URL(c.req.url).origin;

    if (origin) {
      const sameOrigin = origin === requestUrlOrigin;
      const allowed = sameOrigin || isOriginAllowed(origin, deps.allowedOrigins);
      if (!allowed) {
        return c.json(
          errorPayload('VALIDATION_ERROR', 'Origin is not permitted by CORS policy.'),
          403,
        );
      }
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Vary', 'Origin');
      c.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type');
      c.header('Access-Control-Max-Age', '86400');
    }

    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }

    await next();
  });

  app.post('/api/extract', async (c) => {
    const ip = resolveClientIp(c.req.raw.headers);
    const rate = await deps.rateLimiter.check(ip, 'extract');
    c.header('X-RateLimit-Limit', String(rate.limit));
    c.header('X-RateLimit-Remaining', String(rate.remaining));
    if (!rate.allowed) {
      c.header('Retry-After', String(rate.retryAfterSeconds));
      return c.json(
        errorPayload(
          'RATE_LIMITED',
          `Extract limit reached (${rate.limit}/hour). Try again in ${Math.ceil(rate.retryAfterSeconds / 60)} min.`,
          true,
        ),
        429,
      );
    }

    const rawBody = await readJsonBodyWithLimit(c.req.raw);

    // Explicitly surface unsupported mimeType as 415 before general Zod failure
    if (
      typeof rawBody === 'object' &&
      rawBody !== null &&
      'mimeType' in rawBody &&
      typeof (rawBody as Record<string, unknown>)['mimeType'] === 'string'
    ) {
      const mime = (rawBody as Record<string, unknown>)['mimeType'] as string;
      if (!(ACCEPTED_MIME_TYPES as readonly string[]).includes(mime)) {
        throw new AppError(
          'UNSUPPORTED_MEDIA_TYPE',
          `Unsupported image type "${mime}". Accepted types: JPEG, PNG, WebP, HEIC.`,
          415,
        );
      }
    }

    const parsed = ExtractRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      throw new AppError(
        'VALIDATION_ERROR',
        firstIssue ? `${firstIssue.path.join('.') || 'body'}: ${firstIssue.message}` : 'Invalid request payload.',
        400,
      );
    }

    const decoded = decodeAndInspectImage(parsed.data.image, parsed.data.mimeType);
    const docId = crypto.randomUUID();

    await deps.storage.put(
      `uploads/${docId}`,
      decoded.bytes,
      decoded.detectedMimeType,
      {
        width: String(decoded.width),
        height: String(decoded.height),
      },
    );

    const gemini = deps.getGemini();
    const extraction = await gemini.extractFields(
      parsed.data.image,
      decoded.detectedMimeType,
    );

    const payload: ExtractResponse = {
      ok: true,
      docId,
      width: decoded.width,
      height: decoded.height,
      layout: extraction.layout,
      face: extraction.face,
      fields: extraction.fields,
    };

    return c.json(payload, 200);
  });

  app.post('/api/apply', async (c) => {
    const ip = resolveClientIp(c.req.raw.headers);
    const rate = await deps.rateLimiter.check(ip, 'apply');
    c.header('X-RateLimit-Limit', String(rate.limit));
    c.header('X-RateLimit-Remaining', String(rate.remaining));
    if (!rate.allowed) {
      c.header('Retry-After', String(rate.retryAfterSeconds));
      return c.json(
        errorPayload(
          'RATE_LIMITED',
          `Apply limit reached (${rate.limit}/hour). Try again in ${Math.ceil(rate.retryAfterSeconds / 60)} min.`,
          true,
        ),
        429,
      );
    }

    const rawBody = await readJsonBodyWithLimit(c.req.raw);
    const parsed = ApplyRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      throw new AppError(
        'VALIDATION_ERROR',
        firstIssue ? `${firstIssue.path.join('.') || 'body'}: ${firstIssue.message}` : 'Invalid apply payload.',
        400,
      );
    }

    const stored = await deps.storage.get(`uploads/${parsed.data.docId}`);
    if (!stored) {
      throw new AppError(
        'DOCUMENT_NOT_FOUND',
        'Original document expired or was not found. Re-upload the image to continue.',
        404,
      );
    }

    const originalBase64 = encodeBytesToBase64(stored.body);
    const gemini = deps.getGemini();
    const edited = await gemini.applyFieldEdits(
      originalBase64,
      stored.contentType,
      parsed.data.fields,
      parsed.data.renderMode,
    );

    const outputBytes = decodeBase64ToBytes(edited.base64);
    const resultId = crypto.randomUUID();
    await deps.storage.put(`results/${resultId}`, outputBytes, 'image/png', {
      sourceDocId: parsed.data.docId,
      renderMode: parsed.data.renderMode,
    });

    const payload: ApplyResponse = {
      ok: true,
      image: edited.base64,
      resultId,
    };

    return c.json(payload, 200);
  });

  app.get('/api/result/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID_REGEX.test(id)) {
      return c.json(
        errorPayload('VALIDATION_ERROR', 'Result ID must be a valid UUID.'),
        400,
      );
    }

    const stored = await deps.storage.get(`results/${id}`);
    if (!stored) {
      return c.json(
        errorPayload('RESULT_NOT_FOUND', 'Generated image was not found or has expired.'),
        404,
      );
    }

    const buffer = stored.body.buffer.slice(
      stored.body.byteOffset,
      stored.body.byteOffset + stored.body.byteLength,
    ) as ArrayBuffer;

    return new Response(buffer, {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, max-age=3600, immutable',
        'Content-Disposition': `inline; filename="fieldedit-${id.slice(0, 8)}.png"`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.notFound((c) => {
    return c.json(
      errorPayload('NOT_FOUND', `Route ${c.req.method} ${c.req.path} does not exist.`),
      404,
    );
  });

  app.onError((err, c) => {
    if (err instanceof AppError) {
      return c.json(err.toPayload(), err.status as ContentfulStatusCode);
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    return c.json(errorPayload('INTERNAL_ERROR', message), 500);
  });

  return app;
}
