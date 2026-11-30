import { useEffect, useLayoutEffect, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { AuthProvider, useAuth } from '@/lib/auth';
import { defaultPortal, portalPaths, type PortalContext, type PortalRole } from '@/lib/portalEntry';
import { supabase } from '@/lib/supabase';
import { AuthScreen } from '@/components/AuthScreen';
import { LandingPage } from '@/components/LandingPage';
import { FeatureDetailsPage } from '@/components/FeatureDetailsPage';
import { PricingPage } from '@/components/PricingPage';
import { NoticesPage } from '@/components/NoticesPage';
import { LegalPage } from '@/components/LegalPage';
import { MarketingLayout, type MarketingPage } from '@/components/MarketingLayout';
import { SiteAdminDashboard } from '@/components/SiteAdminDashboard';
import { AppShell } from '@/components/AppShell';
import { Button } from '@/components/forms';
import { TenantPortal } from '@/components/TenantPortal';
import { StaffPortal } from '@/components/StaffPortal';
import { TeamInviteAccept } from '@/components/TeamInviteAccept';
import { pendingInvite, rememberPendingInvite } from '@/lib/team';

const TEAM_INVITE_PATH = '/team-invite';

/** 초대 링크(/team-invite#code=…)의 코드를 보관하고 주소창에서는 지운다. 가입·이메일 인증 뒤에도 이어서 수락한다. */
function captureTeamInvite() {
  if (pathFor(window.location.pathname) !== TEAM_INVITE_PATH) return;
  const code = new URLSearchParams(window.location.hash.slice(1)).get('code')?.trim().toLowerCase();
  if (code && /^[0-9a-f]{64}$/.test(code)) rememberPendingInvite(code);
  if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
}
captureTeamInvite();

const marketingPages: Partial<Record<string, MarketingPage>> = {
  '/': 'home',
  '/features': 'features',
  '/pricing': 'pricing',
  '/notices': 'notices',
  '/privacy': 'privacy',
  '/terms': 'terms',
};

function pathFor(pathname: string) {
  return pathname.replace(/\/$/, '') || '/';
}

function Gate() {
  const { session, loading } = useAuth();

  if (loading) return <PortalLoading />;

  const path = pathFor(window.location.pathname);
  if (marketingPages[path]) return <MarketingSite signedIn={Boolean(session)} />;
  if (path === '/admin') return session ? <SiteAdminDashboard key={session.user.id} /> : <AuthScreen role="landlord" admin />;
  const tenant = path === portalPaths.tenant;
  const staff = path === portalPaths.staff;
  const entry = staff ? 'staff' : tenant ? 'tenant' : 'landlord';
  const inviteCode = pendingInvite();
  if (!session) {
    if (path === TEAM_INVITE_PATH || (inviteCode && entry === 'landlord')) return <AuthScreen role="landlord" initialMode="signup" teamInvite />;
    return <AuthScreen role={entry} initialMode={path === '/signup' ? 'signup' : 'signin'} />;
  }
  if (inviteCode && session.user.app_metadata.managed_tenant !== true) {
    return <TeamInviteAccept key={session.user.id} code={inviteCode} email={session.user.email ?? ''} />;
  }
  if (path === TEAM_INVITE_PATH) {
    window.location.replace(portalPaths.landlord);
    return <PortalLoading />;
  }
  return <SignedInPortal key={session.user.id} entry={entry} preference={session.user.user_metadata.portal_role}
    managed={session.user.app_metadata.managed_tenant === true} path={path} />;
}

function MarketingSite({ signedIn }: { signedIn: boolean }) {
  const [navigation, setNavigation] = useState<{ url: URL; scroll: 'initial' | 'link' | 'history' }>(
    () => ({ url: new URL(window.location.href), scroll: 'initial' }),
  );
  const { url, scroll } = navigation;
  const page = marketingPages[pathFor(url.pathname)] ?? 'home';

  useEffect(() => {
    function restorePage() {
      // Commit the page before the browser restores its saved scroll position.
      const url = new URL(window.location.href);
      flushSync(() => setNavigation({ url, scroll: 'history' }));
    }
    window.addEventListener('popstate', restorePage);
    return () => window.removeEventListener('popstate', restorePage);
  }, []);

  useLayoutEffect(() => {
    if (scroll === 'history') return;
    const anchor = url.hash ? document.getElementById(url.hash.slice(1)) : null;
    if (anchor) anchor.scrollIntoView();
    else if (scroll === 'link') window.scrollTo(0, 0);
    if (scroll === 'link') {
      const focus = anchor?.hasAttribute('tabindex') ? anchor : document.getElementById('content');
      focus?.focus({ preventScroll: true });
    }
  }, [url, scroll]);

  function followLink(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;

    const nextUrl = new URL(link.href);
    if (nextUrl.origin !== window.location.origin || !marketingPages[pathFor(nextUrl.pathname)]) return;
    const previousUrl = new URL(window.location.href);
    const samePage = nextUrl.pathname === previousUrl.pathname && nextUrl.search === previousUrl.search;
    if (samePage && nextUrl.hash) return;

    event.preventDefault();
    if (nextUrl.href !== previousUrl.href) {
      window.history.pushState(null, '', nextUrl.href);
      if (samePage && previousUrl.hash) {
        window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: previousUrl.href, newURL: nextUrl.href }));
      }
    }
    setNavigation({ url: nextUrl, scroll: 'link' });
  }

  return (
    <MarketingLayout page={page} onLinkClick={followLink}>
      {page === 'home' && <LandingPage signedIn={signedIn} />}
      {page === 'features' && <FeatureDetailsPage signedIn={signedIn} />}
      {page === 'pricing' && <PricingPage signedIn={signedIn} />}
      {page === 'notices' && <NoticesPage key={url.search} />}
      {(page === 'privacy' || page === 'terms') && <LegalPage kind={page} />}
    </MarketingLayout>
  );
}

function SignedInPortal({ entry, preference, managed, path }: { entry: PortalRole; preference: unknown; managed: boolean; path: string }) {
  const [context, setContext] = useState<PortalContext | null>();
  const [attempt, setAttempt] = useState(0);

  function reloadContext() {
    setContext(undefined);
    setAttempt((value) => value + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    void supabase.rpc('account_portal_context').abortSignal(controller.signal).then(({ data, error }) => {
      if (!controller.signal.aborted) setContext(error ? null : data as PortalContext);
    });
    return () => controller.abort();
  }, [attempt]);

  const destination = context ? defaultPortal(context, preference) : null;
  const tenantInvite = Boolean(new URLSearchParams(window.location.hash.slice(1)).get('invite')?.trim());
  const checkContext = entry === 'landlord' || (entry === 'tenant' && !managed && !tenantInvite);
  let redirect = null;
  if (managed && entry !== 'tenant') redirect = portalPaths.tenant;
  else if (entry === 'landlord' && destination && path !== portalPaths[destination]) redirect = portalPaths[destination];
  else if (entry === 'tenant' && checkContext && destination && !context?.has_tenant_contract) redirect = portalPaths[destination];
  useEffect(() => { if (redirect) window.location.replace(redirect); }, [redirect]);

  const showLandlordLink = !managed && destination === 'landlord';
  if (redirect || (checkContext && context === undefined)) return <PortalLoading />;
  if (checkContext && context === null) return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="space-y-3 rounded-2xl bg-white p-6 text-center shadow-sm">
        <p role="alert" className="text-sm text-red-700">계정 정보를 불러오지 못했습니다.</p>
        <Button onClick={reloadContext}>다시 시도</Button>
      </div>
    </div>
  );
  if (entry === 'tenant') return <TenantPortal showLandlordLink={showLandlordLink} managed={managed} onContractLinked={reloadContext} />;
  if (entry === 'staff') return <StaffPortal showLandlordLink={showLandlordLink} />;
  return <AppShell siteAdmin={context?.is_site_admin === true} />;
}

function PortalLoading() {
  return (
    <div role="status" aria-label="화면을 불러오는 중" className="flex min-h-screen items-center justify-center bg-gray-50">
      <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-blue-600 border-t-transparent" />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
