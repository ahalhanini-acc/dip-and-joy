import type { Database } from '@dj/db';
import { Hono } from 'hono';
import type { AppEnv, Env } from './env';
import { ApiError, redact } from './lib/errors';
import { csrfGuard, requestMeta, securityHeaders } from './middleware/security';
import { registerAuditRoutes } from './routes/audit';
import { registerAuthRoutes } from './routes/auth';
import { registerCrmRoutes } from './routes/crm';
import { registerOrderRoutes } from './routes/orders';
import { registerCatalogRoutes } from './routes/catalog';
import { registerQuotationRoutes } from './routes/quotations';
import { registerPurchasingRoutes } from './routes/purchasing';
import { registerInventoryRoutes } from './routes/inventory';
import { registerEventRoutes } from './routes/events';
import { registerRoleRoutes } from './routes/roles';
import { registerSettingsRoutes } from './routes/settings';
import { registerSystemRoutes } from './routes/system';
import { registerUserRoutes } from './routes/users';

export interface AppDeps {
  /** Returns a database handle for this request and a function to release it. */
  getDb: (env: Env) => { db: Database; close: () => Promise<void> };
}

/** Postgres errors raised by our integrity triggers/constraints → stable API codes. */
function mapDatabaseError(err: unknown): ApiError | null {
  const e = err as { code?: string; cause?: { code?: string } };
  const code = e?.code ?? e?.cause?.code;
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
  registerCatalogRoutes(app);
  registerQuotationRoutes(app);
  registerPurchasingRoutes(app);
  registerInventoryRoutes(app);
  registerEventRoutes(app);

  app.notFound((c) => c.json({ error: { code: 'NOT_FOUND' } }, 404));

  app.onError((err, c) => {
    const apiErr = err instanceof ApiError ? err : mapDatabaseError(err);
    if (apiErr) {
      return c.json({ error: { code: apiErr.code, ...(apiErr.details !== undefined ? { details: apiErr.details } : {}) } }, apiErr.status);
    }
    // Log only a redacted message — never request bodies, passwords, tokens or connection strings.
    console.error('Unhandled error:', redact(err instanceof Error ? `${err.name}: ${err.message}` : String(err)));
    return c.json({ error: { code: 'INTERNAL_ERROR' } }, 500);
  });

  return app;
}
