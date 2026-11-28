import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { toastError } from '@/lib/notify';
import { Button, type ButtonProps } from './button';

/**
 * A button for actions that call the server (DJ-AUDIT-0021/0022):
 * - busy and disabled while the request runs, so a double click sends ONE request;
 * - a failure is always shown (translated toast) — never swallowed;
 * - `success` is shown only after the server confirmed (the action resolved).
 * Handlers that already show their own error inline can rethrow nothing; this only catches what escapes them.
 */
export function AsyncButton({ action, success, loading, disabled, ...props }: Omit<ButtonProps, 'onClick'> & { action: () => Promise<unknown>; success?: string }) {
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const run = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await action();
      if (success) toast.success(success);
    } catch (e) {
      toastError(e);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return <Button {...props} disabled={disabled} loading={busy || loading} onClick={() => void run()} />;
}
