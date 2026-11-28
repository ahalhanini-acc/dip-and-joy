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
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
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
            <Logo variant="primary" className="h-32" />
            <p className="text-sm text-muted-foreground">{t('app.tagline')}</p>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>{t('auth.loginTitle')}</CardTitle>
              <CardDescription>{t('auth.loginSubtitle')}</CardDescription>
            </CardHeader>
            <CardContent>
              {mfaToken ? (
                <form
                  className="flex flex-col gap-4"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setBusy(true);
                    setError(null);
                    try {
                      const res = await api<{ mustChangePassword: boolean }>('/api/auth/mfa/verify', { method: 'POST', body: { mfaToken, code } });
                      await refresh();
                      navigate(res.mustChangePassword ? '/change-password' : safeNext(params.get('next')), { replace: true });
                    } catch (err) {
                      setCode('');
                      setError(err);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <p className="text-sm text-muted-foreground">{t('mfa.loginPrompt')}</p>
                  <Field id="mfa-code" label={t('mfa.code')}>
                    <Input id="mfa-code" inputMode="numeric" autoComplete="one-time-code" dir="ltr" className="ltr-data text-center text-lg tracking-widest" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required autoFocus />
                  </Field>
                  {error !== null && <ErrorAlert error={error} />}
                  <Button type="submit" size="lg" loading={busy} disabled={code.length !== 6}>{t('mfa.verify')}</Button>
                  <Button type="button" variant="ghost" onClick={() => { setMfaToken(null); setCode(''); setError(null); }}>{t('common.back')}</Button>
                </form>
              ) : (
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
                    const res = await api<{ mustChangePassword?: boolean; mfaRequired?: boolean; mfaToken?: string }>('/api/auth/login', { method: 'POST', body: { email, password: submitted } });
                    if (res.mfaRequired && res.mfaToken) {
                      setMfaToken(res.mfaToken);
                      return;
                    }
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
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
