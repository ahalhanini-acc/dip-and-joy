import { formatDate, formatDateTime, formatMoney, formatTime, intlLocale } from '@dj/shared';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from './auth';

/** Locale-aware formatters bound to the current language and business settings (Asia/Amman, JOD 3dp). */
export function useFormat() {
  const { i18n } = useTranslation();
  const { me } = useAuth();
  const locale = (i18n.language === 'en' ? 'en' : 'ar') as 'ar' | 'en';
  const latinDigits = me?.settings.latinDigits ?? true;
  const timeZone = me?.settings.timezone ?? 'Asia/Amman';
  const dateTime = useCallback((v: string | Date | null | undefined) => (v ? formatDateTime(v, { locale, latinDigits, timeZone }) : '—'), [locale, latinDigits, timeZone]);
  const date = useCallback((v: string | Date | null | undefined) => (v ? formatDate(v, { locale, latinDigits, timeZone }) : '—'), [locale, latinDigits, timeZone]);
  const time = useCallback((v: string | Date | null | undefined) => (v ? formatTime(v, { locale, latinDigits, timeZone }) : '—'), [locale, latinDigits, timeZone]);
  const number = useCallback((n: number) => new Intl.NumberFormat(intlLocale(locale, latinDigits)).format(n), [locale, latinDigits]);
  const money = useCallback((fils: bigint) => formatMoney(fils, { locale, latinDigits }), [locale, latinDigits]);
  return { locale, dateTime, date, time, number, money, timeZone };
}

/** Pick the localized name field of a bilingual record. */
export function useLocalized() {
  const { i18n } = useTranslation();
  return useCallback(<T extends { nameAr: string; nameEn: string }>(r: T) => (i18n.language === 'en' ? r.nameEn : r.nameAr), [i18n.language]);
}

/** Shorten a user agent into something readable. */
export function describeDevice(ua: string | null): string {
  if (!ua) return '—';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}
