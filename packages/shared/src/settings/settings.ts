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
  readonly group: 'company' | 'localization' | 'security' | 'booking' | 'pricing' | 'inventory' | 'finance' | 'engagement';
  /** Changing this setting ALSO needs this permission key (checked server-side, on top of settings.edit). */
  readonly requires?: string;
}

const def = <T extends z.ZodType>(d: SettingDef<T>) => d;

/** Non-negative JOD amount with up to 3 decimals, stored as a string (never a float). */
const MONEY_SETTING_RE = /^\d{1,7}(\.\d{1,3})?$/;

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
  'pricing.max_discount_percent': def({ group: 'pricing', schema: z.number().min(0).max(100), default: 10 }),
  'pricing.min_margin_percent': def({ group: 'pricing', schema: z.number().min(0).max(99), default: 20 }),
  'pricing.default_target_margin_percent': def({ group: 'pricing', schema: z.number().min(0).max(99), default: 40 }),
  'pricing.default_deposit_percent': def({ group: 'pricing', schema: z.number().min(0).max(100), default: 0 }),
  'pricing.labour_hour_cost': def({ group: 'pricing', schema: z.string().regex(MONEY_SETTING_RE), default: '0' }),
  'pricing.transport_cost_per_trip': def({ group: 'pricing', schema: z.string().regex(MONEY_SETTING_RE), default: '0' }),
  'pricing.minimum_booking_value': def({ group: 'pricing', schema: z.string().regex(MONEY_SETTING_RE), default: '0' }),
  'quotation.validity_days': def({ group: 'pricing', schema: z.number().int().min(1).max(90), default: 7 }),
  'quotation.terms_ar': def({ group: 'pricing', schema: z.string().max(4000), default: '' }),
  'quotation.terms_en': def({ group: 'pricing', schema: z.string().max(4000), default: '' }),
  'inventory.expiry_alert_days': def({ group: 'inventory', schema: z.number().int().min(0).max(365), default: 7 }),
  'finance.invoice_due_days': def({ group: 'finance', schema: z.number().int().min(0).max(365), default: 14 }),
  'finance.invoice_prefix': def({ group: 'finance', schema: z.string().trim().regex(/^[A-Z]{2,6}$/), default: 'INV' }),
  'engagement.feedback_link_days': def({ group: 'engagement', schema: z.number().int().min(1).max(90), default: 14 }),
  'engagement.public_quote_requests_per_hour': def({ group: 'engagement', schema: z.number().int().min(1).max(100), default: 5 }),
  'engagement.reminder_hours_before_event': def({ group: 'engagement', schema: z.number().int().min(1).max(168), default: 24 }),
  // Automatic customer WhatsApp messages (daily operations). OFF by default: the owner switches them on. Only customers
  // with recorded WhatsApp consent ever receive them, and only when a WhatsApp provider is configured.
  'engagement.auto_reminder_enabled': def({ group: 'engagement', schema: z.boolean(), default: false, requires: 'notifications.auto_messages.configure' }),
  'engagement.auto_reminder_text': def({ group: 'engagement', schema: z.string().trim().min(1).max(1000), default: 'مرحبا {{customer_name}} 🌸 بنذكّرك إنو مناسبتك مع DIP & JOY بكرة {{event_date}} الساعة {{event_time}}. لأي استفسار ردّ على هالرسالة.', requires: 'notifications.auto_messages.configure' }),
  'engagement.auto_feedback_enabled': def({ group: 'engagement', schema: z.boolean(), default: false, requires: 'notifications.auto_messages.configure' }),
  'engagement.auto_feedback_hours_after': def({ group: 'engagement', schema: z.number().int().min(1).max(72), default: 3, requires: 'notifications.auto_messages.configure' }),
  'engagement.auto_feedback_text': def({ group: 'engagement', schema: z.string().trim().min(1).max(1000).refine((v) => v.includes('{{feedback_link}}')), default: 'شكراً {{customer_name}} إنك اخترت DIP & JOY 💕 رأيك بهمّنا كثير، قيّم تجربتك من هون: {{feedback_link}}', requires: 'notifications.auto_messages.configure' }),
  'engagement.auto_messages_send_hour': def({ group: 'engagement', schema: z.number().int().min(7).max(20), default: 10, requires: 'notifications.auto_messages.configure' }),
  'engagement.public_app_url': def({ group: 'engagement', schema: z.union([z.literal(''), z.url({ protocol: /^https$/ })]), default: '', requires: 'notifications.auto_messages.configure' }),
  'security.mfa_required_for_managers': def({ group: 'security', schema: z.boolean(), default: true }),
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
