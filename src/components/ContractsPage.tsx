import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronRight, FileText, KeyRound, Plus, Trash2, UserRound } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { ContractPortalSection } from '@/components/ContractPortalSection';
import { ContractHandover } from '@/components/ContractHandover';
import { ContractFiles } from '@/components/ContractFiles';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { formatKRW, formatDate, daysUntil } from '@/lib/format';
import { contractPhase, hasOverlappingContract } from '@/lib/contracts';
import { supabase } from '@/lib/supabase';
import type { Building, Contract, Unit } from '@/lib/types';

interface ContractsPageProps {
  contracts: Contract[];
  units: Unit[];
  buildings: Building[];
  today: string;
  reload: () => Promise<void>;
}

const phaseLabels = {
  current: '계약중',
  scheduled: '계약 예정',
  expired: '만료',
  terminated: '종료',
};

export function ContractsPage({ contracts, units, buildings, today, reload }: ContractsPageProps) {
  const [modal, setModal] = useState<Contract | 'new' | null>(null);
  const [view, setView] = useState<Contract | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const unitById = new Map(units.map((u) => [u.id, u]));
  const buildingByUnit = new Map(units.map((u) => [u.id, buildings.find((b) => b.id === u.building_id)]));
  const sorted = [...contracts].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return a.end_date.localeCompare(b.end_date);
  });

  async function deleteContract(id: string) {
    if (!confirm('계약과 관련 납부·정산·수리 내역 및 계약서 파일이 모두 삭제됩니다. 계속할까요?')) return;
    setBusy(true);
    setActionError(null);
    const { data, error } = await supabase.from('contracts').delete().eq('id', id).select('id').maybeSingle();
    setBusy(false);
    if (!data) {
      setActionError(error?.message ?? '삭제할 계약을 찾을 수 없습니다.');
      return;
    }
    setView(null);
    await reload();
  }

  async function terminateContract(c: Contract) {
    if (!confirm('계약을 종료 처리할까요? 납부 내역은 보존됩니다.')) return;
    setBusy(true);
    setActionError(null);
    const { data, error } = await supabase.from('contracts').update({ status: 'terminated' })
      .eq('id', c.id).eq('status', 'active').select('id').maybeSingle();
    setBusy(false);
    if (!data) {
      setActionError(error?.message ?? '계약 상태가 변경되었습니다. 목록을 새로고침해 주세요.');
      return;
    }
    setView(null);
    await reload();
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900">계약 관리</h1>
        <Button onClick={() => setModal('new')} className="!px-3 !py-2">
          <Plus className="h-4 w-4" />
          새 계약
        </Button>
      </div>

      {sorted.length === 0 ? (
        <div className="rounded-2xl bg-white p-10 text-center shadow-sm">
          <FileText className="mx-auto h-10 w-10 text-gray-300" />
          <p className="mt-3 text-sm text-gray-500">등록된 계약이 없습니다.</p>
          <p className="text-xs text-gray-400">호실에 세입자 계약을 등록해 보세요.</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {sorted.map((c) => {
            const unit = unitById.get(c.unit_id);
            const building = unit ? buildingByUnit.get(c.unit_id) : undefined;
            const phase = contractPhase(c, today);
            const d = daysUntil(c.end_date, today);
            return (
              <button
                key={c.id}
                onClick={() => { setActionError(null); setView(c); }}
                className="rounded-2xl bg-white p-4 text-left shadow-sm hover:shadow-md transition-shadow"
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${c.status === 'active' ? 'bg-blue-50' : 'bg-gray-100'}`}>
                      <UserRound className={`h-5 w-5 ${c.status === 'active' ? 'text-blue-600' : 'text-gray-400'}`} />
                    </div>
                    <div>
                      <p className="font-bold text-gray-900">{c.tenant_name}</p>
                      <p className="text-xs text-gray-400">
                        {building?.name ?? ''} {unit ? `${unit.room_number}호` : ''}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-5 w-5 text-gray-300" />
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <p className="text-sm font-semibold text-gray-900">
                    월 {formatKRW(c.monthly_rent + c.maintenance_fee)}
                  </p>
                  {phase === 'current' ? (
                    d <= 30 ? (
                      <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-600">
                        만료 D-{d}
                      </span>
                    ) : (
                      <span className="rounded-full bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-700">
                        계약중
                      </span>
                    )
                  ) : (
                    <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-500">
                      {phaseLabels[phase]}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-gray-400">
                  {formatDate(c.start_date)} ~ {formatDate(c.end_date)}
                </p>
              </button>
            );
          })}
        </div>
      )}

      {/* 계약 상세 */}
      <Modal open={!!view} title="계약 상세" onClose={() => setView(null)}>
        {view && (
          <ContractDetailTabs key={view.id} account={<ContractPortalSection contractId={view.id} section="account" tenantName={view.tenant_name} />} summary={(
            <div className="rounded-xl bg-blue-50 p-4">
              <p className="text-base font-bold text-blue-900">{view.tenant_name}</p>
              <p className="mt-0.5 text-xs text-blue-700">
                {(() => {
                  const u = unitById.get(view.unit_id);
                  const b = u ? buildings.find((bd) => bd.id === u.building_id) : undefined;
                  return `${b?.name ?? ''} ${u ? `${u.room_number}호` : ''}`;
                })()}
              </p>
              <p className="mt-1 text-sm text-blue-800">{view.tenant_phone || '연락처 미등록'}</p>
            </div>
          )}>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <DetailItem label="보증금" value={formatKRW(view.deposit)} />
              <DetailItem label="월세" value={formatKRW(view.monthly_rent)} />
              <DetailItem label="관리비" value={formatKRW(view.maintenance_fee)} />
              <DetailItem label="납부일" value={`매월 ${view.payment_day}일`} />
              <DetailItem label="계약 기간" value={`${formatDate(view.start_date)} ~ ${formatDate(view.end_date)}`} />
              <DetailItem
                label="상태"
                value={phaseLabels[contractPhase(view, today)]}
              />
            </dl>
            {view.memo && <p className="rounded-xl bg-gray-50 p-3 text-sm text-gray-600">{view.memo}</p>}
            <div key={view.id} className="space-y-2">
              <details className="rounded-xl border border-gray-200 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-gray-900">세입자 수리 요청</summary>
                <div className="mt-3"><ContractPortalSection contractId={view.id} section="repairs" /></div>
              </details>
              <details className="rounded-xl border border-gray-200 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-gray-900">입주·퇴거 및 보증금 정산</summary>
                <div className="mt-3"><ContractHandover contract={view} /></div>
              </details>
              <details className="rounded-xl border border-gray-200 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-gray-900">계약서 파일</summary>
                <div className="mt-3"><ContractFiles contractId={view.id} /></div>
              </details>
            </div>
            {actionError && <p role="alert" className="text-sm text-red-600">{actionError}</p>}
            <div className="flex gap-2 border-t border-gray-100 pt-4">
              <Button variant="ghost" disabled={busy} onClick={() => { setModal(view); setView(null); }} className="flex-1">
                수정
              </Button>
              {view.status === 'active' && (
                <Button variant="secondary" disabled={busy} onClick={() => terminateContract(view)}>
                  계약 종료
                </Button>
              )}
              <Button variant="danger" disabled={busy} aria-label="계약 삭제" onClick={() => deleteContract(view.id)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </ContractDetailTabs>
        )}
      </Modal>

      {/* 계약 등록/수정 */}
      {modal && (
        <ContractForm
          existing={modal === 'new' ? null : modal}
          contracts={contracts}
          units={units}
          buildings={buildings}
          onClose={() => setModal(null)}
          onSaved={async () => {
            setModal(null);
            await reload();
          }}
        />
      )}
    </div>
  );
}

const detailTabs = [
  { id: 'details', label: '계약 정보', icon: FileText },
  { id: 'account', label: '세입자 계정 발급', icon: KeyRound },
] as const;

type DetailTab = typeof detailTabs[number]['id'];

function ContractDetailTabs({ account, summary, children }: { account: ReactNode; summary: ReactNode; children: ReactNode }) {
  const [tab, setTab] = useState<DetailTab>('details');
  const [accountVisited, setAccountVisited] = useState(false);
  const id = useId();

  function select(nextTab: DetailTab) {
    setTab(nextTab);
    if (nextTab === 'account') setAccountVisited(true);
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, current: DetailTab) {
    const next = event.key === 'Home' ? 'details' : event.key === 'End' ? 'account'
      : event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? (current === 'details' ? 'account' : 'details') : null;
    if (!next) return;
    event.preventDefault();
    select(next);
    document.getElementById(`${id}-${next}-tab`)?.focus();
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="계약 상세 메뉴" className="grid grid-cols-2 gap-2">
        {detailTabs.map(({ id: name, label, icon: Icon }) => (
          <button
            key={name}
            type="button"
            id={`${id}-${name}-tab`}
            role="tab"
            aria-selected={tab === name}
            aria-controls={`${id}-${name}-panel`}
            tabIndex={tab === name ? 0 : -1}
            onClick={() => select(name)}
            onKeyDown={(event) => onTabKeyDown(event, name)}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
              tab === name ? 'border-blue-600 bg-blue-600 text-white' : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
            }`}
          >
            <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />{label}
          </button>
        ))}
      </div>
      {summary}
      <div id={`${id}-details-panel`} role="tabpanel" aria-labelledby={`${id}-details-tab`} tabIndex={0} hidden={tab !== 'details'} className="space-y-4">
        {children}
      </div>
      <div id={`${id}-account-panel`} role="tabpanel" aria-labelledby={`${id}-account-tab`} tabIndex={0} hidden={tab !== 'account'}>
        {accountVisited && account}
      </div>
    </div>
  );
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-gray-100 p-3">
      <dt className="text-xs text-gray-400">{label}</dt>
      <dd className="mt-0.5 font-semibold text-gray-900">{value}</dd>
    </div>
  );
}

function ContractForm({
  existing,
  contracts,
  units,
  buildings,
  onClose,
  onSaved,
}: {
  existing: Contract | null;
  contracts: Contract[];
  units: Unit[];
  buildings: Building[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [unitId, setUnitId] = useState(existing?.unit_id ?? units[0]?.id ?? '');
  const [tenantName, setTenantName] = useState(existing?.tenant_name ?? '');
  const [tenantPhone, setTenantPhone] = useState(existing?.tenant_phone ?? '');
  const [deposit, setDeposit] = useState(String(existing?.deposit ?? ''));
  const [monthlyRent, setMonthlyRent] = useState(String(existing?.monthly_rent ?? ''));
  const [maintenanceFee, setMaintenanceFee] = useState(String(existing?.maintenance_fee ?? '0'));
  const [startDate, setStartDate] = useState(existing?.start_date ?? '');
  const [endDate, setEndDate] = useState(existing?.end_date ?? '');
  const [paymentDay, setPaymentDay] = useState(String(existing?.payment_day ?? 25));
  const [memo, setMemo] = useState(existing?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (!unitId) {
      setError('계약할 호실을 선택해 주세요. 먼저 건물과 호실을 등록해 주세요.');
      return;
    }
    if (!tenantName.trim() || !startDate || !endDate) {
      setError('세입자 이름과 계약 기간을 입력해 주세요.');
      return;
    }
    if (endDate <= startDate) {
      setError('계약 종료일은 시작일 이후여야 합니다.');
      return;
    }
    const overlapMessage = '이 호실에 계약 기간이 겹치는 계약이 이미 있습니다.';
    if (existing?.status !== 'terminated' && hasOverlappingContract(contracts, unitId, startDate, endDate, existing?.id)) {
      setError(overlapMessage);
      return;
    }
    setBusy(true);
    setError(null);
    const values = {
      unit_id: unitId,
      tenant_name: tenantName.trim(),
      tenant_phone: tenantPhone.trim(),
      deposit: parseInt(deposit.replace(/\D/g, ''), 10) || 0,
      monthly_rent: parseInt(monthlyRent.replace(/\D/g, ''), 10) || 0,
      maintenance_fee: parseInt(maintenanceFee.replace(/\D/g, ''), 10) || 0,
      start_date: startDate,
      end_date: endDate,
      payment_day: parseInt(paymentDay, 10) || 25,
      memo: memo.trim(),
    };
    const query = existing
      ? supabase.from('contracts').update(values).eq('id', existing.id).eq('status', existing.status)
      : supabase.from('contracts').insert(values);
    const { data, error: err } = await query.select('id').maybeSingle();
    setBusy(false);
    if (!data) {
      setError(err?.code === '23P01' ? overlapMessage : err?.message ?? '계약이 변경되었습니다. 목록을 새로고침해 주세요.');
      return;
    }
    await onSaved();
  }

  return (
    <Modal open title={existing ? '계약 수정' : '새 계약 등록'} onClose={onClose}>
      <div className="space-y-4">
        <Field label="호실 선택" required>
          <Select value={unitId} onChange={(e) => setUnitId(e.target.value)}>
            <option value="" disabled>
              호실을 선택하세요
            </option>
            {buildings.flatMap((b) =>
              units
                .filter((u) => u.building_id === b.id)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {b.name} · {u.room_number}호
                  </option>
                ))
            )}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="세입자 이름" required>
            <Input value={tenantName} onChange={(e) => setTenantName(e.target.value)} placeholder="홍길동" />
          </Field>
          <Field label="연락처">
            <Input
              type="tel"
              value={tenantPhone}
              onChange={(e) => setTenantPhone(e.target.value)}
              placeholder="010-1234-5678"
            />
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="보증금">
            <Input
              inputMode="numeric"
              value={deposit}
              onChange={(e) => setDeposit(e.target.value.replace(/\D/g, ''))}
              placeholder="0"
              suffix="원"
            />
          </Field>
          <Field label="월세">
            <Input
              inputMode="numeric"
              value={monthlyRent}
              onChange={(e) => setMonthlyRent(e.target.value.replace(/\D/g, ''))}
              placeholder="0"
              suffix="원"
            />
          </Field>
          <Field label="관리비">
            <Input
              inputMode="numeric"
              value={maintenanceFee}
              onChange={(e) => setMaintenanceFee(e.target.value.replace(/\D/g, ''))}
              placeholder="0"
              suffix="원"
            />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="계약 시작일" required>
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="계약 종료일" required>
            <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </Field>
        </div>
        <Field label="매월 납부일">
          <Select value={paymentDay} onChange={(e) => setPaymentDay(e.target.value)}>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                매월 {d}일
              </option>
            ))}
          </Select>
        </Field>
        <Field label="메모">
          <Textarea rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="계약 특이사항" />
        </Field>
        {error && <p className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-600">{error}</p>}
        <div className="flex gap-2 pt-2">
          <Button variant="ghost" className="flex-1" onClick={onClose}>
            취소
          </Button>
          <Button className="flex-1" onClick={handleSave} disabled={busy}>
            {busy ? '저장 중...' : '저장'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
