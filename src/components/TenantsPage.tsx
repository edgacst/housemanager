import { useMemo, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Field, Input } from '@/components/forms';
import { ContractLink } from '@/components/ContractLink';
import { contractPhase, contractTermsAt } from '@/lib/contracts';
import { formatBuildingRoom, formatDate, formatKRW, formatPhone } from '@/lib/format';
import { currentJeonseLeases, currentMonthlyLeases, groupTenants, type TenantPhase } from '@/lib/tenants';
import { contractPhaseKey, statusBadge } from '@/lib/statusTones';
import type { Building, Contract, Unit } from '@/lib/types';

const phaseLabels = { current: '입주 중', scheduled: '입주 예정', previous: '이전 임차인' } as const;
const phaseOrder: TenantPhase[] = ['current', 'scheduled', 'previous'];
const leasePhaseLabels = { current: '입주 중', scheduled: '입주 예정', expired: '만료', terminated: '종료' };
const tenantViews = {
  tenants: { title: '임차인 목록', empty: '등록된 임차인이 없습니다.' },
  'monthly-tenants': { title: '월세 임차인', empty: '현재 월세 임차인이 없습니다.' },
  'jeonse-tenants': { title: '전세 임차인', empty: '현재 전세 임차인이 없습니다.' },
};

export type TenantView = keyof typeof tenantViews;

interface TenantsPageProps {
  buildings: Building[];
  units: Unit[];
  contracts: Contract[];
  today: string;
  view: TenantView;
  backAction: ReactNode;
}

export function TenantsPage({ buildings, units, contracts, today, view, backAction }: TenantsPageProps) {
  const [search, setSearch] = useState('');
  const { title, empty } = tenantViews[view];
  const tenants = useMemo(() => {
    const selected = view === 'monthly-tenants' ? currentMonthlyLeases(contracts, today)
      : view === 'jeonse-tenants' ? currentJeonseLeases(contracts, today) : contracts;
    return groupTenants(selected, today)
      .sort((a, b) => phaseOrder.indexOf(a.phase) - phaseOrder.indexOf(b.phase) || a.name.localeCompare(b.name, 'ko-KR'));
  }, [contracts, view, today]);
  const jeonse = view === 'jeonse-tenants';
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const buildingNames = new Map(buildings.map((building) => [building.id, building.name]));

  function location(contract: Contract) {
    const unit = unitById.get(contract.unit_id);
    return formatBuildingRoom(buildingNames.get(unit?.building_id ?? ''), unit?.room_number);
  }

  const keyword = search.trim().normalize().toLocaleLowerCase('ko-KR');
  const phoneDigits = /^[\d+\s()-]+$/.test(keyword) ? keyword.replace(/\D/g, '') : '';
  const visible = keyword ? tenants.filter((tenant) => tenant.name.toLocaleLowerCase('ko-KR').includes(keyword)
    || (phoneDigits && tenant.phone.replace(/\D/g, '').includes(phoneDigits))
    || tenant.contracts.some((contract) => location(contract).normalize().toLocaleLowerCase('ko-KR').includes(keyword))) : tenants;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
          <span className="text-sm text-gray-600">{visible.length.toLocaleString('ko-KR')}명</span>
        </div>
        {backAction}
      </div>
      {jeonse && <p className="text-sm text-gray-600">보증금이 있고 월세가 0원인 현재 계약을 표시합니다.</p>}
      <div className="max-w-md">
        <Field label="임차인 검색">
          <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="이름, 연락처, 건물 또는 호실" />
        </Field>
      </div>

      {visible.length === 0 ? (
        <p data-tone="mint" className="tinted-card rounded-2xl p-8 text-center text-sm text-gray-600 shadow-sm">
          {keyword ? '검색 조건에 맞는 임차인이 없습니다.' : empty}
        </p>
      ) : (
        <ul className="space-y-3">
          {visible.map((tenant) => (
            <li key={tenant.id} data-tone={tenant.phase === 'previous' ? 'slate' : tenant.phase === 'scheduled' ? 'blue' : jeonse ? 'gold' : view === 'monthly-tenants' ? 'violet' : 'mint'}
              className="tinted-card rounded-2xl p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 break-words">
                  <h2 className="font-bold text-gray-900">{tenant.name || '이름 미등록'}</h2>
                  <p className="mt-0.5 text-sm text-gray-600">{tenant.phone ? formatPhone(tenant.phone) : '연락처 미등록'}</p>
                  {tenant.email && <p className="text-sm text-gray-600 [overflow-wrap:anywhere]">{tenant.email}</p>}
                </div>
                <span className={statusBadge(contractPhaseKey(tenant.phase))}>{phaseLabels[tenant.phase]}</span>
              </div>
              <ul className="tint-divider mt-3 divide-y divide-slate-200/70 border-t">
                {tenant.contracts.map((contract) => {
                  const terms = contractTermsAt(contract, today);
                  return (
                    <li key={contract.id} className="py-1 last:pb-0">
                      <ContractLink contractId={contract.id} label={`${tenant.name} ${location(contract)} 계약 상세 보기`}
                        className="-mx-2 flex w-[calc(100%+1rem)] flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2 py-1.5">
                      <div className="min-w-0 break-words">
                        <p className="text-sm font-semibold text-gray-900">{location(contract)}</p>
                        <p className="mt-0.5 text-xs text-gray-600">
                          {formatDate(contract.start_date)} ~ {formatDate(contract.end_date)}
                          {tenant.contracts.length > 1 && ` · ${leasePhaseLabels[contractPhase(contract, today)]}`}
                        </p>
                      </div>
                      <div>
                        <p className="text-sm text-gray-700">
                          {jeonse ? '보증금' : '월세'} <strong className="text-gray-900">{formatKRW(jeonse ? terms.deposit : terms.monthly_rent)}</strong>
                          {terms.maintenance_fee > 0 && ` · 관리비 ${formatKRW(terms.maintenance_fee)}`}
                        </p>
                        {view === 'monthly-tenants' && <p className="mt-0.5 text-xs text-gray-600">납부일 매월 {contract.payment_day}일</p>}
                      </div>
                      <ChevronRight aria-hidden="true" className="tint-accent ml-auto h-4 w-4 shrink-0" />
                      </ContractLink>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
