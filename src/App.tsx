import { useEffect, useLayoutEffect, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { AuthProvider, useAuth } from '@/lib/auth';
import { LEGACY_STAFF_PATH, defaultPortal, portalPaths, type PortalContext, type PortalRole } from '@/lib/portalEntry';
import { supabase } from '@/lib/supabase';
import { AuthScreen } from '@/components/AuthScreen';
import { LandingPage } from '@/components/LandingPage';
import { FeatureDetailsPage } from '@/components/FeatureDetailsPage';
import { PricingPage } from '@/components/PricingPage';
import { GuidePage } from '@/components/GuidePage';
import { RoomListingPage } from '@/components/RoomListingPage';
import { ScrollTopButton } from '@/components/ScrollTopButton';
import { NoticesPage } from '@/components/NoticesPage';
import { ReferenceSitesPage } from '@/components/ReferenceSitesPage';
import { LegalPage } from '@/components/LegalPage';
import { MarketingLayout, type MarketingPage } from '@/components/MarketingLayout';
import { BoardPage } from '@/components/BoardPage';
import { InstallPage } from '@/components/InstallPage';
import { SiteAdminDashboard } from '@/components/SiteAdminDashboard';
import { AppShell } from '@/components/AppShell';
import { Button } from '@/components/forms';
import { TenantPortal } from '@/components/TenantPortal';
import { ResetPasswordPage } from '@/components/ResetPasswordPage';
import { PageLoading } from '@/components/PageLoading';
/** 예전 초대 링크 주소. 이제 팀원은 대표가 등록한 이메일로 가입·로그인하면 자동으로 합류하므로 관리 화면으로 보낸다. */
const LEGACY_TEAM_INVITE_PATH = '/team-invite';

const marketingPages: Partial<Record<string, MarketingPage>> = {
  '/': 'home',
  '/features': 'features',
  '/pricing': 'pricing',
  '/guide': 'guide',
  '/notices': 'notices',
  '/links': 'links',
  '/qna': 'qna',
  '/install': 'install',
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
  // 공실 홍보 공개 페이지: 로그인 여부와 상관없이 누구나 본다.
  const room = /^\/rooms\/([0-9a-f]{16})$/.exec(path);
  if (room) return <RoomListingPage publicId={room[1]} />;
  if (marketingPages[path]) return <MarketingSite signedIn={Boolean(session)} />;
  if (path === '/admin') return session ? <SiteAdminDashboard key={session.user.id} /> : <AuthScreen role="landlord" admin />;
  if (path === '/reset-password') return <ResetPasswordPage signedIn={Boolean(session)} />;
  if (path === LEGACY_STAFF_PATH || path === LEGACY_TEAM_INVITE_PATH) {
    window.location.replace(portalPaths.landlord);
    return <PortalLoading />;
  }
  const entry: PortalRole = path === portalPaths.tenant ? 'tenant' : 'landlord';
  if (!session) return <AuthScreen role={entry} initialMode={path === '/signup' ? 'signup' : 'signin'} />;
  return <SignedInPortal key={session.user.id} entry={entry}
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

  function goTo(href: string) {
    const nextUrl = new URL(href, window.location.href);
    window.history.pushState(null, '', nextUrl.href);
    setNavigation({ url: nextUrl, scroll: 'link' });
  }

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
      {page === 'guide' && <GuidePage signedIn={signedIn} />}
      {page === 'notices' && <NoticesPage key={url.search} />}
      {page === 'links' && <ReferenceSitesPage />}
      {page === 'install' && <InstallPage />}
      {page === 'qna' && <BoardPage search={url.search} navigate={goTo} />}
      {(page === 'privacy' || page === 'terms') && <LegalPage kind={page} />}
    </MarketingLayout>
  );
}

function SignedInPortal({ entry, managed, path }: { entry: PortalRole; managed: boolean; path: string }) {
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

  const destination = context ? defaultPortal(context) : null;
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
  return <AppShell siteAdmin={context?.is_site_admin === true} />;
}

function PortalLoading() {
  return <PageLoading />;
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
      <ScrollTopButton />
    </AuthProvider>
  );
}
