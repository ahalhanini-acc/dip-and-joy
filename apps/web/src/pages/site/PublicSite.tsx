import { useQuery } from '@tanstack/react-query';
import { Clock, Mail, MapPin, Phone, Star, Users } from 'lucide-react';
import { useEffect, useRef, useState, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useParams } from 'react-router';
import { RouteLoading } from '@/components/ui/route-loading';
import { Logo } from '@/components/brand/Logo';
import { LanguageSwitch } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect, Textarea } from '@/components/ui/input';
import { api, errorCode } from '@/lib/api';
import { useDraft } from '@/lib/drafts';
import { useLocalized } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface SiteData {
  company: { nameAr: string; nameEn: string; phone: string; email: string; addressAr: string; addressEn: string };
  pages: { slug: string; titleAr: string; titleEn: string; seoDescriptionAr: string | null; seoDescriptionEn: string | null }[];
  faqs: { id: string; questionAr: string; questionEn: string; answerAr: string; answerEn: string }[];
  carts: { id: string; nameAr: string; nameEn: string; descriptionAr: string | null; descriptionEn: string | null }[];
  packages: { id: string; cartTypeId: string | null; nameAr: string; nameEn: string; descriptionAr: string | null; descriptionEn: string | null; minGuests: number | null; maxGuests: number | null; durationMinutes: number; staffCount: number }[];
  eventTypes: { id: string; nameAr: string; nameEn: string }[];
  testimonials: { id: string; overall: number; comments: string | null; name: string }[];
}
export const useSite = () => useQuery({ queryKey: ['public-site'], queryFn: () => api<SiteData>('/api/public/site'), staleTime: 60_000 });

/** Sets <title> and the meta description for public pages (basic SEO). */
export function useSeo(title: string, description?: string | null) {
  useEffect(() => {
    document.title = title;
    let m = document.querySelector('meta[name="description"]');
    if (!m) { m = document.createElement('meta'); m.setAttribute('name', 'description'); document.head.appendChild(m); }
    if (description) m.setAttribute('content', description);
    // The staff app is noindex (index.html); public pages opt in to indexing.
    const robots = document.querySelector('meta[name="robots"]');
    robots?.setAttribute('content', 'index, follow');
    return () => robots?.setAttribute('content', 'noindex, nofollow');
  }, [title, description]);
}

export function PublicLayout() {
  const { t } = useTranslation();
  const localized = useLocalized();
  const site = useSite();
  const link = ({ isActive }: { isActive: boolean }) => cn('shrink-0 rounded-md px-3 py-2 text-sm hover:bg-muted', isActive && 'font-semibold text-primary');
  const page = (slug: string) => site.data?.pages.find((p) => p.slug === slug);
  return (
    <div className="flex min-h-dvh flex-col bg-background" data-testid="public-site">
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3">
          <Link to="/site" aria-label="DIP & JOY"><Logo className="h-12" /></Link>
          <nav className="order-last -mx-1 flex w-full items-center gap-1 overflow-x-auto whitespace-nowrap sm:order-none sm:mx-0 sm:w-auto sm:flex-1 sm:flex-wrap">
            <NavLink to="/site/carts" className={link}>{t('site.carts')}</NavLink>
            <NavLink to="/site/packages" className={link}>{t('site.packages')}</NavLink>
            <NavLink to="/site/faq" className={link}>{t('site.faq')}</NavLink>
            {page('about') && <NavLink to="/site/p/about" className={link}>{localized({ nameAr: page('about')!.titleAr, nameEn: page('about')!.titleEn })}</NavLink>}
          </nav>
          <LanguageSwitch className="ms-auto sm:ms-0" />
          <Button asChild size="sm"><Link to="/site/request">{t('site.requestQuote')}</Link></Button>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8"><Suspense fallback={<RouteLoading />}><Outlet /></Suspense></main>
      <footer className="border-t border-border bg-rose/40">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm">
          <div className="flex flex-col gap-1">
            {site.data?.company.phone && <span className="ltr-data inline-flex items-center gap-1"><Phone className="size-4" /> {site.data.company.phone}</span>}
            {site.data?.company.email && <span className="ltr-data inline-flex items-center gap-1"><Mail className="size-4" /> {site.data.company.email}</span>}
            {site.data && localized({ nameAr: site.data.company.addressAr, nameEn: site.data.company.addressEn }) && <span className="inline-flex items-center gap-1"><MapPin className="size-4" /> {localized({ nameAr: site.data.company.addressAr, nameEn: site.data.company.addressEn })}</span>}
          </div>
          <div className="flex gap-3">
            {page('privacy') && <Link to="/site/p/privacy" className="hover:underline">{t('site.privacy')}</Link>}
            {page('terms') && <Link to="/site/p/terms" className="hover:underline">{t('site.terms')}</Link>}
            <Link to="/login" className="text-muted-foreground hover:underline">{t('site.staffLogin')}</Link>
          </div>
          <span className="text-muted-foreground" dir="ltr">© {new Date().getFullYear()} <span className="font-brand">DIP &amp; JOY</span> · {t('site.rights')}</span>
        </div>
      </footer>
    </div>
  );
}

function Loading({ q }: { q: ReturnType<typeof useSite> }) {
  if (q.isError) return <ErrorAlert error={q.error} />;
  return <div className="flex flex-col gap-3"><Skeleton className="h-10 w-2/3" /><Skeleton className="h-40" /></div>;
}

export function SiteHome() {
  const { t } = useTranslation();
  const q = useSite();
  useSeo(`DIP & JOY — ${t('site.heroTitle')}`, t('site.heroSubtitle'));
  if (!q.data) return <Loading q={q} />;
  return (
    <div className="flex flex-col gap-10">
      <section className="rounded-2xl bg-rose/60 px-6 py-12 text-center">
        <h1 className="text-3xl font-bold text-heading md:text-4xl">{t('site.heroTitle')}</h1>
        <p className="mx-auto mt-3 max-w-2xl text-lg">{t('site.heroSubtitle')}</p>
        <Button asChild size="lg" className="mt-6"><Link to="/site/request">{t('site.requestQuote')}</Link></Button>
      </section>
      <section>
        <h2 className="mb-4 text-2xl font-bold text-heading">{t('site.carts')}</h2>
        <CartGrid carts={q.data.carts} />
      </section>
      {q.data.testimonials.length > 0 && (
        <section>
          <h2 className="mb-4 text-2xl font-bold text-heading">{t('site.testimonials')}</h2>
          <div className="grid gap-4 md:grid-cols-3">{q.data.testimonials.map((x) => <Card key={x.id}><CardContent className="pt-4 text-sm"><div className="mb-2 flex" aria-label={t('fb.stars', { n: x.overall })}>{Array.from({ length: 5 }, (_, i) => <Star key={i} className={cn('size-4', i < x.overall ? 'fill-wood-light text-wood-light' : 'text-muted-foreground')} />)}</div>{x.comments && <p>“{x.comments}”</p>}<p className="mt-2 font-semibold">{x.name}</p></CardContent></Card>)}</div>
        </section>
      )}
    </div>
  );
}

function CartGrid({ carts }: { carts: SiteData['carts'] }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  if (!carts.length) return <EmptyState title={t('common.none')} />;
  return <div className="grid gap-4 md:grid-cols-3" data-testid="site-carts">{carts.map((c) => <Card key={c.id}><CardHeader><CardTitle className="text-lg">{localized(c)}</CardTitle></CardHeader><CardContent className="text-sm text-muted-foreground">{localized({ nameAr: c.descriptionAr ?? '', nameEn: c.descriptionEn ?? '' })}</CardContent></Card>)}</div>;
}

export function SiteCarts() {
  const { t } = useTranslation();
  const q = useSite();
  useSeo(`${t('site.carts')} · DIP & JOY`, t('site.heroSubtitle'));
  if (!q.data) return <Loading q={q} />;
  return <div><h1 className="mb-6 text-3xl font-bold text-heading">{t('site.carts')}</h1><CartGrid carts={q.data.carts} /></div>;
}

export function SitePackages() {
  const { t } = useTranslation();
  const localized = useLocalized();
  const q = useSite();
  useSeo(`${t('site.packages')} · DIP & JOY`, t('site.heroSubtitle'));
  if (!q.data) return <Loading q={q} />;
  return (
    <div>
      <h1 className="mb-6 text-3xl font-bold text-heading">{t('site.packages')}</h1>
      {!q.data.packages.length ? <EmptyState title={t('common.none')} /> : (
        <div className="grid gap-4 md:grid-cols-3" data-testid="site-packages">
          {q.data.packages.map((p) => (
            <Card key={p.id}>
              <CardHeader><CardTitle className="text-lg">{localized(p)}</CardTitle></CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                <p className="text-muted-foreground">{localized({ nameAr: p.descriptionAr ?? '', nameEn: p.descriptionEn ?? '' })}</p>
                <div className="flex flex-wrap gap-3">
                  {(p.minGuests || p.maxGuests) && <span className="inline-flex items-center gap-1"><Users className="size-4" /> {p.minGuests ?? 1}–{p.maxGuests ?? '∞'} {t('site.guests')}</span>}
                  <span className="inline-flex items-center gap-1"><Clock className="size-4" /> {p.durationMinutes} {t('site.minutes')}</span>
                  <span>{p.staffCount} {t('site.staff')}</span>
                </div>
                <Button asChild size="sm" variant="secondary" className="self-start"><Link to="/site/request">{t('site.requestQuote')}</Link></Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export function SiteFaq() {
  const { t } = useTranslation();
  const localized = useLocalized();
  const q = useSite();
  useSeo(`${t('site.faq')} · DIP & JOY`);
  if (!q.data) return <Loading q={q} />;
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-6 text-3xl font-bold text-heading">{t('site.faq')}</h1>
      {!q.data.faqs.length ? <EmptyState title={t('common.none')} /> : q.data.faqs.map((f) => <details key={f.id} className="mb-2 rounded-md border border-border bg-card p-3"><summary className="cursor-pointer font-semibold">{localized({ nameAr: f.questionAr, nameEn: f.questionEn })}</summary><p className="mt-2 whitespace-pre-wrap text-sm">{localized({ nameAr: f.answerAr, nameEn: f.answerEn })}</p></details>)}
    </div>
  );
}

export function SitePage() {
  const { slug = '' } = useParams();
  const { t } = useTranslation();
  const localized = useLocalized();
  const q = useQuery({ queryKey: ['public-page', slug], queryFn: () => api<{ page: { titleAr: string; titleEn: string; bodyAr: string | null; bodyEn: string | null; seoTitleAr: string | null; seoTitleEn: string | null; seoDescriptionAr: string | null; seoDescriptionEn: string | null } }>(`/api/public/pages/${slug}`), retry: false });
  const p = q.data?.page;
  useSeo(p ? localized({ nameAr: p.seoTitleAr || p.titleAr, nameEn: p.seoTitleEn || p.titleEn }) : 'DIP & JOY', p ? localized({ nameAr: p.seoDescriptionAr ?? '', nameEn: p.seoDescriptionEn ?? '' }) : null);
  if (q.isError) return errorCode(q.error) === 'NOT_FOUND' ? <EmptyState title={t('site.notFound')} /> : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  if (!p) return <Skeleton className="h-40" />;
  return <article className="mx-auto max-w-3xl"><h1 className="mb-6 text-3xl font-bold text-heading">{localized({ nameAr: p.titleAr, nameEn: p.titleEn })}</h1><div className="whitespace-pre-wrap leading-relaxed">{localized({ nameAr: p.bodyAr ?? '', nameEn: p.bodyEn ?? '' })}</div></article>;
}

export function SiteRequest() {
  const { t, i18n } = useTranslation();
  const localized = useLocalized();
  const q = useSite();
  const startedAt = useRef(0);
  useEffect(() => { startedAt.current = Date.now(); }, []);
  const [f, setF, clearDraft, restored] = useDraft('site-quote', { name: '', phone: '', eventDate: '', preferredTime: '', guestCount: '', city: '', eventType: '', details: '', website: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);
  useSeo(`${t('site.requestQuote')} · DIP & JOY`, t('site.formIntro'));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  if (done) return <div role="status" className="mx-auto max-w-2xl rounded-md bg-success-soft p-4 text-success" data-testid="quote-thanks">{t('site.thanks', { reference: done })}</div>;
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-2 text-3xl font-bold text-heading">{t('site.formTitle')}</h1>
      <p className="mb-6 text-muted-foreground">{t('site.formIntro')}</p>
      {restored && <p className="text-xs text-muted-foreground" data-testid="draft-restored">{t('drafts.restored')}</p>}
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError(null);
        try {
          const r = await api<{ reference: string }>('/api/public/quote-requests', { method: 'POST', body: { name: f.name, phone: f.phone, eventDate: f.eventDate || undefined, preferredTime: f.preferredTime || undefined, guestCount: f.guestCount ? Number(f.guestCount) : undefined, city: f.city || undefined, eventType: f.eventType || undefined, details: f.details || undefined, website: f.website, startedAt: startedAt.current, locale: i18n.language === 'en' ? 'en' : 'ar' } });
          clearDraft();
          setDone(r.reference);
        } catch (err) { setError(err); } finally { setBusy(false); }
      }}>
        <Field id="q-name" label={t('site.name')}><Input id="q-name" value={f.name} onChange={set('name')} required minLength={2} autoComplete="name" /></Field>
        <Field id="q-phone" label={t('site.phone')}><Input id="q-phone" type="tel" dir="ltr" value={f.phone} onChange={set('phone')} required autoComplete="tel" /></Field>
        <Field id="q-date" label={t('site.eventDate')}><Input id="q-date" type="date" dir="ltr" value={f.eventDate} onChange={set('eventDate')} /></Field>
        <Field id="q-time" label={t('site.time')}><Input id="q-time" type="time" dir="ltr" value={f.preferredTime} onChange={set('preferredTime')} /></Field>
        <Field id="q-guests" label={t('site.guestCount')}><Input id="q-guests" type="number" min={1} dir="ltr" value={f.guestCount} onChange={set('guestCount')} /></Field>
        <Field id="q-city" label={t('site.city')}><Input id="q-city" value={f.city} onChange={set('city')} /></Field>
        <Field id="q-type" label={t('site.eventType')} className="sm:col-span-2"><NativeSelect id="q-type" value={f.eventType} onChange={set('eventType')}><option value="">—</option>{q.data?.eventTypes.map((x) => <option key={x.id} value={x.nameEn}>{localized(x)}</option>)}</NativeSelect></Field>
        <Field id="q-details" label={t('site.details')} className="sm:col-span-2"><Textarea id="q-details" value={f.details} onChange={set('details')} /></Field>
        {/* Honeypot: hidden from people, tempting for bots. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden"><label htmlFor="q-website">Website</label><input id="q-website" tabIndex={-1} autoComplete="off" value={f.website} onChange={set('website')} /></div>
        {error !== null && <div className="sm:col-span-2"><ErrorAlert error={error} /></div>}
        <Button type="submit" loading={busy} className="sm:col-span-2 sm:justify-self-start">{t('site.send')}</Button>
      </form>
    </div>
  );
}
