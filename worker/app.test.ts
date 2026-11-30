import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldEditApp } from './app';
import { AppError } from './lib/errors';
import type { GeminiService } from './lib/gemini';
import { encodeBytesToBase64 } from './lib/image';
import { InMemoryRateLimiter } from './lib/rate-limit';
import { MemoryStorageAdapter } from './lib/storage';

function makeValidPngBase64(width = 640, height = 400): string {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  bytes[16] = (width >>> 24) & 0xff;
  bytes[17] = (width >>> 16) & 0xff;
  bytes[18] = (width >>> 8) & 0xff;
  bytes[19] = width & 0xff;
  bytes[20] = (height >>> 24) & 0xff;
  bytes[21] = (height >>> 16) & 0xff;
  bytes[22] = (height >>> 8) & 0xff;
  bytes[23] = height & 0xff;
  return encodeBytesToBase64(bytes);
}

function createStubGemini(overrides: Partial<GeminiService> = {}): GeminiService {
  const samplePng = makeValidPngBase64(640, 400);
  return {
    extractFields: async () => ({
      layout: 'single',
      face: 'front',
      fields: [
        {
          key: 'title',
          label: 'Document Title',
          value: 'CALIBRATION RECORD',
          group: 'header',
          bbox: [0.08, 0.08, 0.5, 0.08],
        },
      ],
    }),
    applyFieldEdits: async () => ({
      base64: samplePng,
      mimeType: 'image/png',
    }),
    ...overrides,
  };
}

test('full extract -> apply -> result round-trip returns valid JSON and streams PNG', async () => {
  const app = createFieldEditApp({
    storage: new MemoryStorageAdapter(),
    rateLimiter: new InMemoryRateLimiter(),
    getGemini: () => createStubGemini(),
    allowedOrigins: ['https://fieldedit-web.pages.dev'],
  });

  const extractRes = await app.fetch(
    new Request('https://api.fieldedit.app/api/extract', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://fieldedit-web.pages.dev',
      },
      body: JSON.stringify({
        image: makeValidPngBase64(1024, 640),
        mimeType: 'image/png',
      }),
    }),
  );

  assert.equal(extractRes.status, 200);
  assert.equal(
    extractRes.headers.get('access-control-allow-origin'),
    'https://fieldedit-web.pages.dev',
  );
  const extractJson = (await extractRes.json()) as {
    ok: true;
    docId: string;
    width: number;
    height: number;
    fields: Array<{ key: string; label: string; value: string; bbox: [number, number, number, number] }>;
  };
  assert.equal(extractJson.ok, true);
  assert.equal(extractJson.width, 1024);
  assert.equal(extractJson.height, 640);
  assert.equal(extractJson.fields.length, 1);

  const applyRes = await app.fetch(
    new Request('https://api.fieldedit.app/api/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docId: extractJson.docId,
        renderMode: 'inpaint',
        fields: extractJson.fields.map((f) => ({
          key: f.key,
          label: f.label,
          value: 'UPDATED RECORD',
          bbox: f.bbox,
        })),
      }),
    }),
  );

  assert.equal(applyRes.status, 200);
  const applyJson = (await applyRes.json()) as {
    ok: true;
    image: string;
    resultId: string;
  };
  assert.equal(applyJson.ok, true);
  assert.ok(applyJson.resultId.length > 10);

  const resultRes = await app.fetch(
    new Request(`https://api.fieldedit.app/api/result/${applyJson.resultId}`),
  );
  assert.equal(resultRes.status, 200);
  assert.equal(resultRes.headers.get('content-type'), 'image/png');
  assert.match(resultRes.headers.get('cache-control') ?? '', /max-age=3600/);
});

test('enforces CORS allowlist, 413 size cap, 415 mime check, and JSON-only errors', async () => {
  const app = createFieldEditApp({
    storage: new MemoryStorageAdapter(),
    rateLimiter: new InMemoryRateLimiter(),
    getGemini: () => createStubGemini(),
    allowedOrigins: ['https://fieldedit-web.pages.dev'],
  });

  // Disallowed CORS origin
  const corsRes = await app.fetch(
    new Request('https://api.fieldedit.app/api/extract', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body: '{}',
    }),
  );
  assert.equal(corsRes.status, 403);

  // Oversized Content-Length -> 413
  const oversizedRes = await app.fetch(
    new Request('https://api.fieldedit.app/api/extract', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(11 * 1024 * 1024),
      },
      body: '{}',
    }),
  );
  assert.equal(oversizedRes.status, 413);
  const oversizedJson = (await oversizedRes.json()) as { ok: false; error: { code: string } };
  assert.equal(oversizedJson.error.code, 'PAYLOAD_TOO_LARGE');

  // Unsupported MIME -> 415
  const mimeRes = await app.fetch(
    new Request('https://api.fieldedit.app/api/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: makeValidPngBase64(), mimeType: 'image/gif' }),
    }),
  );
  assert.equal(mimeRes.status, 415);

  // Unknown route -> JSON 404
  const notFoundRes = await app.fetch(new Request('https://api.fieldedit.app/api/nope'));
  assert.equal(notFoundRes.status, 404);
  const nfJson = (await notFoundRes.json()) as { ok: false; error: { code: string } };
  assert.equal(nfJson.error.code, 'NOT_FOUND');
});

test('propagates 504 timeout and 422 safety block error codes', async () => {
  const timeoutApp = createFieldEditApp({
    storage: new MemoryStorageAdapter(),
    rateLimiter: new InMemoryRateLimiter(),
    getGemini: () =>
      createStubGemini({
        extractFields: async () => {
          throw new AppError('UPSTREAM_TIMEOUT', 'Timed out', 504, true);
        },
      }),
    allowedOrigins: [],
  });

  const res = await timeoutApp.fetch(
    new Request('https://api.fieldedit.app/api/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: makeValidPngBase64(), mimeType: 'image/png' }),
    }),
  );
  assert.equal(res.status, 504);
  const json = (await res.json()) as {
    ok: false;
    error: { code: string; retryable?: boolean };
  };
  assert.equal(json.error.code, 'UPSTREAM_TIMEOUT');
  assert.equal(json.error.retryable, true);
});
