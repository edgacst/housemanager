import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from '@/lib/auth';
import { defaultPortal, portalPaths, type PortalContext, type PortalRole } from '@/lib/portalEntry';
import { supabase } from '@/lib/supabase';
import { AuthScreen } from '@/components/AuthScreen';
import { LandingPage } from '@/components/LandingPage';
import { FeatureDetailsPage } from '@/components/FeatureDetailsPage';
import { AppShell } from '@/components/AppShell';
import { Button } from '@/components/forms';
import { TenantPortal } from '@/components/TenantPortal';
import { StaffPortal } from '@/components/StaffPortal';

function Gate() {
  const { session, loading } = useAuth();

  const path = window.location.pathname.replace(/\/$/, '') || '/';
  if (path === '/') return <LandingPage user={session?.user ?? null} />;
  if (path === '/features') return <FeatureDetailsPage signedIn={Boolean(session)} />;
  if (loading) return <PortalLoading />;
  const tenant = path === portalPaths.tenant;
  const staff = path === portalPaths.staff;
  const entry = staff ? 'staff' : tenant ? 'tenant' : 'landlord';
  if (!session) return <AuthScreen role={entry} initialMode={path === '/signup' ? 'signup' : 'signin'} />;
  return <SignedInPortal key={session.user.id} entry={entry} preference={session.user.user_metadata.portal_role}
    managed={session.user.app_metadata.managed_tenant === true} path={path} />;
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
  return <AppShell />;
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
