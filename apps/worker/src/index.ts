import { checkWorkerDatabaseTarget, createNeonDatabase } from '@dj/db';
import { createApp } from './app';
import { DEPLOY_ENV } from './build-env';
import { r2Store } from './lib/files';
import { runScheduledJobs } from './lib/jobs';
import { cloudApiProvider } from './lib/whatsapp';
import type { Env } from './env';

/**
 * Incident guard (2026-11-27; DJ-AUDIT-0001/0002). Checked BEFORE any connection is created, for every request and
 * every cron run. Decisions are cached per isolate and per (url, pin, APP_ENV).
 */
const decisions = new Map<string, Promise<Awaited<ReturnType<typeof checkWorkerDatabaseTarget>>>>();
function targetDecision(env: Env) {
  const k = `${env.APP_ENV}|${env.DEV_DB_FINGERPRINT ?? ''}|${env.DATABASE_URL ?? ''}`;
  let d = decisions.get(k);
  if (!d) {
    d = checkWorkerDatabaseTarget({ deployEnv: DEPLOY_ENV, appEnv: env.APP_ENV, url: env.DATABASE_URL, pinnedFingerprint: env.DEV_DB_FINGERPRINT });
    decisions.set(k, d);
  }
  return d;
}

const refused = () => new Response(JSON.stringify({ error: { code: 'DATABASE_TARGET_REFUSED' } }), { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const app = createApp({
  // Only reachable after targetDecision() allowed this env (see fetch/scheduled below).
  getDb: (env: Env) => createNeonDatabase(env.DATABASE_URL),
  getWhatsApp: (env: Env) => (env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID ? cloudApiProvider(env.WHATSAPP_TOKEN, env.WHATSAPP_PHONE_NUMBER_ID) : null),
  getMfaKey: (env: Env) => env.MFA_ENCRYPTION_KEY ?? null,
  isProductionBuild: () => DEPLOY_ENV === 'production',
  getFiles: (env: Env) => (env.SENSITIVE_FILES && env.FILE_SIGNING_KEY ? { store: r2Store(env.SENSITIVE_FILES), signingKey: env.FILE_SIGNING_KEY } : null),
});

export default {
  fetch: async (request: Request, env: Env, ctx: ExecutionContext) => {
    const d = await targetDecision(env);
    if (!d.ok) {
      console.error(`DATABASE_TARGET_REFUSED: ${d.reason}`); // reason never contains the URL
      return refused();
    }
    return app.fetch(request, env, ctx);
  },
  /** Cron trigger: hold expiry, recurring tasks, reminders (idempotent). */
  scheduled: async (_event: ScheduledController, env: Env, ctx: ExecutionContext) => {
    const d = await targetDecision(env);
    if (!d.ok) throw new Error(`DATABASE_TARGET_REFUSED: ${d.reason}`);
    const { db, close } = createNeonDatabase(env.DATABASE_URL);
    ctx.waitUntil(runScheduledJobs(db).finally(close));
  },
} satisfies ExportedHandler<Env>;
