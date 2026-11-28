import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Logo } from '@/components/brand/Logo';
import { LanguageSwitch } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, ErrorAlert } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AsyncButton } from '@/components/ui/async-button';

/** Two-step verification enrolment (required for Owner/Manager accounts — decision D1). */
export function MfaSetupPage() {
  const { t } = useTranslation();
  const { me, refresh } = useAuth();
  const navigate = useNavigate();
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const grouped = setup?.secret.replace(/(.{4})/g, '$1 ').trim();
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <div className="flex justify-end p-4"><LanguageSwitch /></div>
      <div className="flex flex-1 items-center justify-center px-4 pb-16">
        <Card className="w-full max-w-md">
          <CardHeader>
            <div className="mb-2"><Logo /></div>
            <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-5 text-success" /> {t('mfa.setupTitle')}</CardTitle>
            <CardDescription>{me?.mfa?.enrollmentRequired ? t('mfa.requiredBody') : t('mfa.optionalBody')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {me?.mfa?.enabled ? (
              <Alert tone="info">{t('mfa.alreadyEnabled')}</Alert>
            ) : !setup ? (
              <AsyncButton loading={busy} action={async () => { setBusy(true); setError(null); try { setSetup(await api('/api/auth/mfa/setup', { method: 'POST' })); } catch (e) { setError(e); } finally { setBusy(false); } }} data-testid="mfa-start">{t('mfa.start')}</AsyncButton>
            ) : (
              <form className="flex flex-col gap-4" onSubmit={async (e) => {
                e.preventDefault(); setBusy(true); setError(null);
                try { await api('/api/auth/mfa/enable', { method: 'POST', body: { code } }); await refresh(); navigate('/', { replace: true }); }
                catch (err) { setError(err); } finally { setBusy(false); }
              }}>
                <ol className="list-decimal ps-5 text-sm">
                  <li>{t('mfa.step1')}</li>
                  <li>{t('mfa.step2')}</li>
                  <li>{t('mfa.step3')}</li>
                </ol>
                <div className="rounded-md bg-muted p-3 text-center font-mono text-lg tracking-wider ltr-data" data-testid="mfa-secret">{grouped}</div>
                <a className="text-center text-sm text-primary underline" href={setup.otpauthUri}>{t('mfa.openApp')}</a>
                <Field id="mfa-enable-code" label={t('mfa.code')}><Input id="mfa-enable-code" inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required /></Field>
                {error !== null && <ErrorAlert error={error} />}
                <Button type="submit" loading={busy} disabled={code.length !== 6}>{t('mfa.enable')}</Button>
              </form>
            )}
            {error !== null && !setup && <ErrorAlert error={error} />}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
