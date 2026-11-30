import { contractPhase, contractTermsAt } from '@/lib/contracts';
import type { Contract } from '@/lib/types';

const phasePriority = { previous: 0, scheduled: 1, current: 2 };

/** 이메일 앞뒤 공백을 지우고 소문자로 맞춘다. 비어 있으면 ''를, 형식이 틀리면 null을 돌려준다. */
export function normalizeEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  if (!email) return '';
  return email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null;
}
export type TenantPhase = keyof typeof phasePriority;

interface Tenant {
  id: string;
  name: string;
  phone: string;
  email: string;
  phase: TenantPhase;
  contracts: Contract[];
}

export function groupTenants(contracts: Contract[], today: string): Tenant[] {
  const tenants = new Map<string, Tenant>();
  for (const contract of contracts) {
    const name = contract.tenant_name.trim().normalize();
    const phone = contract.tenant_phone.replace(/\D/g, '').replace(/^82(?=10\d{8}$)/, '0');
    // Keep people with the same name separate when they have no phone number.
    const id = name && phone ? JSON.stringify([name, phone]) : contract.id;
    const phase = contractPhase(contract, today);
    const tenantPhase = phase === 'expired' || phase === 'terminated' ? 'previous' : phase;
    const existing = tenants.get(id);
    if (existing) {
      existing.contracts.push(contract);
      if (!existing.email && contract.tenant_email) existing.email = contract.tenant_email;
      if (phasePriority[tenantPhase] > phasePriority[existing.phase]) existing.phase = tenantPhase;
    } else {
      tenants.set(id, { id, name, phone: contract.tenant_phone, email: contract.tenant_email ?? '', phase: tenantPhase, contracts: [contract] });
    }
  }
  return [...tenants.values()];
}

export function currentMonthlyLeases(contracts: Contract[], today: string): Contract[] {
  return contracts.filter((contract) => contractPhase(contract, today) === 'current' && contractTermsAt(contract, today).monthly_rent > 0);
}

export function currentJeonseLeases(contracts: Contract[], today: string): Contract[] {
  return contracts.filter((contract) => {
    const terms = contractTermsAt(contract, today);
    return contractPhase(contract, today) === 'current' && terms.monthly_rent === 0 && terms.deposit > 0;
  });
}
