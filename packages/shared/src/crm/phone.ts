import { normalizeDigits } from '../money/money';

/**
 * Normalizes a phone number to E.164 for duplicate detection. Jordanian formats are recognised:
 *   0791234567 · 791234567 · 00962791234567 · +962 79 123 4567 · ٠٧٩١٢٣٤٥٦٧  →  +962791234567
 * Other international numbers with a leading + or 00 are kept as E.164. Returns null when unusable.
 */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = normalizeDigits(String(input)).replace(/[\s().\-–]/g, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (!/^\+?\d+$/.test(s)) return null;
  if (s.startsWith('+')) {
    const digits = s.slice(1);
    if (digits.startsWith('9620')) return normalizePhone(`0${digits.slice(4)}`);
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (s.startsWith('962')) return normalizePhone(`+${s}`);
  if (s.startsWith('0') && s.length === 10) return `+962${s.slice(1)}`; // mobile 07XXXXXXXX
  if (s.startsWith('0') && s.length === 9) return `+962${s.slice(1)}`; // landline 06XXXXXXX
  if (s.length === 9 && s.startsWith('7')) return `+962${s}`;
  return null;
}

/** Masks a phone for users without `customers.view_contact` (keeps the last 3 digits). */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const d = phone.replace(/\D/g, '');
  return d.length <= 3 ? '•••' : `•••••${d.slice(-3)}`;
}
