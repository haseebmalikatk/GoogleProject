import 'dotenv/config';
import express, { type Request as ExpressRequest, type Response as ExpressResponse } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createFieldEditApp } from './worker/app';
import { createGeminiService } from './worker/lib/gemini';
import { InMemoryRateLimiter } from './worker/lib/rate-limit';
import { MemoryStorageAdapter } from './worker/lib/storage';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = 3000;
const isProduction = process.env['NODE_ENV'] === 'production';

async function startServer(): Promise<void> {
  const expressApp = express();
  expressApp.disable('x-powered-by');

  const allowedOrigins = [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    ...(process.env['APP_URL'] ? [process.env['APP_URL']] : []),
    ...(process.env['ALLOWED_ORIGIN']
      ? process.env['ALLOWED_ORIGIN'].split(',').map((o) => o.trim()).filter(Boolean)
      : []),
  ];

  const storage = new MemoryStorageAdapter();
  const rateLimiter = new InMemoryRateLimiter();

  const honoApp = createFieldEditApp({
    storage,
    rateLimiter,
    getGemini: () => createGeminiService(process.env['GEMINI_API_KEY'] ?? ''),
    allowedOrigins,
  });

  // Bridge all /api/* requests directly into the exact Hono Worker app
  expressApp.use('/api', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const protocol = req.headers['x-forwarded-proto']?.toString() ?? 'http';
      const host = req.headers['host'] ?? `localhost:${PORT}`;
      const url = `${protocol}://${host}${req.originalUrl}`;

      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) {
          for (const v of value) headers.append(key, v);
        } else if (typeof value === 'string') {
          headers.set(key, value);
        }
      }

      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const requestInit: RequestInit & { duplex?: 'half' } = {
        method: req.method,
        headers,
      };
      if (hasBody) {
        requestInit.body = Readable.toWeb(req) as unknown as BodyInit;
        requestInit.duplex = 'half';
      }

      const webRequest = new Request(url, requestInit);
      const webResponse = await honoApp.fetch(webRequest);

      res.status(webResponse.status);
      webResponse.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });

      const arrayBuffer = await webResponse.arrayBuffer();
      res.send(Buffer.from(arrayBuffer));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal server error';
      res.status(500).json({
        ok: false,
        error: { code: 'INTERNAL_ERROR', message },
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    expressApp.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    expressApp.use(express.static(distDir));
    expressApp.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).json({
          ok: false,
          error: { code: 'NOT_FOUND', message: 'Build output not found.' },
        });
      }
    });
  }

  expressApp.listen(PORT, '0.0.0.0', () => {
    console.log(`FieldEdit server listening on http://localhost:${PORT}`);
  });
}

void startServer();
