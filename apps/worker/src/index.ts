import { createNeonDatabase, isDeniedEndpoint } from '@dj/db';
import { createApp } from './app';
import { r2Store } from './lib/files';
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
  getFiles: (env: Env) => (env.SENSITIVE_FILES && env.FILE_SIGNING_KEY ? { store: r2Store(env.SENSITIVE_FILES), signingKey: env.FILE_SIGNING_KEY } : null),
});

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => app.fetch(request, env, ctx),
} satisfies ExportedHandler<Env>;
