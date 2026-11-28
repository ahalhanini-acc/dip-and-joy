import { cn } from '@/lib/utils';

/**
 * Official DIP & JOY logo pack (apps/web/public/brand, see README.md there).
 * The files are used exactly as supplied — never redrawn, recolored or cropped; size them by height only.
 *  - horizontal: small cart + wordmark with drip (sidebar, top bar, website header)
 *  - primary:    full cart logo (login, quotation/invoice documents)
 *  - wordmark:   "Dip & Joy" with drip only (narrow spaces, document footers)
 *  - mark:       square app icon (collapsed sidebar, where a wide logo cannot fit)
 * Use `onDark` on berry/dark backgrounds (the app icon already carries its own berry background).
 */
export type LogoVariant = 'horizontal' | 'primary' | 'wordmark' | 'mark';

export function logoSrc(variant: LogoVariant, onDark = false): string {
  if (variant === 'mark') return '/brand/app-icons/favicon.svg';
  return `/brand/svg/logo-${variant}${onDark ? '-on-dark' : ''}.svg`;
}

const DEFAULT_SIZE: Record<LogoVariant, string> = {
  horizontal: 'h-12',
  primary: 'h-24',
  wordmark: 'h-8',
  mark: 'size-9',
};

export function Logo({ variant = 'horizontal', onDark = false, className }: { variant?: LogoVariant; onDark?: boolean; className?: string }) {
  return (
    <img
      src={logoSrc(variant, onDark)}
      alt="DIP & JOY"
      draggable={false}
      decoding="async"
      className={cn('block w-auto max-w-full shrink-0 select-none object-contain', DEFAULT_SIZE[variant], className)}
      data-testid={`logo-${variant}${onDark ? '-on-dark' : ''}`}
    />
  );
}
