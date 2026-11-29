import type { Database } from '@dj/db';
import { businessSettings } from '@dj/db';
import { memo } from './tx-cache';
import { SETTINGS, type SettingsMap, defaultSettings, isSettingKey } from '@dj/shared';

/** Stored settings merged over code defaults; invalid stored values fall back to the default. */
export function getSettings(db: Database): Promise<SettingsMap> {
  return memo(db, 'settings', () => loadSettings(db)); // once per request/transaction (Step 2)
}

async function loadSettings(db: Database): Promise<SettingsMap> {
  const out = defaultSettings() as Record<string, unknown>;
  const rows = await db.select().from(businessSettings);
  for (const r of rows) {
    if (!isSettingKey(r.key)) continue;
    const parsed = SETTINGS[r.key].schema.safeParse(r.value);
    if (parsed.success) out[r.key] = parsed.data;
  }
  return out as SettingsMap;
}
