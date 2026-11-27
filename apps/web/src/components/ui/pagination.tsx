import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFormat } from '@/lib/format';
import { Button } from './button';

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const { t } = useTranslation();
  const { number } = useFormat();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm" aria-label="pagination">
      <span className="text-muted-foreground">{t('common.totalRecords', { n: number(total) })}</span>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t('common.previous')}>
          <ChevronRight className="ltr:hidden" />
          <ChevronLeft className="rtl:hidden" />
          <span className="hidden sm:inline">{t('common.previous')}</span>
        </Button>
        <span className="tabular-nums">{t('common.pageOf', { page: number(page), pages: number(pages) })}</span>
        <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={t('common.next')}>
          <span className="hidden sm:inline">{t('common.next')}</span>
          <ChevronLeft className="ltr:hidden" />
          <ChevronRight className="rtl:hidden" />
        </Button>
      </div>
    </nav>
  );
}
