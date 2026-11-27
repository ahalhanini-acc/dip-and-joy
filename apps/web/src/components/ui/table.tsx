import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export function Table({ className, ...props }: ComponentProps<'table'>) {
  return (
    <div className="relative w-full overflow-x-auto">
      <table className={cn('w-full caption-bottom text-sm', className)} {...props} />
    </div>
  );
}
export const THead = ({ className, ...p }: ComponentProps<'thead'>) => <thead className={cn('bg-muted/60 [&_tr]:border-b', className)} {...p} />;
export const TBody = ({ className, ...p }: ComponentProps<'tbody'>) => <tbody className={cn('[&_tr:last-child]:border-0', className)} {...p} />;
export const TR = ({ className, ...p }: ComponentProps<'tr'>) => <tr className={cn('border-b border-border transition-colors hover:bg-muted/40', className)} {...p} />;
export const TH = ({ className, ...p }: ComponentProps<'th'>) => <th scope="col" className={cn('h-10 px-4 text-start align-middle text-xs font-semibold text-muted-foreground whitespace-nowrap', className)} {...p} />;
export const TD = ({ className, ...p }: ComponentProps<'td'>) => <td className={cn('px-4 py-3 align-middle', className)} {...p} />;
