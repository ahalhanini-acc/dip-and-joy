import { useState, type ReactNode } from 'react';
import { ApiClientError } from '@/lib/api';
import { toastError } from '@/lib/notify';
import { Button, type ButtonProps } from './button';

/**
 * A file download (CSV export) that never saves a server error as a file (DJ-AUDIT-0021, FE-17):
 * the file is fetched first; a refusal or failure is shown as a translated error, and only a successful
 * response is handed to the browser as a download. The real URL stays in `href` (open-in-new-tab still works).
 */
export function DownloadLink({ href, filename, children, ...props }: Omit<ButtonProps, 'asChild' | 'onClick'> & { href: string; filename: string; children: ReactNode; 'data-testid'?: string }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      let res: Response;
      try {
        res = await fetch(href, { credentials: 'same-origin', headers: { Accept: 'text/csv, application/json' } });
      } catch {
        throw new ApiClientError(0, 'NETWORK_ERROR');
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string; details?: unknown } } | null;
        throw new ApiClientError(res.status, body?.error?.code ?? 'INTERNAL_ERROR', body?.error?.details);
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const { 'data-testid': testId, ...rest } = props;
  return (
    <Button asChild {...rest} aria-busy={busy || undefined}>
      <a href={href} download={filename} data-testid={testId} onClick={(e) => { e.preventDefault(); void run(); }}>{children}</a>
    </Button>
  );
}
