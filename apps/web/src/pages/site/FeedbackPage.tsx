import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { Logo } from '@/components/brand/Logo';
import { LanguageSwitch } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Alert, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { Field, Textarea } from '@/components/ui/input';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useSeo } from './PublicSite';

const CRITERIA = ['productQuality', 'cartPresentation', 'staffProfessionalism', 'punctuality', 'overallExperience'] as const;
type Ratings = Record<(typeof CRITERIA)[number], number>;

function Stars({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const { t } = useTranslation();
  return (
    <fieldset className="flex flex-wrap items-center justify-between gap-2">
      <legend className="sr-only">{label}</legend>
      <span className="text-sm font-medium" aria-hidden>{label}</span>
      <div className="flex" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={t('fb.stars', { n })} onClick={() => onChange(n)} className="cursor-pointer p-1">
            <Star className={cn('size-7', n <= value ? 'fill-wood-light text-wood-light' : 'text-muted-foreground')} />
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function FeedbackPage() {
  const { token = '' } = useParams();
  const { t } = useTranslation();
  useSeo(`${t('fb.title')} · DIP & JOY`);
  const q = useQuery({ queryKey: ['feedback', token], queryFn: () => api<{ status: 'open' | 'submitted' | 'expired'; firstName: string; reference: string }>(`/api/public/feedback/${token}`), retry: false });
  const [r, setR] = useState<Ratings>({ productQuality: 0, cartPresentation: 0, staffProfessionalism: 0, punctuality: 0, overallExperience: 0 });
  const [comments, setComments] = useState('');
  const [suggestions, setSuggestions] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const complete = CRITERIA.every((k) => r[k] > 0);
  return (
    <div className="min-h-dvh bg-background px-4 py-6">
      <div className="mx-auto flex max-w-xl flex-col gap-4">
        <div className="flex items-center justify-between"><Logo /><LanguageSwitch /></div>
        <Card>
          <CardContent className="flex flex-col gap-4 pt-6">
            <h1 className="text-2xl font-bold text-heading">{t('fb.title')}</h1>
            {q.isPending ? <Skeleton className="h-40" /> : q.isError ? <ErrorAlert error={q.error} /> : done ? <div role="status" className="rounded-md bg-success-soft p-4 text-success" data-testid="feedback-thanks">{t('fb.thanks')}</div> : q.data.status === 'expired' ? <Alert tone="warning">{t('fb.expired')}</Alert> : q.data.status === 'submitted' ? <Alert tone="info">{t('fb.submitted')}</Alert> : (
              <form className="flex flex-col gap-4" onSubmit={async (e) => {
                e.preventDefault(); setBusy(true); setError(null);
                try { await api(`/api/public/feedback/${token}`, { method: 'POST', body: { ...r, comments: comments || undefined, suggestions: suggestions || undefined, publishConsent: consent } }); setDone(true); }
                catch (err) { setError(err); } finally { setBusy(false); }
              }}>
                <p>{t('fb.hello', { name: q.data.firstName })} <span className="ltr-data text-xs text-muted-foreground">{q.data.reference}</span></p>
                {CRITERIA.map((k) => <Stars key={k} label={t(`fb.${k}`)} value={r[k]} onChange={(n) => setR({ ...r, [k]: n })} />)}
                <Field id="fb-c" label={t('fb.comments')}><Textarea id="fb-c" value={comments} onChange={(e) => setComments(e.target.value)} /></Field>
                <Field id="fb-s" label={t('fb.suggestions')}><Textarea id="fb-s" value={suggestions} onChange={(e) => setSuggestions(e.target.value)} /></Field>
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 size-4 accent-berry" checked={consent} onChange={(e) => setConsent(e.target.checked)} />{t('fb.consent')}</label>
                {error !== null && <ErrorAlert error={error} />}
                <Button type="submit" loading={busy} disabled={!complete}>{t('fb.submit')}</Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
