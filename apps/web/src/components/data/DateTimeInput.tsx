import { isoToZonedLocal, zonedLocalToIso } from '@dj/shared';
import type { ComponentProps } from 'react';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';

/**
 * <input type="datetime-local"> that always means Asia/Amman wall-clock time (business setting), whatever the
 * device time zone. `value` / `onChange` use UTC ISO strings.
 */
export function DateTimeInput({ value, onChange, ...props }: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & { value: string | null; onChange: (iso: string | null) => void }) {
  const { me } = useAuth();
  const tz = me?.settings.timezone ?? 'Asia/Amman';
  return (
    <Input
      {...props}
      type="datetime-local"
      dir="ltr"
      value={value ? isoToZonedLocal(value, tz) : ''}
      onChange={(e) => onChange(e.target.value ? zonedLocalToIso(e.target.value, tz) : null)}
    />
  );
}

export function useZoned() {
  const { me } = useAuth();
  const tz = me?.settings.timezone ?? 'Asia/Amman';
  return { tz, toIso: (local: string) => zonedLocalToIso(local, tz), toLocal: (iso: string) => isoToZonedLocal(iso, tz) };
}
