/**
 * Decimal-safe money for JOD (3 decimals). Amounts are held as integer MINOR units (fils, 1 JOD = 1000 fils)
 * in a bigint. Never use JavaScript floating point for money. The database stores numeric(14,3).
 */

export const CURRENCY = 'JOD' as const;
export const MONEY_DECIMALS = 3;
const SCALE = 10n ** BigInt(MONEY_DECIMALS);

export type Fils = bigint;

const DECIMAL_RE = /^([+-])?(\d+)(?:\.(\d+))?$/;

/** Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) digits → ASCII, Arabic decimal/thousands separators → ASCII. */
export function normalizeDigits(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/[٬,\s]/g, '');
}

/**
 * Parse a decimal string ("12", "12.5", "-0.125", "١٢٫٥") into fils.
 * Throws on more than 3 decimals (no silent rounding of user input) or invalid input.
 */
export function parseMoney(input: string): Fils {
  const m = DECIMAL_RE.exec(normalizeDigits(input.trim()));
  if (!m) throw new RangeError(`Invalid money amount: "${input}"`);
  const [, sign, whole, frac = ''] = m;
  if (frac.length > MONEY_DECIMALS) throw new RangeError(`Too many decimals (max ${MONEY_DECIMALS}): "${input}"`);
  const value = BigInt(whole!) * SCALE + BigInt(frac.padEnd(MONEY_DECIMALS, '0') || '0');
  return sign === '-' ? -value : value;
}

/** Fils → canonical decimal string with exactly 3 decimals ("12.500"), as stored in numeric(14,3). */
export function toDecimalString(fils: Fils): string {
  const neg = fils < 0n;
  const abs = neg ? -fils : fils;
  const whole = abs / SCALE;
  const frac = (abs % SCALE).toString().padStart(MONEY_DECIMALS, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

/** Round half away from zero for integer division. */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new RangeError('Division by zero');
  const neg = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const q = (n * 2n + d) / (2n * d);
  return neg ? -q : q;
}

/** amount × (numerator / denominator), rounded half-up to the fils. */
export function mulRatio(amount: Fils, numerator: bigint, denominator: bigint): Fils {
  return divRoundHalfUp(amount * numerator, denominator);
}

/**
 * Percentage given as a decimal string ("16", "7.5") applied to an amount, rounded half-up.
 * Percentages support up to 4 decimals.
 */
export function percentOf(amount: Fils, percent: string): Fils {
  const m = DECIMAL_RE.exec(normalizeDigits(percent.trim()));
  if (!m) throw new RangeError(`Invalid percentage: "${percent}"`);
  const [, sign, whole, frac = ''] = m;
  if (frac.length > 4) throw new RangeError('Percentage supports at most 4 decimals');
  const scaled = BigInt(whole!) * 10000n + BigInt(frac.padEnd(4, '0') || '0');
  return mulRatio(amount, sign === '-' ? -scaled : scaled, 100n * 10000n);
}

export function sumMoney(values: Iterable<Fils>): Fils {
  let total = 0n;
  for (const v of values) total += v;
  return total;
}

export interface FormatMoneyOptions {
  /** UI locale: 'ar' or 'en'. */
  locale: 'ar' | 'en';
  /** Use Latin digits (0-9) even in Arabic. Default true (configurable business setting). */
  latinDigits?: boolean;
  /** Show currency symbol/code. Default true. */
  withCurrency?: boolean;
}

export function intlLocale(locale: 'ar' | 'en', latinDigits = true): string {
  const base = locale === 'ar' ? 'ar-JO' : 'en-JO';
  return latinDigits ? `${base}-u-nu-latn` : base;
}

export function formatMoney(fils: Fils, opts: FormatMoneyOptions): string {
  const fmt = new Intl.NumberFormat(intlLocale(opts.locale, opts.latinDigits ?? true), {
    style: opts.withCurrency === false ? 'decimal' : 'currency',
    currency: CURRENCY,
    minimumFractionDigits: MONEY_DECIMALS,
    maximumFractionDigits: MONEY_DECIMALS,
  });
  // Intl accepts exact decimal strings (no float conversion).
  return fmt.format(toDecimalString(fils) as unknown as number);
}
