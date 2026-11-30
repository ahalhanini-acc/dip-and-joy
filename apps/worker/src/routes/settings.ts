import { businessSettings } from '@dj/db';
import { SETTINGS, SETTING_KEYS, hasPermission, isSettingKey, type PermissionKey } from '@dj/shared';
import { sql } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, forbidden, parseJson } from '../lib/errors';
import { perm, route } from '../lib/registry';
import { getSettings } from '../lib/settings';
import { forget } from '../lib/tx-cache';

/** Extra keys some settings require (SETTINGS[key].requires). Any other value fails closed. */
const SETTING_EXTRA_KEYS: ReadonlySet<PermissionKey> = new Set<PermissionKey>(['notifications.auto_messages.configure']);

const patchSchema = z.object({ values: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(500) });

export function registerSettingsRoutes(app: Hono<AppEnv>) {
  route(app, 'GET', '/api/settings', perm('settings.view'), async (c) => {
    const values = await getSettings(c.get('db'));
    return c.json({
      items: SETTING_KEYS.map((key) => ({ key, group: SETTINGS[key].group, readOnly: !!(SETTINGS[key] as { readOnly?: boolean }).readOnly, requires: (SETTINGS[key] as { requires?: string }).requires ?? null, value: values[key] })),
    });
  });

  route(app, 'PATCH', '/api/settings', perm('settings.edit'), async (c) => {
    const db = c.get('db');
    const { values, reason } = await parseJson(c, patchSchema);
    const current = await getSettings(db);
    const changes: { key: string; before: unknown; after: unknown }[] = [];
    for (const [key, raw] of Object.entries(values)) {
      if (!isSettingKey(key)) throw new ApiError(400, 'UNKNOWN_SETTING', { key });
      const def = SETTINGS[key] as (typeof SETTINGS)[typeof key] & { readOnly?: boolean };
      if (def.readOnly) throw new ApiError(400, 'SETTING_READ_ONLY', { key });
      const requires = (def as { requires?: string }).requires;
      if (requires && (!SETTING_EXTRA_KEYS.has(requires as PermissionKey) || !hasPermission(c.get('auth').actor, requires))) throw forbidden('FORBIDDEN', { permission: requires });
      const parsed = def.schema.safeParse(raw);
      if (!parsed.success) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: key, code: parsed.error.issues[0]?.code ?? 'invalid' }]);
      if (JSON.stringify(parsed.data) !== JSON.stringify(current[key])) changes.push({ key, before: current[key], after: parsed.data });
    }
    if (!changes.length) return c.json({ ok: true, changed: [] });
    const actorId = c.get('auth').user.id;
    await db.transaction(async (tx) => {
      for (const ch of changes) {
        await tx
          .insert(businessSettings)
          .values({ key: ch.key, value: ch.after, updatedBy: actorId })
          .onConflictDoUpdate({ target: businessSettings.key, set: { value: sql`excluded.value`, updatedBy: actorId, updatedAt: new Date() } });
      }
      await audit(
        c,
        {
          action: 'settings.updated',
          entityType: 'settings',
          summary: reason,
          before: Object.fromEntries(changes.map((x) => [x.key, x.before])),
          after: Object.fromEntries(changes.map((x) => [x.key, x.after])),
        },
        tx,
      );
    });
    forget(db, 'settings'); // later reads in this request see the new values
    return c.json({ ok: true, changed: changes.map((x) => x.key) });
  });
}
