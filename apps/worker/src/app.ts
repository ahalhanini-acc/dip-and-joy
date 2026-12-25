import type { Database } from '@dj/db';
import { Hono } from 'hono';
import type { AppEnv, Env } from './env';
import type { FilesDeps } from './lib/files';
import type { WhatsAppProvider } from './lib/whatsapp';
import type { RetryQueue } from './lib/whatsapp-delivery';
import { ApiError } from './lib/errors';
import { newRef, reporterFor } from './lib/error-reporter';
import { csrfGuard, requestMeta, securityHeaders } from './middleware/security';
import { registerAuditRoutes } from './routes/audit';
import { registerAuthRoutes } from './routes/auth';
import { registerCrmRoutes } from './routes/crm';
import { registerDailyOpsRoutes } from './routes/daily-ops';
import { registerOrderRoutes } from './routes/orders';
import { registerCatalogRoutes } from './routes/catalog';
import { registerQuotationRoutes } from './routes/quotations';
import { registerPurchasingRoutes } from './routes/purchasing';
import { registerInventoryRoutes } from './routes/inventory';
import { registerEventRoutes } from './routes/events';
import { registerAccountingRoutes } from './routes/accounting';
import { registerBillingRoutes } from './routes/billing';
import { registerStatementRoutes } from './routes/statements';
import { registerEngagementRoutes } from './routes/engagement';
import { registerHrRoutes } from './routes/hr';
import { registerPublicRoutes } from './routes/public';
import { registerReportRoutes } from './routes/reports';
import { registerOperationsRoutes } from './routes/operations';
import { registerRoleRoutes } from './routes/roles';
import { registerSettingsRoutes } from './routes/settings';
import { registerSystemRoutes } from './routes/system';
import { registerUserRoutes } from './routes/users';

export interface AppDeps {
  /** Returns a database handle for this request and a function to release it. */
  getDb: (env: Env) => { db: Database; close: () => Promise<void> };
  /** Sensitive document storage + link signing key; null when not configured. */
  getFiles?: (env: Env) => FilesDeps | null;
  /** Messaging provider; null = unconfigured (never claims a message was sent). */
  getWhatsApp?: (env: Env) => WhatsAppProvider | null;
  /** Retry queue for failed WhatsApp sends; null = the scheduled job retries instead. */
  getWhatsAppQueue?: (env: Env) => RetryQueue | null;
  /** Server secret for two-step verification; null = MFA unavailable. */
  getMfaKey?: (env: Env) => string | null;
  /** True only for a production BUILD (compile-time, not APP_ENV). Missing MFA secret then fails closed. */
  isProductionBuild?: (env: Env) => boolean;
}

/** Postgres errors raised by our integrity triggers/constraints → stable API codes. */
function mapDatabaseError(err: unknown): ApiError | null {
  const e = err as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = e?.code ?? e?.cause?.code;
  const msg = `${e?.message ?? ''} ${e?.cause?.message ?? ''}`;
  if (msg.includes('DJ_PERIOD_CLOSED') || msg.includes('DJ_DATE_OUTSIDE_PERIOD')) return new ApiError(409, 'PERIOD_CLOSED');
  if (msg.includes('DJ_UNBALANCED')) return new ApiError(409, 'ENTRY_UNBALANCED');
  if (msg.includes('DJ_IMMUTABLE')) return new ApiError(409, 'RECORD_LOCKED');
  if (code === '23505') return new ApiError(409, 'CONFLICT');
  if (code === '23P01') return new ApiError(409, 'RESOURCE_CONFLICT');
  if (code === '23503' || code === '23514' || code === '23001') return new ApiError(409, 'CONFLICT');
  return null;
}

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();

  app.use('/api/*', securityHeaders);
  app.use('/api/*', requestMeta);
  app.use('/api/*', csrfGuard);
  app.use('/api/*', async (c, next) => {
    const { db, close } = deps.getDb(c.env);
    c.set('db', db);
    c.set('files', deps.getFiles?.(c.env) ?? null);
    c.set('whatsapp', deps.getWhatsApp?.(c.env) ?? null);
    c.set('whatsappQueue', deps.getWhatsAppQueue?.(c.env) ?? null);
    c.set('mfaKey', deps.getMfaKey?.(c.env) ?? null);
    c.set('mfaFailClosed', !c.get('mfaKey') && (deps.isProductionBuild?.(c.env) ?? false));
    try {
      await next();
    } finally {
      const p = close();
      try {
        c.executionCtx.waitUntil(p);
      } catch {
        await p;
      }
    }
  });

  registerSystemRoutes(app);
  registerAuthRoutes(app);
  registerUserRoutes(app);
  registerRoleRoutes(app);
  registerAuditRoutes(app);
  registerSettingsRoutes(app);
  registerCrmRoutes(app);
  registerOrderRoutes(app);
  registerDailyOpsRoutes(app);
  registerCatalogRoutes(app);
  registerQuotationRoutes(app);
  registerPurchasingRoutes(app);
  registerInventoryRoutes(app);
  registerEventRoutes(app);
  registerBillingRoutes(app);
  registerAccountingRoutes(app);
  registerStatementRoutes(app);
  registerHrRoutes(app);
  registerOperationsRoutes(app);
  registerPublicRoutes(app);
  registerEngagementRoutes(app);
  registerReportRoutes(app);

  app.notFound((c) => c.json({ error: { code: 'NOT_FOUND' } }, 404));

  app.onError((err, c) => {
    const apiErr = err instanceof ApiError ? err : mapDatabaseError(err);
    if (apiErr) {
      return c.json({ error: { code: apiErr.code, ...(apiErr.details !== undefined ? { details: apiErr.details } : {}) } }, apiErr.status);
    }
    // Error monitoring: one scrubbed JSON log line (+ optional alert webhook). Never request bodies, passwords,
    // tokens or connection strings. The client gets only a reference id to quote to support.
    const ref = newRef();
    const p = reporterFor(c.env ?? {}).report({ source: 'http', error: err, method: c.req.method, path: c.req.path, ref });
    try {
      c.executionCtx.waitUntil(p);
    } catch {
      void p;
    }
    return c.json({ error: { code: 'INTERNAL_ERROR', ref } }, 500);
  });

  return app;
}
