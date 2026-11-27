import { createNeonDatabase, isDeniedEndpoint } from '@dj/db';
import { createApp } from './app';
import type { Env } from './env';

const app = createApp({
  getDb: (env: Env) => {
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL secret is not configured');
    // Incident guard: a non-production Worker (wrangler dev, staging) must never reach a production endpoint.
    if (env.APP_ENV !== 'production' && isDeniedEndpoint(env.DATABASE_URL)) {
      throw new Error('Refusing to connect: non-production Worker configured with a production database endpoint');
    }
    return createNeonDatabase(env.DATABASE_URL);
  },
});

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => app.fetch(request, env, ctx),
} satisfies ExportedHandler<Env>;
