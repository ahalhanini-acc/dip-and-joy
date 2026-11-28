import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Logo } from '@/components/brand/Logo';
import { LanguageSwitch } from '@/components/layout/AppShell';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/feedback';
import { useAuth } from '@/lib/auth';
import { ChangePasswordForm } from './ChangePasswordForm';

export function ChangePasswordPage() {
  const { t } = useTranslation();
  const { refresh } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="flex min-h-dvh flex-col">
      <div className="flex justify-end p-4">
        <LanguageSwitch />
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-md">
          <div className="mb-8 flex justify-center">
            <Logo variant="primary" className="h-28" />
          </div>
          <Card>
            <CardHeader>
              <CardTitle>{t('auth.changePasswordTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Alert tone="info">{t('auth.forcedNotice')}</Alert>
              <ChangePasswordForm
                onDone={async () => {
                  await refresh();
                  navigate('/', { replace: true });
                }}
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
