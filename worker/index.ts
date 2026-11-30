import { createFieldEditApp } from './app';
import { createGeminiService } from './lib/gemini';
import { R2StorageAdapter } from './lib/storage';
import { DurableObjectRateLimiter, RateLimiterDO } from './rate-limiter-do';

export { RateLimiterDO };

export interface WorkerEnv {
  DOCS: R2Bucket;
  RATE_LIMITER: DurableObjectNamespace;
  GEMINI_API_KEY: string;
  ALLOWED_ORIGIN: string;
  PAGES_PROJECT_NAME?: string;
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const allowedOrigins = env.ALLOWED_ORIGIN
      ? env.ALLOWED_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
      : [];

    const app = createFieldEditApp({
      storage: new R2StorageAdapter(env.DOCS),
      rateLimiter: new DurableObjectRateLimiter(env.RATE_LIMITER),
      getGemini: () => createGeminiService(env.GEMINI_API_KEY),
      allowedOrigins,
    });

    return app.fetch(request, env, ctx);
  },
};
