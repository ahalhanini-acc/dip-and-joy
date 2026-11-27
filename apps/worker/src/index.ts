import { createNeonDatabase } from '@dj/db';
import { createApp } from './app';
import type { Env } from './env';

const app = createApp({
  getDb: (env: Env) => {
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL secret is not configured');
    return createNeonDatabase(env.DATABASE_URL);
  },
});

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => app.fetch(request, env, ctx),
} satisfies ExportedHandler<Env>;
