export type PortalRole = 'landlord' | 'tenant' | 'staff';

export const portalPaths: Record<PortalRole, string> = { landlord: '/app', tenant: '/tenant', staff: '/staff' };

export interface PortalContext {
  owns_buildings: boolean;
  has_tenant_contract: boolean;
  has_staff_assignment: boolean;
  is_site_admin: boolean;
}

export function defaultPortal(context: PortalContext, preference: unknown): PortalRole {
  if (context.owns_buildings) return 'landlord';
  if (context.has_staff_assignment && (!context.has_tenant_contract || preference === 'staff')) return 'staff';
  if (context.has_tenant_contract) return 'tenant';
  return 'landlord';
}
