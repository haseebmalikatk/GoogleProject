# FieldEdit

FieldEdit is an image digitizer with an in-place text edit layer. Upload a photo of any document, extract every visible text field with normalized bounding boxes, edit the values directly, and render an updated PNG with the modified text placed back into the image.

## Architecture

- **Frontend (`src/`)**: Vite + React + TypeScript + Tailwind CSS with custom UI primitives. Downsizes images larger than `2048 px` on the long edge before upload.
- **API Worker (`worker/`)**: Cloudflare Workers with Hono router, strict Zod validation, R2 storage (`DOCS`), and a Durable Object per-IP rate limiter (`RateLimiterDO`: 20 extract + 10 apply per hour).
- **Model Access (`worker/lib/gemini.ts`)**: Calls Gemini API exclusively server-side (`gemini-2.5-flash` for structured field extraction and `gemini-2.5-flash-image` for in-place/full rendering) with a 30-second timeout.
- **Local Preview Bridge (`server.ts`)**: Runs Express + Vite middleware on port `3000` and mounts the exact same Hono router (`worker/app.ts`) for zero-config local development.

## Prerequisites

- Node.js 20+
- Cloudflare account + Wrangler CLI (`npm i -g wrangler` or `npx wrangler`)
- A Gemini API key from Google AI Studio

> **Important — Image Generation Requirement:** Your Gemini API project must have **image generation enabled** (for `gemini-2.5-flash-image`) to run `POST /api/apply`. If your API key or project does not have image generation access enabled, field extraction (`gemini-2.5-flash`) will succeed while `Apply changes` will return an `UPSTREAM_ERROR` or `QUOTA_EXCEEDED` error.

## Local Development

### Option 1: Cloudflare Wrangler Dev + Vite Frontend

1. Install dependencies:
   ```bash
   npm install
   ```

2. Create `.dev.vars` from `.dev.vars.example`:
   ```bash
   cp .dev.vars.example .dev.vars
   ```
   Edit `.dev.vars` and set your `GEMINI_API_KEY` (never commit `.dev.vars`):
   ```ini
   GEMINI_API_KEY="your-gemini-api-key"
   ALLOWED_ORIGIN="http://localhost:5173"
   ```

3. Start the Cloudflare Worker locally (with local R2 and Durable Objects emulation):
   ```bash
   npx wrangler dev
   ```

4. In a second terminal, run Vite pointing to the local Worker:
   ```bash
   VITE_API_BASE_URL="http://127.0.0.1:8787" npx vite --port 5173
   ```

### Option 2: Unified Local Dev Server (Port 3000)

Set `GEMINI_API_KEY` in your environment (or `.env`) and run:

```bash
npm run dev
```

This runs both the Vite frontend and the Hono `/api/*` routes together on `http://localhost:3000`.

### Running Tests & Type Checks

```bash
npm test
npm run lint
```

## Production Deployment (Cloudflare)

### 1. Create the R2 Bucket & 24-Hour Lifecycle Rule

```bash
npx wrangler r2 bucket create fieldedit-docs
npx wrangler r2 bucket lifecycle add fieldedit-docs --expire-days 1
```

Uploads (`uploads/<uuid>`) and rendered outputs (`results/<uuid>`) use random UUID keys and expire automatically after 24 hours.

### 2. Configure Secrets & Origin

Set your Gemini API key as an encrypted Worker secret (never in `wrangler.toml`, code, or frontend `VITE_` variables):

```bash
npx wrangler secret put GEMINI_API_KEY
```

Update `ALLOWED_ORIGIN` (and `routes` if using a custom API domain) in `wrangler.toml` to match your Cloudflare Pages frontend origin.

### 3. Deploy the Worker

```bash
npm run worker:deploy
```

### 4. Deploy the Frontend to Cloudflare Pages

Build the SPA with `VITE_API_BASE_URL` pointing to your deployed Worker URL and publish `dist/` to Cloudflare Pages:

```bash
VITE_API_BASE_URL="https://api.fieldedit.app" npm run build
npx wrangler pages deploy dist --project-name fieldedit-web
```

## API Reference

All API responses are JSON (`{ ok: true, ... }` or `{ ok: false, error: { code, message } }`), except successful `GET /api/result/:id` responses which stream `image/png`.

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/extract` | `POST` | Validates image (`jpeg`, `png`, `webp`, `heic`, ≤ 10 MB), stores original in R2, extracts structured fields and normalized `[x, y, w, h]` bounding boxes via `gemini-2.5-flash`. |
| `/api/apply` | `POST` | Loads original from R2 by `docId`, builds per-field replacement prompt (`inpaint` or `full`), renders edited image via `gemini-2.5-flash-image`, stores PNG in R2, returns `{ ok: true, image, resultId }`. |
| `/api/result/:id` | `GET` | Streams the generated PNG by UUID with `Content-Type: image/png` and immutable private cache headers. |

### Error Codes

- `PAYLOAD_TOO_LARGE` (413) — Request exceeds 10 MB limit.
- `UNSUPPORTED_MEDIA_TYPE` (415) — Image format is not JPEG, PNG, WebP, or HEIC.
- `CORRUPT_IMAGE` (400) — Image base64 or binary headers are malformed/unreadable.
- `VALIDATION_ERROR` (400) — Request JSON failed Zod schema validation.
- `ZERO_FIELDS_FOUND` (422) — No readable text fields were detected in the photo.
- `SAFETY_BLOCKED` (422) — Upstream model declined processing due to safety filters.
- `RATE_LIMITED` (429) — Per-IP hourly quota exceeded (20 extract / 10 apply per hour).
- `QUOTA_EXCEEDED` (429) — Gemini API quota exhausted.
- `UPSTREAM_TIMEOUT` (504) — Gemini call exceeded 30s timeout (`retryable: true`).
