import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronRight, FileText, KeyRound, Plus, Trash2, UserRound } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { ContractPortalSection } from '@/components/ContractPortalSection';
import { ContractHandover } from '@/components/ContractHandover';
import { ContractFiles } from '@/components/ContractFiles';
import { RenewalForm, RenewalHistory } from '@/components/ContractRenewals';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { formatKRW, formatDate, daysUntil, formatBuildingRoom } from '@/lib/format';
import { contractPhase, contractTermsAt, hasOverlappingContract } from '@/lib/contracts';
import { normalizeEmail } from '@/lib/tenants';
import { uploadContractFile } from '@/lib/contractFiles';
import { supabase } from '@/lib/supabase';
import type { Building, Contract, Unit } from '@/lib/types';
import { useTeamAccess } from '@/lib/teamAccess';
import { useFreePlan } from '@/lib/planAccess';
import { contractPhaseKey, statusBadge } from '@/lib/statusTones';
import { splitVat } from '@/lib/vatReport';

interface ContractsPageProps {
  contracts: Contract[];
  units: Unit[];
  buildings: Building[];
  today: string;
  reload: (showLoading?: boolean) => Promise<void>;
  /** 다른 목록에서 계약 상세만 띄울 때: 이 계약의 상세 창만 보여 주고, 모든 창이 닫히면 onDetailClose를 부른다. */
  detailId?: string;
  onDetailClose?: () => void;
}

const phaseLabels = {
  current: '계약 중',
  scheduled: '계약 예정',
  expired: '만료',
  terminated: '종료 처리됨',
};

export function ContractsPage({ contracts, units, buildings, today, reload, detailId, onDetailClose }: ContractsPageProps) {
  // 무료 플랜: 세입자 계정·수리 요청·입주퇴거 정산 없이 계약 정보와 계약서 파일만
  const free = useFreePlan();
  const canManage = useTeamAccess().can('manage');
  const [modal, setModal] = useState<Contract | 'new' | null>(null);
  const [viewId, setViewId] = useState<string | null>(detailId ?? null);
  const [renewing, setRenewing] = useState<Contract | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [attachment, setAttachment] = useState<File | null>(null);
  const [attachmentRevision, setAttachmentRevision] = useState(0);
  const [savingAttachment, setSavingAttachment] = useState(false);
  const detailBusy = busy || savingAttachment;
  const view = contracts.find((contract) => contract.id === viewId);
  const terms = view ? contractTermsAt(view, today) : null;

  const unitById = new Map(units.map((u) => [u.id, u]));
  const buildingByUnit = new Map(units.map((u) => [u.id, buildings.find((b) => b.id === u.building_id)]));
  const sorted = [...contracts].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return a.end_date.localeCompare(b.end_date);
  });

  const detailOnly = detailId !== undefined;
  const nothingOpen = !view && !modal && !renewing;
  useEffect(() => {
    if (detailOnly && nothingOpen) onDetailClose?.();
  }, [detailOnly, nothingOpen, onDetailClose]);

  function showDetail(id: string | null) {
    setAttachment(null);
    setViewId(id);
  }

  async function editOrSaveAttachment(contract: Contract) {
    if (detailBusy) return;
    if (!attachment) {
      setModal(contract);
      showDetail(null);
      return;
    }

    setSavingAttachment(true);
    setActionError(null);
    setNotice('');
    try {
      await uploadContractFile(contract.id, attachment);
      setAttachment(null);
      setAttachmentRevision((current) => current + 1);
      setNotice('계약서 파일을 저장했습니다.');
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '계약서 파일을 저장하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setSavingAttachment(false);
    }
  }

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
    showDetail(null);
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
    showDetail(null);
    await reload();
  }

  return (
    <div className={detailOnly ? 'contents' : 'space-y-5'}>
      {!detailOnly && <>
      <div className="flex items-start justify-between">
        <h1 className="text-2xl font-bold text-gray-900">계약 관리</h1>
        {canManage && <Button onClick={() => setModal('new')} className="!px-3 !py-2">
          <Plus className="h-4 w-4" />
          새 계약
        </Button>}
      </div>

      {sorted.length === 0 ? (
        <div data-tone="indigo" className="tinted-card rounded-2xl p-10 text-center shadow-sm">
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
            const current = contractTermsAt(c, today);
            const d = daysUntil(c.end_date, today);
            return (
              <button
                key={c.id}
                onClick={() => { setActionError(null); setNotice(''); showDetail(c.id); }}
                data-tone={phase === 'current' ? 'indigo' : phase === 'scheduled' ? 'blue' : 'slate'}
                className="tinted-card rounded-2xl p-4 text-left shadow-sm transition hover:shadow-md focus-visible:outline-indigo-600"
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="tint-icon flex h-10 w-10 items-center justify-center rounded-xl">
                      <UserRound className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="font-bold text-gray-900">{c.tenant_name}</p>
                      <p className="text-xs text-gray-600">
                        {building?.name ?? ''} {unit ? `${unit.room_number}호` : ''}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="tint-accent h-5 w-5" />
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <p className="text-sm font-semibold text-gray-900">
                    월 {formatKRW(current.monthly_rent + current.maintenance_fee)}
                  </p>
                  {phase === 'current' ? (
                    d <= 30 ? (
                      <span className={statusBadge('expiring')}>
                        만료 D-{d}
                      </span>
                    ) : (
                      <span className={statusBadge('active')}>
                        계약 중
                      </span>
                    )
                  ) : (
                    <span className={statusBadge(contractPhaseKey(phase))}>
                      {phaseLabels[phase]}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-gray-600">
                  {formatDate(c.start_date)} ~ {formatDate(c.end_date)}
                </p>
              </button>
            );
          })}
        </div>
      )}

      </>}

      {/* 계약 상세 */}
      <Modal open={!!view} title="계약 상세" onClose={() => { if (!savingAttachment) showDetail(null); }}>
        {view && terms && (
          <ContractDetailTabs key={view.id} account={free ? null : <ContractPortalSection contractId={view.id} section="account" tenantName={view.tenant_name} readOnly={!canManage} />} summary={(
            <div data-tone="indigo" className="tinted-card rounded-xl p-4">
              <p className="text-base font-bold text-blue-900">{view.tenant_name}</p>
              <p className="mt-0.5 text-xs text-blue-700">
                {(() => {
                  const u = unitById.get(view.unit_id);
                  const b = u ? buildings.find((bd) => bd.id === u.building_id) : undefined;
                  return `${b?.name ?? ''} ${u ? `${u.room_number}호` : ''}`;
                })()}
              </p>
              <p className="mt-1 text-sm text-blue-800">{view.tenant_phone || '연락처 미등록'}</p>
              {view.tenant_email && <p className="text-sm text-blue-800 [overflow-wrap:anywhere]">{view.tenant_email}</p>}
              {view.tenant_occupation && <p className="text-sm text-blue-800">직업 {view.tenant_occupation}</p>}
              {(view.emergency_contact_name || view.emergency_contact_phone) && (
                <p className="text-sm text-blue-800">비상연락처 {[view.emergency_contact_name, view.emergency_contact_phone].filter(Boolean).join(' · ')}</p>
              )}
            </div>
          )}>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <DetailItem label="보증금" value={formatKRW(terms.deposit)} tone="violet" />
              <DetailItem label="월세" value={formatKRW(terms.monthly_rent)} tone="sky" />
              <DetailItem label="관리비" value={formatKRW(terms.maintenance_fee)} tone="teal" />
              <DetailItem label="납부일" value={`매월 ${view.payment_day}일`} tone="gold" />
              <DetailItem label="계약 기간" value={`${formatDate(view.start_date)} ~ ${formatDate(view.end_date)}`} tone="indigo" />
              <DetailItem
                label="상태"
                value={phaseLabels[contractPhase(view, today)]}
              />
              <DetailItem label="부가세" value={view.vat_type === 'taxable'
                ? `과세 · 공급가액 ${formatKRW(splitVat(terms.monthly_rent + terms.maintenance_fee).supply)} + 세액 ${formatKRW(splitVat(terms.monthly_rent + terms.maintenance_fee).vat)}`
                : '면세 (주거용)'} tone="violet" />
              <DetailItem label="확정일자" value={view.fixed_date ? formatDate(view.fixed_date) : '미기록'} tone="teal" />
              <DetailItem label="전입신고" value={view.move_in_reported_on ? formatDate(view.move_in_reported_on) : '미기록'} tone="sky" />
            </dl>
            {view.special_terms && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">
                <p className="text-xs font-semibold text-amber-900">특약사항</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-gray-800">{view.special_terms}</p>
              </div>
            )}
            <RenewalHistory contract={view} today={today} disabled={detailBusy || !canManage} onRenew={() => { setRenewing(view); showDetail(null); }} />
            {view.memo && <p className="rounded-xl bg-gray-50 p-3 text-sm text-gray-600">{view.memo}</p>}
            <div key={view.id} className="space-y-2">
              {!free && <>
              <details className="rounded-xl border border-gray-200 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-gray-900">세입자 수리 요청</summary>
                <div className="mt-3"><ContractPortalSection contractId={view.id} section="repairs" readOnly={!canManage} /></div>
              </details>
              <details className="rounded-xl border border-gray-200 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-gray-900">입주·퇴거 및 보증금 정산</summary>
                <div className="mt-3">
                  {/* 관리 권한이 없으면 입주·퇴거 기록과 보증금 정산은 보기만 한다. */}
                  <fieldset disabled={!canManage} className="min-w-0">
                    <ContractHandover key={view.id} contract={{ ...view, deposit: terms.deposit }}
                      location={formatBuildingRoom(buildingByUnit.get(view.unit_id)?.name, unitById.get(view.unit_id)?.room_number)} />
                  </fieldset>
                </div>
              </details>
              </>}
              <details className="rounded-xl border border-gray-200 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-gray-900">계약서 파일</summary>
                <div className="mt-3">
                  <ContractFiles
                    readOnly={!canManage}
                    contractId={view.id} attachmentRevision={attachmentRevision} hasAttachment={attachment !== null} disabled={detailBusy}
                    onFileChange={(file) => {
                      setAttachment(file);
                      setActionError(null);
                      setNotice('');
                    }}
                  />
                </div>
              </details>
            </div>
            {actionError && <p role="alert" className="text-sm text-red-600">{actionError}</p>}
            {notice && <p role="status" className="text-sm font-medium text-emerald-700">{notice}</p>}
            {canManage && <div className="flex gap-2 border-t border-gray-100 pt-4">
              <Button type="button" variant={attachment ? 'primary' : 'ghost'} disabled={detailBusy}
                onClick={() => void editOrSaveAttachment(view)} className="flex-1">
                {savingAttachment ? '저장 중…' : attachment ? '첨부 저장' : '수정'}
              </Button>
              {view.status === 'active' && (
                <Button variant="secondary" disabled={detailBusy} onClick={() => terminateContract(view)}>
                  계약 종료
                </Button>
              )}
              <Button variant="danger" disabled={detailBusy} aria-label="계약 삭제" onClick={() => deleteContract(view.id)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>}
          </ContractDetailTabs>
        )}
      </Modal>

      {renewing && <RenewalForm contract={renewing} onClose={() => { setRenewing(null); showDetail(renewing.id); }} onSaved={async () => {
        await reload(false);
        setRenewing(null);
        showDetail(renewing.id);
        setNotice('계약 갱신을 저장했습니다.');
      }} />}

      {/* 계약 등록/수정 */}
      {modal && (
        <ContractForm
          existing={modal === 'new' ? null : modal}
          contracts={contracts}
          units={units}
          buildings={buildings}
          today={today}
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
      {account !== null && <div role="tablist" aria-label="계약 상세 메뉴" className="grid grid-cols-2 gap-2">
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
      </div>}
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

function DetailItem({ label, value, tone = 'slate' }: { label: string; value: string; tone?: string }) {
  return (
    <div data-tone={tone} className="tinted-card rounded-xl p-3">
      <dt className="tint-accent text-xs">{label}</dt>
      <dd className="mt-0.5 font-semibold text-gray-900">{value}</dd>
    </div>
  );
}

function ContractForm({
  existing,
  contracts,
  units,
  buildings,
  today,
  onClose,
  onSaved,
}: {
  existing: Contract | null;
  contracts: Contract[];
  units: Unit[];
  buildings: Building[];
  today: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [unitId, setUnitId] = useState(existing?.unit_id ?? units[0]?.id ?? '');
  const [tenantName, setTenantName] = useState(existing?.tenant_name ?? '');
  const [tenantPhone, setTenantPhone] = useState(existing?.tenant_phone ?? '');
  const [tenantEmail, setTenantEmail] = useState(existing?.tenant_email ?? '');
  const [deposit, setDeposit] = useState(String(existing?.deposit ?? ''));
  const [monthlyRent, setMonthlyRent] = useState(String(existing?.monthly_rent ?? ''));
  const [maintenanceFee, setMaintenanceFee] = useState(String(existing?.maintenance_fee ?? '0'));
  const [startDate, setStartDate] = useState(existing?.start_date ?? '');
  const [endDate, setEndDate] = useState(existing?.end_date ?? '');
  const [resumeContract, setResumeContract] = useState(false);
  const [paymentDay, setPaymentDay] = useState(String(existing?.payment_day ?? 25));
  const [memo, setMemo] = useState(existing?.memo ?? '');
  const [fixedDate, setFixedDate] = useState(existing?.fixed_date ?? '');
  const [moveInReportedOn, setMoveInReportedOn] = useState(existing?.move_in_reported_on ?? '');
  const [specialTerms, setSpecialTerms] = useState(existing?.special_terms ?? '');
  const [emergencyName, setEmergencyName] = useState(existing?.emergency_contact_name ?? '');
  const [emergencyPhone, setEmergencyPhone] = useState(existing?.emergency_contact_phone ?? '');
  const [occupation, setOccupation] = useState(existing?.tenant_occupation ?? '');
  // 호실 용도가 상가·사무실이면 과세. 용도를 비워 둔 호실은 건물 종류가 상가일 때 과세로 본다(주거용으로 지정한 호실은 면세).
  const taxableUnit = (id: string) => {
    const unit = units.find((item) => item.id === id);
    if (!unit) return false;
    if (unit.usage) return ['commercial', 'office'].includes(unit.usage);
    return buildings.find((building) => building.id === unit.building_id)?.building_type === 'commercial';
  };
  const [vatType, setVatType] = useState<'exempt' | 'taxable'>(existing?.vat_type ?? (taxableUnit(existing?.unit_id ?? units[0]?.id ?? '') ? 'taxable' : 'exempt'));
  const [vatTouched, setVatTouched] = useState(Boolean(existing));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isTerminated = existing?.status === 'terminated';

  async function handleSave() {
    if (busy) return;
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
    const email = normalizeEmail(tenantEmail);
    if (email === null) {
      setError('세입자 이메일 형식을 확인해 주세요. (예: tenant@example.com)');
      return;
    }
    if (resumeContract && endDate < today) {
      setError('계약을 다시 진행하려면 종료일을 오늘 또는 이후 날짜로 선택해 주세요.');
      return;
    }
    const status = resumeContract ? 'active' : existing?.status ?? 'active';
    const overlapMessage = '이 호실에 계약 기간이 겹치는 계약이 이미 있습니다.';
    if (status === 'active' && hasOverlappingContract(contracts, unitId, startDate, endDate, existing?.id)) {
      setError(overlapMessage);
      return;
    }
    setBusy(true);
    setError(null);
    const values = {
      unit_id: unitId,
      tenant_name: tenantName.trim(),
      tenant_phone: tenantPhone.trim(),
      tenant_email: email,
      deposit: parseInt(deposit.replace(/\D/g, ''), 10) || 0,
      monthly_rent: parseInt(monthlyRent.replace(/\D/g, ''), 10) || 0,
      maintenance_fee: parseInt(maintenanceFee.replace(/\D/g, ''), 10) || 0,
      start_date: startDate,
      end_date: endDate,
      status,
      payment_day: parseInt(paymentDay, 10) || 25,
      memo: memo.trim(),
      fixed_date: fixedDate || null,
      move_in_reported_on: moveInReportedOn || null,
      special_terms: specialTerms.trim(),
      emergency_contact_name: emergencyName.trim(),
      emergency_contact_phone: emergencyPhone.trim(),
      tenant_occupation: occupation.trim(),
      vat_type: vatType,
    };
    const query = existing
      ? supabase.from('contracts').update(values).eq('id', existing.id).eq('status', existing.status)
        .eq('start_date', existing.start_date).eq('end_date', existing.end_date).eq('unit_id', existing.unit_id)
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
          <Select value={unitId} onChange={(e) => { setUnitId(e.target.value); if (!vatTouched) setVatType(taxableUnit(e.target.value) ? 'taxable' : 'exempt'); }} hint="계약할 호실을 고르세요. 목록에 없으면 건물 화면에서 호실을 먼저 추가하세요">
            <option value="" disabled>
              호실을 선택하세요
            </option>
            {buildings.flatMap((b) =>
              units
                .filter((u) => u.building_id === b.id)
                .map((u) => (
                  // 자가 사용 호실은 계약을 맺을 수 없다 (호실 수정에서 자가 사용을 끄면 고를 수 있다)
                  <option key={u.id} value={u.id} disabled={u.status === 'owner_use' && u.id !== existing?.unit_id}>
                    {b.name} · {u.room_number}호{u.status === 'owner_use' ? ' (자가 사용)' : ''}
                  </option>
                ))
            )}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="세입자 이름" required>
            <Input value={tenantName} onChange={(e) => setTenantName(e.target.value)} placeholder="홍길동" hint="임차인 이름을 입력하세요. 법인이면 회사명을 입력합니다. 고지서와 안내에 이 이름이 표시됩니다" />
          </Field>
          <Field label="연락처">
            <Input
              type="tel"
              value={tenantPhone}
              onChange={(e) => setTenantPhone(e.target.value)}
              placeholder="010-1234-5678"
              hint="세입자 휴대전화 번호를 입력하세요. 미납 안내 문자 발송에 씁니다"
            />
          </Field>
        </div>
        <Field label="이메일">
          <Input
            type="email"
            inputMode="email"
            autoComplete="off"
            value={tenantEmail}
            onChange={(e) => setTenantEmail(e.target.value)}
            onBlur={() => { const email = normalizeEmail(tenantEmail); if (email) setTenantEmail(email); }}
            placeholder="tenant@example.com"
            maxLength={254}
            hint="세입자 이메일을 입력하세요 (선택). 고지서와 미납 안내를 이메일로 보낼 때 씁니다"
          />
        </Field>
        {Boolean(existing?.renewal_history?.length) && <p className="text-sm text-gray-600">금액 수정은 마지막 계약 기간의 조건에 적용됩니다.</p>}
        <div className="grid grid-cols-3 gap-3">
          <Field label="보증금">
            <Input
              inputMode="numeric"
              value={deposit}
              onChange={(e) => setDeposit(e.target.value.replace(/\D/g, ''))}
              placeholder="0"
              suffix="원"
              hint="계약서의 보증금을 원 단위로 입력하세요. 전세는 전세금을 입력하고 월세를 0원으로 둡니다"
            />
          </Field>
          <Field label="월세">
            <Input
              inputMode="numeric"
              value={monthlyRent}
              onChange={(e) => setMonthlyRent(e.target.value.replace(/\D/g, ''))}
              placeholder="0"
              suffix="원"
              hint="매월 받을 월세를 원 단위로 입력하세요. 고지서의 월세 줄과 미납 계산에 쓰입니다"
            />
          </Field>
          <Field label="관리비">
            <Input
              inputMode="numeric"
              value={maintenanceFee}
              onChange={(e) => setMaintenanceFee(e.target.value.replace(/\D/g, ''))}
              placeholder="0"
              suffix="원"
              hint="매월 같은 금액의 관리비를 입력하세요. 매달 금액이 다르면 0원으로 두고 관리비 고지서에서 항목별로 고지하세요"
            />
          </Field>
        </div>
        <div className="space-y-2 rounded-xl border border-gray-200 p-3">
          <Field label="부가세">
            <Select value={vatType} onChange={(e) => { setVatType(e.target.value as 'exempt' | 'taxable'); setVatTouched(true); }}
              hint="주택 임대는 면세, 상가·사무실 임대는 과세입니다. 과세는 위 월세·관리비를 부가세 10%가 포함된 금액으로 적습니다">
              <option value="exempt">면세 (주거용)</option>
              <option value="taxable">과세 (상가·사무실, 부가세 포함 금액)</option>
            </Select>
          </Field>
          {vatType === 'taxable' && (() => {
            const total = (parseInt(monthlyRent.replace(/\D/g, ''), 10) || 0) + (parseInt(maintenanceFee.replace(/\D/g, ''), 10) || 0);
            const { supply, vat } = splitVat(total);
            return (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
                <span>매월 {total.toLocaleString('ko-KR')}원 = 공급가액 {supply.toLocaleString('ko-KR')}원 + 부가세 {vat.toLocaleString('ko-KR')}원</span>
                <button type="button" className="font-semibold text-blue-700 underline"
                  onClick={() => {
                    const add = (value: string) => String(Math.round((parseInt(value.replace(/\D/g, ''), 10) || 0) * 1.1));
                    setMonthlyRent(add(monthlyRent));
                    setMaintenanceFee(add(maintenanceFee));
                  }}>계약서가 "부가세 별도"면 10% 더하기</button>
              </div>
            );
          })()}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="계약 시작일" required>
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} hint="계약서의 임대차 시작일(입주일)을 고르세요" />
          </Field>
          <Field label="계약 종료일" required>
            <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} hint="계약서의 만료일을 고르세요. 만료 전에 만료예정 메뉴에서 갱신 여부를 확인할 수 있습니다" />
          </Field>
        </div>
        {isTerminated && (
          <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <label className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <input type="checkbox" checked={resumeContract} disabled={busy} className="size-4 accent-blue-600"
                onChange={(event) => { setResumeContract(event.target.checked); setError(null); }} />
              계약 다시 진행
            </label>
            <p className="text-xs leading-relaxed text-gray-700">현재 종료 처리된 계약입니다. 기존 임차인과 계약을 계속하는 경우 선택해 주세요.</p>
          </div>
        )}
        <Field label="매월 납부일">
          <Select value={paymentDay} onChange={(e) => setPaymentDay(e.target.value)} hint="매달 월세·관리비를 내는 날을 고르세요. 이날이 지나도 입금이 없으면 미납으로 표시됩니다">
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                매월 {d}일
              </option>
            ))}
          </Select>
        </Field>
        <details className="rounded-xl border border-gray-200 p-3" open={Boolean(existing?.fixed_date || existing?.move_in_reported_on || existing?.special_terms)}>
          <summary className="cursor-pointer text-sm font-semibold text-gray-900">확정일자·전입신고·특약 (선택)</summary>
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="확정일자">
                <Input type="date" value={fixedDate} max={today} onChange={(e) => setFixedDate(e.target.value)}
                  hint="계약서에 확정일자를 받은 날을 고르세요. 보증금 우선변제 순위의 기준이 됩니다" />
              </Field>
              <Field label="전입신고일">
                <Input type="date" value={moveInReportedOn} max={today} onChange={(e) => setMoveInReportedOn(e.target.value)}
                  hint="세입자가 이 주소로 전입신고를 한 날을 고르세요. 모르면 비워 둡니다" />
              </Field>
            </div>
            <Field label="특약사항">
              <Textarea rows={3} maxLength={4000} value={specialTerms} onChange={(e) => setSpecialTerms(e.target.value)} placeholder="예: 반려동물 불가, 퇴거 시 도배 원상복구"
                hint="계약서의 특약사항을 그대로 옮겨 적으세요. 계약 상세에서 따로 확인할 수 있습니다" />
            </Field>
          </div>
        </details>
        <details className="rounded-xl border border-gray-200 p-3" open={Boolean(existing?.emergency_contact_name || existing?.emergency_contact_phone || existing?.tenant_occupation)}>
          <summary className="cursor-pointer text-sm font-semibold text-gray-900">비상연락처·직업 (선택)</summary>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Field label="비상연락처 이름·관계">
              <Input maxLength={50} value={emergencyName} onChange={(e) => setEmergencyName(e.target.value)} placeholder="홍부모 (부모)"
                hint="세입자와 연락이 안 될 때 연락할 사람과 관계를 적으세요" />
            </Field>
            <Field label="비상연락처 번호">
              <Input type="tel" maxLength={30} value={emergencyPhone} onChange={(e) => setEmergencyPhone(e.target.value)} placeholder="010-0000-0000"
                hint="비상연락처의 전화번호를 입력하세요" />
            </Field>
            <div className="col-span-2">
              <Field label="직업">
                <Input maxLength={50} value={occupation} onChange={(e) => setOccupation(e.target.value)} placeholder="회사원"
                  hint="세입자의 직업이나 직장을 적으세요 (선택)" />
              </Field>
            </div>
          </div>
        </details>
        <Field label="메모">
          <Textarea rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="계약 특이사항" hint="반려동물·주차 조건 등 그 밖의 계약 메모를 자유롭게 적으세요" />
        </Field>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-600">{error}</p>}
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
