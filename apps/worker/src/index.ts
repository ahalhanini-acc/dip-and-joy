import { createNeonDatabase, isDeniedEndpoint } from '@dj/db';
import { createApp } from './app';
import { r2Store } from './lib/files';
import { runScheduledJobs } from './lib/jobs';
import { cloudApiProvider } from './lib/whatsapp';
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
  getWhatsApp: (env: Env) => (env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID ? cloudApiProvider(env.WHATSAPP_TOKEN, env.WHATSAPP_PHONE_NUMBER_ID) : null),
  getMfaKey: (env: Env) => env.MFA_ENCRYPTION_KEY ?? null,
  getFiles: (env: Env) => (env.SENSITIVE_FILES && env.FILE_SIGNING_KEY ? { store: r2Store(env.SENSITIVE_FILES), signingKey: env.FILE_SIGNING_KEY } : null),
});

function dbFor(env: Env) {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL secret is not configured');
  if (env.APP_ENV !== 'production' && isDeniedEndpoint(env.DATABASE_URL)) throw new Error('Refusing to connect: non-production Worker configured with a production database endpoint');
  return createNeonDatabase(env.DATABASE_URL);
}

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => app.fetch(request, env, ctx),
  /** Cron trigger: hold expiry, recurring tasks, reminders (idempotent). */
  scheduled: (_event: ScheduledController, env: Env, ctx: ExecutionContext) => {
    const { db, close } = dbFor(env);
    ctx.waitUntil(runScheduledJobs(db).finally(close));
  },
} satisfies ExportedHandler<Env>;
