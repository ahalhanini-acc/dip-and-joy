import { cn } from '@/lib/utils';

/**
 * TEMPORARY wordmark until the official DIP & JOY logo is supplied (Section 6).
 * The brand name is set in Fraunces Italic (variable, optical sizing) — the only place Fraunces is used.
 */
export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-berry', className)} dir="ltr">
      <LogoMark className="size-8 shrink-0" />
      {!compact && <span className="font-brand text-xl font-semibold tracking-tight">DIP &amp; JOY</span>}
    </span>
  );
}

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden focusable="false">
      <rect width="64" height="64" rx="16" fill="#8E2C48" />
      <path d="M12 18h40v10c0 3-2 5-4 5s-4-2-4-5v8c0 3-2 5-4 5s-4-2-4-5v-4c0 3-2 5-4 5s-4-2-4-5v10c0 3-2 5-4 5s-4-2-4-5V18Z" fill="#FBF6EF" />
      <circle cx="46" cy="46" r="5" fill="#A9BB8E" />
    </svg>
  );
}
