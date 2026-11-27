import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { Logo } from '@/components/brand/Logo';
import { LanguageSwitch } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorAlert } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

function safeNext(next: string | null): string {
  // Only allow same-app relative paths (prevents open redirects).
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

export function LoginPage() {
  const { t } = useTranslation();
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <div className="flex justify-end p-4">
        <LanguageSwitch />
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-md">
          <div className="mb-8 flex flex-col items-center gap-2 text-center">
            <Logo className="scale-125" />
            <p className="text-sm text-muted-foreground">{t('app.tagline')}</p>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>{t('auth.loginTitle')}</CardTitle>
              <CardDescription>{t('auth.loginSubtitle')}</CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="flex flex-col gap-4"
                noValidate
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  setError(null);
                  // Don't keep the typed password in the DOM while the request is in flight.
                  const submitted = password;
                  setPassword('');
                  try {
                    const res = await api<{ mustChangePassword: boolean }>('/api/auth/login', { method: 'POST', body: { email, password: submitted } });
                    await refresh();
                    navigate(res.mustChangePassword ? '/change-password' : safeNext(params.get('next')), { replace: true });
                  } catch (err) {
                    setError(err);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Field id="email" label={t('auth.email')}>
                  <Input id="email" type="email" autoComplete="username" inputMode="email" dir="ltr" className="ltr-data" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
                </Field>
                <Field id="password" label={t('auth.password')}>
                  <PasswordInput id="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                </Field>
                {error !== null && <ErrorAlert error={error} />}
                <Button type="submit" size="lg" loading={busy} disabled={!email || !password}>
                  {busy ? t('auth.submitting') : t('auth.submit')}
                </Button>
                <p className="text-center text-xs text-muted-foreground">{t('auth.forgotHint')}</p>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
