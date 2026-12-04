import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { fetchOwnerPlanUsage } from '@/lib/accountPlan';
import { fetchMeterSheet, readingsForNotices, type NoticeMeterReadings } from '@/lib/meterReadings';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { FeeNoticePrintButton } from '@/components/FeeNoticePrint';
import { FeeNoticeBatch, FeeTemplateEditor } from '@/components/FeeNoticeBatch';
import { contractCoversMonth, contractTermsAt } from '@/lib/contracts';
import { formatBuildingRoom, formatKRW, previousYM } from '@/lib/format';
import {
  MAX_FEE_ITEMS, SHARED_FEE_KINDS, defaultFeeDrafts, feeNoticeTotals, fetchOwnerFeeNotices, issueFeeNotice, parseFeeAmount,
  saveBuildingFeeAccount, templateFeeDrafts, validateFeeItems, type FeeItem, type FeeItemDraft, type FeeNoticeDocument,
} from '@/lib/feeNotices';
import { fetchMonthlyPayments } from '@/lib/renterQueries';
import type { Building, Contract, Payment, Unit } from '@/lib/types';
import { useTeamAccess } from '@/lib/teamAccess';

interface FeeNoticesPageProps {
  buildings: Building[];
  units: Unit[];
  contracts: Contract[];
  today: string;
  backAction: ReactNode;
  reloadPayments: () => Promise<void>;
  /** 다른 화면(휴대폰 검침)에서 넘어올 때 처음 고를 건물 */
  initialBuildingId?: string;
}

interface MonthData {
  notices: FeeNoticeDocument[];
  previousItems: Map<string, FeeItem[]>;
  payments: Map<string, Payment>;
}

export function FeeNoticesPage({ buildings, units, contracts, today, backAction, reloadPayments, initialBuildingId }: FeeNoticesPageProps) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [buildingId, setBuildingId] = useState(() => (initialBuildingId && buildings.some((building) => building.id === initialBuildingId) ? initialBuildingId : ''));
  const [data, setData] = useState<MonthData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const { can } = useTeamAccess();
  const canIssue = can('payments');
  const [version, setVersion] = useState(0);
  // 휴대폰 검침값 (엔터프라이즈). undefined = 불러오는 중, null = 쓰지 않음
  const [enterprise, setEnterprise] = useState(false);
  const [meterReadings, setMeterReadings] = useState<NoticeMeterReadings | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    fetchOwnerPlanUsage().then((plan) => { if (active) setEnterprise(plan.plan === 'enterprise'); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    setMeterReadings(enterprise && buildingId ? undefined : null);
    if (!enterprise || !buildingId) return;
    fetchMeterSheet(buildingId, month)
      .then((sheet) => { if (active) setMeterReadings(readingsForNotices(sheet)); })
      .catch(() => { if (active) setMeterReadings(null); });
    return () => { active = false; };
  }, [enterprise, buildingId, month]);

  const load = useCallback(async (target: string) => {
    setLoadError('');
    try {
      const [notices, previous, payments] = await Promise.all([
        fetchOwnerFeeNotices(target), fetchOwnerFeeNotices(previousYM(target)), fetchMonthlyPayments(target),
      ]);
      setData({
        notices,
        previousItems: new Map(previous.map((notice) => [notice.contract_id, notice.items])),
        payments: new Map(payments.map((payment) => [payment.contract_id, payment])),
      });
      setVersion((value) => value + 1);
    } catch {
      setLoadError('고지서 정보를 불러오지 못했습니다.');
    }
  }, []);

  useEffect(() => {
    setData(null);
    setEditing(null);
    void load(month);
  }, [load, month]);

  const unitById = useMemo(() => new Map(units.map((unit) => [unit.id, unit])), [units]);
  const buildingById = useMemo(() => new Map(buildings.map((building) => [building.id, building])), [buildings]);

  const rows = useMemo(() => contracts
    .filter((contract) => contract.status === 'active' && contractCoversMonth(contract, month))
    .flatMap((contract) => {
      const unit = unitById.get(contract.unit_id);
      const building = unit ? buildingById.get(unit.building_id) : undefined;
      if (!unit || !building || (buildingId && building.id !== buildingId)) return [];
      return [{ contract, unit, building }];
    })
    .sort((a, b) => a.building.name.localeCompare(b.building.name, 'ko-KR')
      || a.unit.room_number.localeCompare(b.unit.room_number, 'ko-KR', { numeric: true })
      || a.contract.tenant_name.localeCompare(b.contract.tenant_name, 'ko-KR')),
  [buildingById, buildingId, contracts, month, unitById]);

  const noticeByContract = useMemo(() => new Map(data?.notices.map((notice) => [notice.contract_id, notice]) ?? []), [data]);
  const printable = (data?.notices ?? []).filter((notice) => !buildingId || notice.building_id === buildingId);
  const issuedCount = rows.filter((row) => noticeByContract.has(row.contract.id)).length;

  async function handleIssued(name: string) {
    setEditing(null);
    setMessage(`${name} 님의 고지서를 발행했습니다.`);
    await Promise.all([load(month), reloadPayments()]);
  }

  async function handleBatchIssued(count: number) {
    setMessage(`고지서 ${count}건을 발행했습니다.`);
    await Promise.all([load(month), reloadPayments()]);
  }

  const selectedBuilding = buildingId ? buildingById.get(buildingId) : undefined;
  const useBatch = Boolean(selectedBuilding?.fee_items?.length);

  return (
    <div className="space-y-5">
      {backAction}
      <div>
        <h1 className="text-2xl font-bold text-gray-900">관리비 고지서</h1>
        <p className="mt-1 text-sm text-gray-600">호실별로 월세와 관리비 항목을 입력해 고지서를 발행합니다. 발행한 고지서는 세입자 포털에서 볼 수 있고, 연결된 세입자 기기로 알림이 갑니다.</p>
      </div>

      <section className="flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4 shadow-sm">
        <div className="w-40"><Field label="고지 월"><Input type="month" value={month} required hint="고지서를 발행할 월을 고르세요. 그달 진행 중인 계약이 아래에 표시됩니다"
          onChange={(event) => { if (event.target.value) setMonth(event.target.value); }} /></Field></div>
        <div className="min-w-40 flex-1"><Field label="건물">
          <Select value={buildingId} hint="건물을 고르면 관리비 항목표를 등록하고 호실을 한 번에 입력할 수 있습니다" onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">전체 건물</option>
            {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
          </Select>
        </Field></div>
        <FeeNoticePrintButton notices={printable} label={`발행된 고지서 인쇄 / PDF (${printable.length})`} />
      </section>

      {message && <p role="status" className="text-sm font-medium text-emerald-700">{message}</p>}
      {loadError && <p role="alert" className="text-sm text-red-600">{loadError} <button type="button" className="font-semibold underline" onClick={() => void load(month)}>다시 시도</button></p>}

      {!selectedBuilding && <p className="text-sm text-gray-600">건물을 고르면 건물별 관리비 항목표를 등록하고, 여러 호실을 한 표에서 입력해 한 번에 발행할 수 있습니다.</p>}
      {selectedBuilding && can('manage') && <FeeTemplateEditor key={selectedBuilding.id} building={selectedBuilding} onSaved={reloadPayments} />}
      {selectedBuilding && useBatch && data && canIssue && meterReadings !== undefined && (
        <FeeNoticeBatch key={`${selectedBuilding.id}-${month}-${version}-${JSON.stringify(selectedBuilding.fee_items)}`}
          building={selectedBuilding} month={month} rows={rows.map(({ contract, unit }) => ({ contract, unit }))}
          otherUnits={units.filter((unit) => unit.building_id === selectedBuilding.id && !rows.some((row) => row.unit.id === unit.id))}
          notices={noticeByContract} previousItems={data.previousItems} payments={data.payments} onIssued={handleBatchIssued}
          meterReadings={meterReadings ?? undefined} />
      )}

      {!useBatch && <section aria-label="호실별 고지서" className="space-y-3">
        <p className="text-sm text-gray-600">대상 {rows.length}건 · 발행 {issuedCount}건</p>
        {rows.length === 0 && <p className="rounded-2xl bg-white p-5 text-sm text-gray-600 shadow-sm">이 달에 진행 중인 계약이 없습니다.</p>}
        {data === null && !loadError && rows.length > 0 && <p role="status" className="text-sm text-gray-500">불러오는 중…</p>}
        {data && rows.map(({ contract, unit, building }) => {
          const notice = noticeByContract.get(contract.id);
          const payment = data.payments.get(contract.id);
          const locked = !canIssue || Boolean(payment && payment.status !== 'unpaid');
          const isEditing = editing === contract.id;
          const batchOnly = Boolean(building.fee_items?.some((item) => SHARED_FEE_KINDS.includes(item.kind)));
          return (
            <article key={contract.id} className="rounded-2xl bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">{contract.tenant_name}</p>
                  <p className="text-sm text-gray-600">{formatBuildingRoom(building.name, unit.room_number)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <NoticeStatus notice={notice} payment={payment} />
                  {notice && <FeeNoticePrintButton notices={[notice]} label="인쇄" className="!px-3 !py-2 text-xs" />}
                  {batchOnly && !locked && (
                    <Button type="button" variant="ghost" className="!px-3 !py-2 text-xs" onClick={() => setBuildingId(building.id)}>
                      건물별 일괄 입력
                    </Button>
                  )}
                  {!batchOnly && !locked && !isEditing && (
                    <Button type="button" variant={notice ? 'ghost' : 'primary'} className="!px-3 !py-2 text-xs"
                      onClick={() => { setMessage(''); setEditing(contract.id); }}>
                      {notice ? '수정 발행' : '고지서 작성'}
                    </Button>
                  )}
                </div>
              </div>
              {locked && !notice && <p className="mt-2 text-xs text-gray-600">이 달은 입금이 기록되어 고지서를 새로 발행할 수 없습니다.</p>}
              {isEditing && (
                <FeeNoticeEditor contract={contract} building={building} month={month} notice={notice}
                  previousItems={data.previousItems.get(contract.id)}
                  onCancel={() => setEditing(null)} onIssued={() => handleIssued(contract.tenant_name)} />
              )}
            </article>
          );
        })}
      </section>}
    </div>
  );
}

function NoticeStatus({ notice, payment }: { notice?: FeeNoticeDocument; payment?: Payment }) {
  if (notice) {
    const { charged } = feeNoticeTotals(notice);
    return <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">발행됨 · {formatKRW(charged)}</span>;
  }
  if (payment?.invoice_issued_at) {
    return <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800">자동 청구서만 발행됨</span>;
  }
  return <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-700">미발행</span>;
}

function FeeNoticeEditor({ contract, building, month, notice, previousItems, onCancel, onIssued }: {
  contract: Contract;
  building: Building;
  month: string;
  notice?: FeeNoticeDocument;
  previousItems?: FeeItem[];
  onCancel: () => void;
  onIssued: () => Promise<void>;
}) {
  const terms = contractTermsAt(contract, `${month}-01`);
  const [drafts, setDrafts] = useState<FeeItemDraft[]>(() => notice
    ? notice.items.map((item) => ({ label: item.label, amount: String(item.amount) }))
    : building.fee_items?.length ? templateFeeDrafts(building.fee_items) : defaultFeeDrafts(previousItems, terms.maintenance_fee));
  const [account, setAccount] = useState(notice?.payment_account ?? building.fee_notice_account ?? '');
  const [memo, setMemo] = useState(notice?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const feeTotal = drafts.reduce((sum, draft) => sum + (parseFeeAmount(draft.amount) ?? 0), 0);

  function update(index: number, patch: Partial<FeeItemDraft>) {
    setDrafts((current) => current.map((draft, position) => position === index ? { ...draft, ...patch } : draft));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = validateFeeItems(drafts);
    if ('error' in result) { setError(result.error); return; }
    setBusy(true);
    setError('');
    try {
      await issueFeeNotice({ contractId: contract.id, month, items: result.items, account, memo });
      // 처음 입력한 계좌는 건물의 기본 입금 계좌로 기억한다.
      if (account.trim() && account.trim() !== (building.fee_notice_account ?? '')) {
        await saveBuildingFeeAccount(building.id, account).catch(() => undefined);
      }
      await onIssued();
    } catch (issueError) {
      setError(issueError instanceof Error ? issueError.message : '고지서를 발행하지 못했습니다.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 space-y-4 border-t border-gray-100 pt-4">
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <span className="text-gray-600">월세 (계약 조건)</span>
        <strong>{formatKRW(terms.monthly_rent)}</strong>
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-sm font-medium text-gray-700">관리비 항목</legend>
        {drafts.map((draft, index) => (
          <div key={index} className="flex gap-2">
            <div className="min-w-0 flex-1"><Input aria-label={`항목 ${index + 1} 이름`} placeholder="예: 전기료" maxLength={30} hint="고지서에 표시할 항목 이름을 입력하세요 (예: 일반관리비, 전기료)"
              value={draft.label} disabled={busy} onChange={(event) => update(index, { label: event.target.value })} /></div>
            <div className="w-36"><Input aria-label={`항목 ${index + 1} 금액`} inputMode="numeric" placeholder="0" suffix="원" hint={`${draft.label.trim() || '이 항목'} 금액을 원 단위로 입력하세요 (예: 18,400)`}
              value={draft.amount} disabled={busy} onChange={(event) => update(index, { amount: event.target.value })} /></div>
            <Button type="button" variant="ghost" className="!px-2.5" aria-label={`항목 ${index + 1} 삭제`} disabled={busy || drafts.length === 1}
              onClick={() => setDrafts((current) => current.filter((_, position) => position !== index))}>
              <Trash2 size={16} aria-hidden="true" />
            </Button>
          </div>
        ))}
        <Button type="button" variant="ghost" className="!px-3 !py-2 text-xs" disabled={busy || drafts.length >= MAX_FEE_ITEMS}
          onClick={() => setDrafts((current) => [...current, { label: '', amount: '' }])}>
          <Plus size={15} aria-hidden="true" /> 항목 추가
        </Button>
      </fieldset>

      <dl className="grid grid-cols-2 gap-2 rounded-xl bg-gray-50 p-3 text-sm sm:grid-cols-3">
        <div><dt className="text-gray-600">관리비 소계</dt><dd className="font-semibold">{formatKRW(feeTotal)}</dd></div>
        <div><dt className="text-gray-600">당월 합계</dt><dd className="font-semibold">{formatKRW(terms.monthly_rent + feeTotal)}</dd></div>
      </dl>

      <Field label="입금 계좌">
        <Input placeholder="예: ○○은행 123-456-789 (예금주 홍길동)" maxLength={100} value={account} disabled={busy}
          hint="세입자가 입금할 은행, 계좌번호, 예금주를 입력하세요"
          onChange={(event) => setAccount(event.target.value)} />
      </Field>
      <p className="-mt-2 text-xs text-gray-500">입력한 계좌는 {building.name}의 기본 입금 계좌로 기억합니다.</p>
      <Field label="안내 문구 (선택)">
        <Textarea rows={2} maxLength={500} placeholder="예: 12월 검침분 전기·수도 요금이 포함되어 있습니다." value={memo} disabled={busy}
          hint="고지서 하단에 표시할 안내 문구를 입력하세요 (500자 이내)"
          onChange={(event) => setMemo(event.target.value)} />
      </Field>

      {notice && <p className="text-xs text-amber-800">다시 발행하면 기존 고지서 내용을 바꾸고 세입자에게 알림을 다시 보냅니다.</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>취소</Button>
        <Button type="submit" disabled={busy}>{busy ? '발행 중…' : notice ? '수정 발행' : '고지서 발행'}</Button>
      </div>
    </form>
  );
}
