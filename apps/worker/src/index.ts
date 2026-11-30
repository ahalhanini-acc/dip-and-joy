import { checkWorkerDatabaseTarget, createNeonDatabase } from '@dj/db';
import { createApp } from './app';
import { reporterFor } from './lib/error-reporter';
import { DEPLOY_ENV } from './build-env';
import { r2Store } from './lib/files';
import { runScheduledJobs } from './lib/jobs';
import { cloudApiProvider } from './lib/whatsapp';
import { handleDeliveryBatch } from './lib/whatsapp-delivery';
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

const whatsApp = (env: Env) => (env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID ? cloudApiProvider(env.WHATSAPP_TOKEN, env.WHATSAPP_PHONE_NUMBER_ID) : null);

const app = createApp({
  // Only reachable after targetDecision() allowed this env (see fetch/scheduled below).
  getDb: (env: Env) => createNeonDatabase(env.DATABASE_URL),
  getWhatsApp: whatsApp,
  getWhatsAppQueue: (env: Env) => env.WHATSAPP_QUEUE ?? null,
  getMfaKey: (env: Env) => env.MFA_ENCRYPTION_KEY ?? null,
  isProductionBuild: () => DEPLOY_ENV === 'production',
  getFiles: (env: Env) => (env.SENSITIVE_FILES && env.FILE_SIGNING_KEY ? { store: r2Store(env.SENSITIVE_FILES), signingKey: env.FILE_SIGNING_KEY } : null),
});

export default {
  fetch: async (request: Request, env: Env, ctx: ExecutionContext) => {
    const d = await targetDecision(env);
    if (!d.ok) {
      // reason never contains the URL; reported (and alerted) because it means a misconfigured deployment.
      ctx.waitUntil(reporterFor(env).report({ source: 'guard', error: new Error(`DATABASE_TARGET_REFUSED: ${d.reason}`) }));
      return refused();
    }
    return app.fetch(request, env, ctx);
  },
  /** Cron trigger: hold expiry, recurring tasks, reminders (idempotent). */
  scheduled: async (_event: ScheduledController, env: Env, ctx: ExecutionContext) => {
    const d = await targetDecision(env);
    if (!d.ok) {
      await reporterFor(env).report({ source: 'guard', error: new Error(`DATABASE_TARGET_REFUSED: ${d.reason}`) });
      throw new Error(`DATABASE_TARGET_REFUSED: ${d.reason}`);
    }
    const { db, close } = createNeonDatabase(env.DATABASE_URL);
    ctx.waitUntil(
      runScheduledJobs(db, new Date(), { whatsapp: whatsApp(env), queue: env.WHATSAPP_QUEUE ?? null })
        .catch(async (err) => {
          await reporterFor(env).report({ source: 'cron', error: err });
          throw err; // still marks the cron run as failed in Cloudflare
        })
        .finally(close),
    );
  },
  /**
   * WhatsApp retry queue and its dead-letter queue (DJ-AUDIT-0016). Same database guard as every request. An exception
   * leaves the message to the queue's own retries; after max_retries it moves to the dead-letter queue.
   */
  queue: async (batch: MessageBatch, env: Env) => {
    const d = await targetDecision(env);
    if (!d.ok) {
      await reporterFor(env).report({ source: 'guard', error: new Error(`DATABASE_TARGET_REFUSED: ${d.reason}`) });
      throw new Error(`DATABASE_TARGET_REFUSED: ${d.reason}`);
    }
    const { db, close } = createNeonDatabase(env.DATABASE_URL);
    try {
      await handleDeliveryBatch(db, whatsApp(env), batch, { queue: env.WHATSAPP_QUEUE ?? null });
    } catch (err) {
      await reporterFor(env).report({ source: 'queue', error: err });
      throw err; // the queue redelivers and finally dead-letters
    } finally {
      await close();
    }
  },
} satisfies ExportedHandler<Env>;
