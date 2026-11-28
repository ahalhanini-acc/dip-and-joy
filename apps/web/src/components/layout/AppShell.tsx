import { useQueryClient } from '@tanstack/react-query';
import { ChevronsLeft, ChevronsRight, Globe, LogOut, Menu, UserRound, Wifi, WifiOff, X, ShieldCheck } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useEffect, useState, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useMatches, useNavigate } from 'react-router';
import { RouteLoading } from '@/components/ui/route-loading';
import { Logo } from '@/components/brand/Logo';
import { NotificationBell } from './NotificationBell';
import { Alert } from '@/components/ui/feedback';
import { setLocale, type Locale } from '@/i18n';
import { api, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useLocalized } from '@/lib/format';
import { useOnline } from '@/lib/useOnline';
import { cn } from '@/lib/utils';
import { NAV_SECTIONS } from './nav';
import { clearAllDrafts } from '@/lib/drafts';
import { errorMessage } from '@/lib/notify';
import { toast } from 'sonner';

const COLLAPSE_KEY = 'dj.sidebar.collapsed';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function SidebarNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  return (
    <nav aria-label={t('nav.main')} className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-4">
      {NAV_SECTIONS.map((section, i) => {
        const items = section.items.filter((it) => can(it.permission));
        if (!items.length) return null;
        return (
          <div key={i} className="flex flex-col gap-1">
            {section.label && !collapsed && <p className="px-3 pb-1 text-xs font-semibold tracking-wide text-muted-foreground">{t(section.label)}</p>}
            {items.map((it) => (
              <NavLink
                key={it.to}
                to={it.to}
                end={it.end}
                onClick={onNavigate}
                title={collapsed ? t(it.label) : undefined}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors',
                    collapsed && 'justify-center px-0',
                    isActive ? 'bg-primary text-primary-foreground shadow-sm' : 'text-foreground hover:bg-rose/60',
                  )
                }
              >
                <it.icon className="size-5 shrink-0" aria-hidden />
                <span className={cn(collapsed && 'sr-only')}>{t(it.label)}</span>
              </NavLink>
            ))}
          </div>
        );
      })}
    </nav>
  );
}

function Breadcrumbs() {
  const { t } = useTranslation();
  const matches = useMatches() as { id: string; pathname: string; handle?: { crumb?: string } }[];
  const crumbs = matches.filter((m) => m.handle?.crumb);
  if (!crumbs.length) return null;
  return (
    <nav aria-label={t('nav.breadcrumb')} className="min-w-0">
      <ol className="flex items-center gap-1.5 truncate text-sm text-muted-foreground">
        {crumbs.map((m, i) => (
          <li key={m.id} className="flex items-center gap-1.5 truncate">
            {i > 0 && <span aria-hidden>/</span>}
            {i === crumbs.length - 1 ? (
              <span aria-current="page" className="truncate font-medium text-foreground">
                {t(m.handle!.crumb!)}
              </span>
            ) : (
              <Link to={m.pathname} className="truncate hover:text-primary">
                {t(m.handle!.crumb!)}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function LanguageSwitch({ className }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const { me } = useAuth();
  const next: Locale = i18n.language === 'ar' ? 'en' : 'ar';
  return (
    <button
      type="button"
      onClick={() => {
        void setLocale(next);
        // Remember the preference on the profile. The screen has already switched; a failed save is reported (FE-22).
        if (me && !me.user.mustChangePassword) api('/api/auth/me', { method: 'PATCH', body: { locale: next } }).catch((e: unknown) => toast.error(t('nav.languageNotSaved'), { description: errorMessage(e) }));
      }}
      className={cn('inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-foreground hover:bg-muted', className)}
      aria-label={`${t('nav.language')}: ${t(`locales.${next}`)}`}
      lang={next}
    >
      <Globe className="size-4" aria-hidden />
      <span>{t('nav.switchLanguage')}</span>
    </button>
  );
}

function ConnectionStatus() {
  const { t } = useTranslation();
  const online = useOnline();
  return (
    <span
      className={cn('hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium sm:inline-flex', online ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger')}
      role="status"
      aria-live="polite"
      data-testid="connection-status"
    >
      {online ? <Wifi className="size-3.5" aria-hidden /> : <WifiOff className="size-3.5" aria-hidden />}
      {online ? t('connection.online') : t('connection.offline')}
    </span>
  );
}

function UserMenu() {
  const { t } = useTranslation();
  const { me, clear } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const localized = useLocalized();
  if (!me) return null;
  const logout = async () => {
    // DJ-AUDIT-0021 (FE-07): only leave when the server ended the session (401 = it was already ended).
    // Otherwise the session is still alive: say so and stay, so the user can retry.
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch (e) {
      if (!(e instanceof ApiClientError && e.status === 401)) {
        toast.error(t('nav.logoutFailed'), { description: errorMessage(e), duration: Infinity });
        return;
      }
    }
    clear();
    qc.clear();
    clearAllDrafts(); // FE-23: drafts (incl. a visitor's quote request) never outlive the session on this device
    navigate('/login', { replace: true });
  };
  return (
    <DropdownMenu.Root dir={document.documentElement.dir as 'rtl' | 'ltr'}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md px-2 hover:bg-muted" aria-label={t('nav.userMenu')}>
          <span className="flex size-7 items-center justify-center rounded-full bg-rose text-sm font-semibold text-berry-dark">{me.user.fullName.trim().charAt(0).toUpperCase()}</span>
          <span className="hidden max-w-36 truncate text-sm font-medium md:inline">{me.user.fullName}</span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-56 rounded-md border border-border bg-surface p-1 shadow-lg">
          <div className="px-3 py-2">
            <p className="truncate text-sm font-semibold">{me.user.fullName}</p>
            <p className="truncate text-xs text-muted-foreground ltr-data">{me.user.email}</p>
            <p className="mt-1 text-xs text-berry">{localized({ nameAr: me.user.roleNameAr, nameEn: me.user.roleNameEn })}</p>
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item asChild>
            <Link to="/account" className="flex cursor-pointer items-center gap-2 rounded-sm px-3 py-2 text-sm outline-none data-[highlighted]:bg-muted">
              <UserRound className="size-4" aria-hidden />
              {t('nav.account')}
            </Link>
          </DropdownMenu.Item>
          {me.mfa?.available && (
            <DropdownMenu.Item asChild>
              <Link to="/mfa-setup" className="flex cursor-pointer items-center gap-2 rounded-sm px-3 py-2 text-sm outline-none data-[highlighted]:bg-muted">
                <ShieldCheck className="size-4" aria-hidden />
                {t('mfa.setupTitle')}
              </Link>
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item onSelect={logout} className="flex cursor-pointer items-center gap-2 rounded-sm px-3 py-2 text-sm text-danger outline-none data-[highlighted]:bg-danger-soft">
            <LogOut className="size-4" aria-hidden />
            {t('nav.logout')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function AppShell() {
  const { t } = useTranslation();
  const online = useOnline();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMobileOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  const toggle = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !c;
    });

  const isRtl = document.documentElement.dir === 'rtl';
  // "Collapse" points toward the sidebar's edge: start side = right in RTL, left in LTR.
  const CollapseIcon = collapsed ? (isRtl ? ChevronsLeft : ChevronsRight) : isRtl ? ChevronsRight : ChevronsLeft;

  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-[60] focus:rounded focus:bg-surface focus:px-3 focus:py-2">
        {t('app.skipToContent')}
      </a>

      {/* Desktop sidebar */}
      <aside
        className={cn('no-print sticky top-0 hidden h-dvh shrink-0 flex-col border-e border-border bg-sidebar transition-[width] duration-200 lg:flex', collapsed ? 'w-[4.5rem]' : 'w-64')}
        data-testid="sidebar"
        data-collapsed={collapsed}
      >
        <div className={cn('flex h-16 items-center border-b border-border px-4', collapsed && 'justify-center px-0')}>
          <Link to="/" aria-label={t('app.name')}>
            {collapsed ? <Logo variant="mark" /> : <Logo />}
          </Link>
        </div>
        <SidebarNav collapsed={collapsed} />
        <div className="border-t border-border p-3">
          <button
            type="button"
            onClick={toggle}
            className={cn('flex w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-rose/60 hover:text-foreground', collapsed && 'justify-center px-0')}
            aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
            aria-expanded={!collapsed}
            data-testid="sidebar-toggle"
          >
            <CollapseIcon className="size-5" aria-hidden />
            {!collapsed && <span>{t('nav.collapse')}</span>}
          </button>
        </div>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label={t('nav.main')}>
          <div className="absolute inset-0 bg-ink/40" onClick={() => setMobileOpen(false)} aria-hidden />
          <aside className="absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col bg-sidebar shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-border px-4">
              <Logo />
              <button type="button" onClick={() => setMobileOpen(false)} className="cursor-pointer rounded-md p-2 hover:bg-muted" aria-label={t('nav.closeMenu')}>
                <X className="size-5" />
              </button>
            </div>
            <SidebarNav collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border bg-background/90 px-4 backdrop-blur md:px-6">
          <button type="button" onClick={() => setMobileOpen(true)} className="cursor-pointer rounded-md p-2 hover:bg-muted lg:hidden" aria-label={t('nav.openMenu')} data-testid="mobile-menu">
            <Menu className="size-5" />
          </button>
          <div className="lg:hidden">
            <Logo className="h-10" />
          </div>
          <div className="hidden min-w-0 flex-1 lg:block">
            <Breadcrumbs />
          </div>
          <div className="ms-auto flex items-center gap-1">
            <ConnectionStatus />
            <NotificationBell />
            <LanguageSwitch />
            <UserMenu />
          </div>
        </header>
        {!online && (
          <div className="px-4 pt-4 md:px-6">
            <Alert tone="warning">{t('connection.offlineHint')}</Alert>
          </div>
        )}
        <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 md:px-6 md:py-8">
          <Suspense fallback={<RouteLoading />}><Outlet /></Suspense>
        </main>
      </div>
    </div>
  );
}
