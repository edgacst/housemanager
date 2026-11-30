export type PortalRole = 'landlord' | 'tenant';

export const portalPaths: Record<PortalRole, string> = { landlord: '/app', tenant: '/tenant' };

/** 예전 직원 포털 주소. 직원은 팀원으로 바뀌어 임대인 관리 화면(/app)을 쓴다. */
export const LEGACY_STAFF_PATH = '/staff';

export interface PortalContext {
  owns_buildings: boolean;
  is_team_member?: boolean;
  has_tenant_contract: boolean;
  is_site_admin: boolean;
}

/** 건물을 가진 대표와 팀원은 관리 화면, 세입자 계약만 있으면 세입자 포털로 보낸다. */
export function defaultPortal(context: PortalContext): PortalRole {
  if (context.owns_buildings) return 'landlord';
  if (context.has_tenant_contract) return 'tenant';
  return 'landlord';
}
