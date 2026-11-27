import { z } from 'zod';
import { DEFAULT_TIMEZONE } from '../datetime/datetime';

/**
 * Business settings registry (Section 34). Each setting has a validated schema and a default.
 * Values live in the `business_settings` table; changes are audited. `readOnly` settings are
 * fixed by system design (changing them would break stored data) and cannot be edited via the API.
 */
interface SettingDef<T extends z.ZodType> {
  readonly schema: T;
  readonly default: z.infer<T>;
  readonly readOnly?: boolean;
  readonly group: 'company' | 'localization' | 'security' | 'booking';
}

const def = <T extends z.ZodType>(d: SettingDef<T>) => d;

export const SETTINGS = {
  'company.name_ar': def({ group: 'company', schema: z.string().trim().min(1).max(120), default: 'DIP & JOY' }),
  'company.name_en': def({ group: 'company', schema: z.string().trim().min(1).max(120), default: 'DIP & JOY' }),
  'company.phone': def({ group: 'company', schema: z.string().trim().max(32), default: '' }),
  'company.email': def({ group: 'company', schema: z.union([z.literal(''), z.email()]), default: '' }),
  'company.address_ar': def({ group: 'company', schema: z.string().trim().max(500), default: '' }),
  'company.address_en': def({ group: 'company', schema: z.string().trim().max(500), default: '' }),
  'localization.default_locale': def({ group: 'localization', schema: z.enum(['ar', 'en']), default: 'ar' }),
  'localization.latin_digits': def({ group: 'localization', schema: z.boolean(), default: true }),
  'localization.timezone': def({ group: 'localization', schema: z.literal(DEFAULT_TIMEZONE), default: DEFAULT_TIMEZONE, readOnly: true }),
  'localization.currency': def({ group: 'localization', schema: z.literal('JOD'), default: 'JOD', readOnly: true }),
  'localization.currency_decimals': def({ group: 'localization', schema: z.literal(3), default: 3, readOnly: true }),
  'booking.hold_minutes': def({ group: 'booking', schema: z.number().int().min(15).max(60 * 24 * 14), default: 1440 }),
  'booking.default_travel_minutes': def({ group: 'booking', schema: z.number().int().min(0).max(600), default: 60 }),
  'booking.extra_buffer_minutes': def({ group: 'booking', schema: z.number().int().min(0).max(600), default: 30 }),
  'security.session_idle_minutes': def({ group: 'security', schema: z.number().int().min(15).max(60 * 24 * 7), default: 720 }),
  'security.session_absolute_hours': def({ group: 'security', schema: z.number().int().min(1).max(24 * 30), default: 168 }),
  'security.login_max_failures': def({ group: 'security', schema: z.number().int().min(3).max(20), default: 5 }),
  'security.login_lockout_minutes': def({ group: 'security', schema: z.number().int().min(1).max(24 * 60), default: 15 }),
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS)[K]['schema']>;
export type SettingsMap = { [K in SettingKey]: SettingValue<K> };

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export function isSettingKey(k: string): k is SettingKey {
  return Object.prototype.hasOwnProperty.call(SETTINGS, k);
}

export function defaultSettings(): SettingsMap {
  return Object.fromEntries(SETTING_KEYS.map((k) => [k, SETTINGS[k].default])) as SettingsMap;
}
