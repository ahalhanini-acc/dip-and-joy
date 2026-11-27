import { AlertTriangle, Info, Inbox } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { errorCode } from '@/lib/api';
import { Button } from './button';

export function Alert({ tone = 'info', title, children, className }: { tone?: 'info' | 'warning' | 'danger'; title?: ReactNode; children?: ReactNode; className?: string }) {
  const Icon = tone === 'info' ? Info : AlertTriangle;
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn(
        'flex gap-3 rounded-md border p-3 text-sm',
        tone === 'info' && 'border-rose bg-rose/40 text-berry-dark',
        tone === 'warning' && 'border-wood-light/50 bg-warning-soft text-wood-dark',
        tone === 'danger' && 'border-danger/30 bg-danger-soft text-danger',
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="flex flex-col gap-0.5">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div>{children}</div>}
      </div>
    </div>
  );
}

/** Translated error from an API failure — never a raw message. */
export function ErrorAlert({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation();
  const code = errorCode(error);
  return (
    <Alert tone="danger">
      <div className="flex flex-wrap items-center gap-3">
        <span>{t(`errors.${code}`, { defaultValue: t('errors.generic') })}</span>
        {onRetry && (
          <Button size="sm" variant="outline" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        )}
      </div>
    </Alert>
  );
}

export function EmptyState({ title, body, action, icon }: { title: string; body?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <div className="mb-1 rounded-full bg-rose/50 p-3 text-berry">{icon ?? <Inbox className="size-6" aria-hidden />}</div>
      <p className="font-semibold text-heading">{title}</p>
      {body && <p className="max-w-md text-sm text-muted-foreground">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-muted', className)} aria-hidden />;
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2 p-4" role="status" aria-label={t('common.loading')}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}
