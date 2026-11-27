import { useQuery } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, qs } from '@/lib/api';
import { cn } from '@/lib/utils';

export interface PickedCustomer { id: string; fullName: string; code: string }

export function CustomerPicker({ value, onChange, id = 'customer-picker' }: { value: PickedCustomer | null; onChange: (c: PickedCustomer | null) => void; id?: string }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const h = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(h);
  }, [search]);
  const q = useQuery({
    queryKey: ['customer-search', debounced],
    queryFn: () => api<{ items: (PickedCustomer & { phonePrimary: string | null })[] }>(`/api/customers${qs({ search: debounced, pageSize: 8 })}`),
    enabled: !value && debounced.length >= 2,
  });
  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border border-input bg-surface px-3 py-2" data-testid="picked-customer">
        <span className="text-sm"><span className="ltr-data text-muted-foreground">{value.code}</span> · <b>{value.fullName}</b></span>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t('common.remove')} onClick={() => onChange(null)}><X /></Button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Input id={id} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('orders.selectCustomer')} autoComplete="off" />
      {debounced.length >= 2 && q.data && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-border bg-surface shadow-lg" role="listbox">
          {q.data.items.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{t('common.noResults')}</li>}
          {q.data.items.map((c) => (
            <li key={c.id}>
              <button type="button" role="option" aria-selected={false} className={cn('flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-start text-sm hover:bg-muted')} onClick={() => { onChange({ id: c.id, fullName: c.fullName, code: c.code }); setSearch(''); }}>
                <span>{c.fullName} <span className="ltr-data text-xs text-muted-foreground">{c.phonePrimary}</span></span>
                <Check className="size-4 opacity-0" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
