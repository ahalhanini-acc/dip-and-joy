import { Compass, ShieldX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';

export function ForbiddenPage() {
  const { t } = useTranslation();
  return (
    <Card data-testid="forbidden">
      <EmptyState
        icon={<ShieldX className="size-6" aria-hidden />}
        title={t('pages.forbiddenTitle')}
        body={t('pages.forbiddenBody')}
        action={
          <Button asChild variant="outline">
            <Link to="/">{t('pages.goHome')}</Link>
          </Button>
        }
      />
    </Card>
  );
}

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <Card data-testid="not-found">
      <EmptyState
        icon={<Compass className="size-6" aria-hidden />}
        title={t('pages.notFoundTitle')}
        body={t('pages.notFoundBody')}
        action={
          <Button asChild variant="outline">
            <Link to="/">{t('pages.goHome')}</Link>
          </Button>
        }
      />
    </Card>
  );
}
