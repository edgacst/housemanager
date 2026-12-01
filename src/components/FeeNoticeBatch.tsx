import { useMemo, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { FeeNoticePrintButton } from '@/components/FeeNoticePrint';
import { contractTermsAt } from '@/lib/contracts';
import { formatKRW } from '@/lib/format';
import {
  FEE_KIND_LABELS, MAX_FEE_ITEMS, computeFeeBatch, formatReading, issueFeeNotices, parseFeeAmount, saveBuildingFeeAccount,
  saveBuildingFeeTemplate, validateFeeTemplate, type BatchRowDraft, type FeeItem, type FeeNoticeDocument, type MeteredTotalDraft,
} from '@/lib/feeNotices';
import type { Building, Contract, FeeItemKind, FeeTemplateItem, Payment, Unit } from '@/lib/types';

const newId = () => crypto.randomUUID();

/* ───────────── 건물별 관리비 항목표 ───────────── */

interface TemplateDraft { id: string; label: string; kind: FeeItemKind; amount: string; unit: string }

export function FeeTemplateEditor({ building, onSaved }: { building: Building; onSaved: () => Promise<void> }) {
  const saved = building.fee_items ?? [];
  const [open, setOpen] = useState(saved.length === 0);
  const [drafts, setDrafts] = useState<TemplateDraft[]>(() => saved.map((item) => ({
    id: item.id, label: item.label, kind: item.kind, amount: item.amount === undefined ? '' : String(item.amount), unit: item.unit ?? '',
  })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function update(index: number, patch: Partial<TemplateDraft>) {
    setDrafts((current) => current.map((draft, position) => position === index ? { ...draft, ...patch } : draft));
  }
  function move(index: number, offset: number) {
    setDrafts((current) => {
      const next = [...current];
      const [item] = next.splice(index, 1);
      next.splice(index + offset, 0, item);
      return next;
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const items: FeeTemplateItem[] = [];
    for (const draft of drafts) {
      const amount = draft.kind === 'fixed' ? parseFeeAmount(draft.amount) : undefined;
      if (amount === null) { setError(`'${draft.label.trim() || '이름 없는 항목'}' 고정 금액을 숫자로 입력해 주세요.`); return; }
      items.push({ id: draft.id, label: draft.label.trim(), kind: draft.kind, ...(amount === undefined ? {} : { amount }), unit: draft.unit.trim() });
    }
    const invalid = validateFeeTemplate(items);
    if (invalid) { setError(invalid); return; }
    setBusy(true);
    setError('');
    try {
      await saveBuildingFeeTemplate(building.id, items);
      setNotice('항목표를 저장했습니다. 새로 작성하는 고지서부터 적용됩니다.');
      await onSaved();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '항목표를 저장하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="fee-template-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="fee-template-title" className="font-bold text-gray-900">{building.name} 관리비 항목표</h2>
          <p className="text-sm text-gray-600">
            {saved.length ? saved.map((item) => item.label).join(' · ') : '등록된 항목이 없습니다. 항목을 등록하면 매달 같은 항목으로 고지서를 작성합니다.'}
          </p>
        </div>
        <Button type="button" variant="ghost" className="!px-3 !py-2 text-xs" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {open ? '접기' : '항목표 편집'}
        </Button>
      </div>

      {open && (
        <form onSubmit={save} className="mt-4 space-y-3">
          <p className="text-xs text-gray-600">
            <strong>고정</strong>: 호실마다 매달 같은 금액 · <strong>균등 배분</strong>: 건물 전체 금액 ÷ 호실 수 · <strong>면적 배분</strong>: 건물 전체 금액을 전용면적 비율로 · <strong>사용량 배분</strong>: 건물 전체 금액을 검침 사용량 비율로 · <strong>직접 입력</strong>: 매달 호실별 금액 입력
          </p>
          {drafts.map((draft, index) => (
            <div key={draft.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-100 p-2">
              <div className="min-w-32 flex-1"><Input aria-label={`항목 ${index + 1} 이름`} placeholder="예: 전기료" maxLength={30}
                hint="고지서에 표시할 항목 이름을 입력하세요 (예: 일반관리비, 전기료, 수도료)"
                value={draft.label} disabled={busy} onChange={(event) => update(index, { label: event.target.value })} /></div>
              <div className="w-36"><Select aria-label={`항목 ${index + 1} 구분`} value={draft.kind} disabled={busy}
                hint="고정: 호실마다 같은 금액 / 균등 배분: 건물 금액을 호실 수로 나눔 / 면적 배분: 전용면적 비율로 나눔 / 사용량 배분: 검침 사용량 비율로 나눔 / 직접 입력: 호실별로 매달 입력"
                onChange={(event) => update(index, { kind: event.target.value as FeeItemKind })}>
                {Object.entries(FEE_KIND_LABELS).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
              </Select></div>
              {draft.kind === 'fixed' && <div className="w-36"><Input aria-label={`항목 ${index + 1} 고정 금액`} inputMode="numeric" suffix="원"
                hint="모든 호실에 매달 똑같이 청구할 금액을 원 단위로 입력하세요"
                placeholder="0" value={draft.amount} disabled={busy} onChange={(event) => update(index, { amount: event.target.value })} /></div>}
              {draft.kind === 'metered' && <div className="w-24"><Input aria-label={`항목 ${index + 1} 단위`} placeholder="kWh" maxLength={10}
                hint="검침 단위를 입력하세요 (전기 kWh, 수도·가스 ㎥)"
                value={draft.unit} disabled={busy} onChange={(event) => update(index, { unit: event.target.value })} /></div>}
              <div className="flex">
                <Button type="button" variant="ghost" className="!px-2" aria-label={`항목 ${index + 1} 위로`} disabled={busy || index === 0}
                  onClick={() => move(index, -1)}><ArrowUp size={15} aria-hidden="true" /></Button>
                <Button type="button" variant="ghost" className="!px-2" aria-label={`항목 ${index + 1} 아래로`} disabled={busy || index === drafts.length - 1}
                  onClick={() => move(index, 1)}><ArrowDown size={15} aria-hidden="true" /></Button>
                <Button type="button" variant="ghost" className="!px-2" aria-label={`항목 ${index + 1} 삭제`} disabled={busy}
                  onClick={() => setDrafts((current) => current.filter((_, position) => position !== index))}><Trash2 size={15} aria-hidden="true" /></Button>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap justify-between gap-2">
            <Button type="button" variant="ghost" className="!px-3 !py-2 text-xs" disabled={busy || drafts.length >= MAX_FEE_ITEMS}
              onClick={() => setDrafts((current) => [...current, { id: newId(), label: '', kind: 'fixed', amount: '', unit: '' }])}>
              <Plus size={15} aria-hidden="true" /> 항목 추가
            </Button>
            <Button type="submit" disabled={busy}>{busy ? '저장 중…' : '항목표 저장'}</Button>
          </div>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </form>
      )}
      {notice && <p role="status" className="mt-2 text-sm font-medium text-emerald-700">{notice}</p>}
    </section>
  );
}

/* ───────────── 여러 호실 한 번에 입력 ───────────── */

export interface BatchRow { contract: Contract; unit: Unit }

function findItem(items: FeeItem[] | undefined, template: FeeTemplateItem) {
  return items?.find((item) => item.template_id === template.id) ?? items?.find((item) => item.label === template.label);
}

const roomLabel = (unit: Unit) => `${unit.room_number}${unit.room_number.endsWith('호') ? '' : '호'}`;
const text = (value: number | undefined) => value === undefined ? '' : String(value);

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function FeeNoticeBatch({ building, rows, otherUnits, month, notices, previousItems, payments, onIssued, meterReadings }: {
  building: Building;
  rows: BatchRow[];
  /** 이번 달 고지 대상이 아닌 호실(공실 등). 균등·면적 배분의 나눔 대상에는 포함하고 청구하지 않는다. */
  otherUnits: Unit[];
  month: string;
  notices: Map<string, FeeNoticeDocument>;
  previousItems: Map<string, FeeItem[]>;
  payments: Map<string, Payment>;
  onIssued: (count: number) => Promise<void>;
  /** 휴대폰 검침으로 저장한 값 (엔터프라이즈): unitId → itemId → 전월·당월 */
  meterReadings?: Map<string, Record<string, { previous: number | null; current: number | null }>>;
}) {
  const template = useMemo(() => building.fee_items ?? [], [building.fee_items]);
  const metered = template.filter((item) => item.kind === 'metered');
  const manual = template.filter((item) => item.kind === 'manual');
  const fixed = template.filter((item) => item.kind === 'fixed');
  const shared = template.filter((item) => item.kind === 'equal' || item.kind === 'area');
  const totalItems = [...shared, ...metered];
  const others = useMemo(() => otherUnits.map((unit) => ({ label: roomLabel(unit), area: unit.exclusive_area })), [otherUnits]);
  const existingNotices = rows.flatMap(({ contract }) => notices.get(contract.id) ?? []);

  const [drafts, setDrafts] = useState<BatchRowDraft[]>(() => rows.map(({ contract, unit }) => {
    const notice = notices.get(contract.id);
    const paid = Boolean(payments.get(contract.id) && payments.get(contract.id)?.status !== 'unpaid');
    // 입금된 호실은 고칠 수 없지만, 기존 검침값이 있으면 배분 비율 계산에는 그대로 참여한다.
    const locked = paid && Boolean(notice) && metered.every((item) => findItem(notice?.items, item)?.current_reading !== undefined);
    return {
      contractId: contract.id,
      unitLabel: roomLabel(unit),
      area: unit.exclusive_area,
      include: !paid,
      locked,
      meters: Object.fromEntries(metered.map((item) => {
        const current = findItem(notice?.items, item);
        const previous = findItem(previousItems.get(contract.id), item);
        const phone = meterReadings?.get(unit.id)?.[item.id];
        return [item.id, {
          previous: text(current?.previous_reading ?? previous?.current_reading ?? phone?.previous ?? undefined),
          current: text(current?.current_reading ?? phone?.current ?? undefined),
        }];
      })),
      manual: Object.fromEntries(manual.map((item) => [item.id, text(findItem(notice?.items, item)?.amount)])),
    };
  }));
  const [totals, setTotals] = useState<Record<string, MeteredTotalDraft>>(() => Object.fromEntries(totalItems.map((item) => {
    const source = existingNotices.map((notice) => findItem(notice.items, item)).find((entry) => entry?.building_total_amount !== undefined);
    return [item.id, { amount: text(source?.building_total_amount), usage: text(source?.building_total_usage) }];
  })));
  const [account, setAccount] = useState(existingNotices[0]?.payment_account ?? building.fee_notice_account ?? '');
  const [memo, setMemo] = useState(existingNotices[0]?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const result = useMemo(() => computeFeeBatch(template, drafts, totals, others), [template, drafts, totals, others]);
  const resultById = new Map(result.rows.map((row) => [row.contractId, row]));

  const pending = drafts.filter((draft) => draft.include).map((draft) => {
    const computed = resultById.get(draft.contractId);
    const notice = notices.get(draft.contractId);
    const items = computed && 'items' in computed ? computed.items : null;
    const unchanged = Boolean(items && notice && stableJson(items) === stableJson(notice.items)
      && notice.payment_account === account.trim() && notice.memo === memo.trim());
    return { draft, items, unchanged, error: computed && 'error' in computed ? computed.error : '' };
  });
  const paidCount = rows.filter(({ contract }) => payments.get(contract.id) && payments.get(contract.id)?.status !== 'unpaid').length;
  const toIssue = pending.filter((entry) => entry.items && !entry.unchanged);
  const blocking = result.errors.length > 0 || pending.some((entry) => entry.error);

  function updateDraft(contractId: string, patch: (draft: BatchRowDraft) => BatchRowDraft) {
    setDrafts((current) => current.map((draft) => draft.contractId === contractId ? patch(draft) : draft));
  }

  async function issue() {
    if (blocking || toIssue.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const count = await issueFeeNotices(month, toIssue.map((entry) => ({
        contractId: entry.draft.contractId, items: entry.items as FeeItem[], account, memo,
      })));
      if (account.trim() && account.trim() !== (building.fee_notice_account ?? '')) {
        await saveBuildingFeeAccount(building.id, account).catch(() => undefined);
      }
      await onIssued(count);
    } catch (issueError) {
      setError(issueError instanceof Error ? issueError.message : '고지서를 발행하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  if (template.length === 0) return null;

  return (
    <section className="space-y-4 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="fee-batch-title">
      <div>
        <h2 id="fee-batch-title" className="font-bold text-gray-900">호실별 일괄 입력</h2>
        {fixed.length > 0 && <p className="text-sm text-gray-600">고정 항목(모든 호실 동일): {fixed.map((item) => `${item.label} ${formatKRW(item.amount ?? 0)}`).join(' · ')}</p>}
      </div>

      {totalItems.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {shared.map((item) => (
            <fieldset key={item.id} className="rounded-xl bg-gray-50 p-3">
              <legend className="sr-only">{item.label} 건물 전체</legend>
              <p className="mb-2 text-sm font-semibold text-gray-900">{item.label} · 건물 전체 <span className="font-normal text-gray-600">({FEE_KIND_LABELS[item.kind]})</span></p>
              <Field label="고지 금액" required><Input inputMode="numeric" suffix="원" placeholder="0" disabled={busy}
                hint={item.kind === 'equal'
                  ? `이번 달 건물 전체 ${item.label} 금액을 입력하세요. 전체 ${rows.length + otherUnits.length}개 호실로 똑같이 나누고, 공실 몫은 청구하지 않습니다`
                  : `이번 달 건물 전체 ${item.label} 금액을 입력하세요. 호실 전용면적 비율로 나누고, 공실 몫은 청구하지 않습니다`}
                value={totals[item.id]?.amount ?? ''} onChange={(event) => setTotals((current) => ({ ...current, [item.id]: { ...current[item.id], amount: event.target.value } }))} /></Field>
            </fieldset>
          ))}
          {metered.map((item) => (
            <fieldset key={item.id} className="rounded-xl bg-gray-50 p-3">
              <legend className="sr-only">{item.label} 건물 전체</legend>
              <p className="mb-2 text-sm font-semibold text-gray-900">{item.label} · 건물 전체</p>
              <div className="grid grid-cols-2 gap-2">
                <Field label="고지 금액" required><Input inputMode="numeric" suffix="원" placeholder="0" disabled={busy}
                  hint={`이번 달 건물 전체 ${item.label} 고지서의 청구 금액을 입력하세요. 이 금액을 호실 사용량 비율로 나눕니다`}
                  value={totals[item.id]?.amount ?? ''} onChange={(event) => setTotals((current) => ({ ...current, [item.id]: { ...current[item.id], amount: event.target.value } }))} /></Field>
                <Field label={`사용량 (선택${item.unit ? `, ${item.unit}` : ''})`}><Input inputMode="decimal" placeholder="비우면 호실 합계" disabled={busy}
                  hint={`건물 전체 고지서의 사용량${item.unit ? `(${item.unit})` : ''}을 입력하세요. 공용·공실 사용분은 세입자에게 나누지 않습니다. 비우면 호실 사용량 합계로 나눕니다`}
                  value={totals[item.id]?.usage ?? ''} onChange={(event) => setTotals((current) => ({ ...current, [item.id]: { ...current[item.id], usage: event.target.value } }))} /></Field>
              </div>
            </fieldset>
          ))}
          <p className="text-xs text-gray-600 sm:col-span-2">
            {shared.length > 0 && `균등·면적 배분은 공실을 포함한 전체 ${rows.length + otherUnits.length}개 호실로 나누며, 공실 몫은 임대인이 부담합니다. `}
            {metered.length > 0 && '사용량 배분은 건물 전체 사용량을 입력하면 공용·공실 사용분을 배분하지 않고, 비워 두면 아래 호실 사용량 합계로 나눕니다.'}
          </p>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="border-b text-xs text-gray-600 [&_th]:whitespace-nowrap">
            <tr>
              <th scope="col" className="py-2 pr-2">발행</th>
              <th scope="col" className="pr-2">호실 · 세입자</th>
              {shared.map((item) => <th key={item.id} scope="col" className="pr-2">{item.label}<span className="block font-normal">{FEE_KIND_LABELS[item.kind]}</span></th>)}
              {metered.map((item) => <th key={item.id} scope="col" className="pr-2">{item.label}<span className="block font-normal">전월 → 당월{item.unit ? ` (${item.unit})` : ''}</span></th>)}
              {manual.map((item) => <th key={item.id} scope="col" className="pr-2">{item.label}</th>)}
              <th scope="col" className="pr-2 text-right">당월 합계</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map(({ contract, unit }) => {
              const draft = drafts.find((entry) => entry.contractId === contract.id) as BatchRowDraft;
              const computed = resultById.get(contract.id);
              const items = computed && 'items' in computed ? computed.items : null;
              const notice = notices.get(contract.id);
              const paid = Boolean(payments.get(contract.id) && payments.get(contract.id)?.status !== 'unpaid');
              const rent = contractTermsAt(contract, `${month}-01`).monthly_rent;
              const editable = !paid && !busy;
              const entry = pending.find((item) => item.draft.contractId === contract.id);
              return (
                <tr key={contract.id} className="align-top">
                  <td className="py-2 pr-2"><input type="checkbox" className="mt-2 h-4 w-4 accent-blue-600" aria-label={`${contract.tenant_name} 발행`}
                    checked={draft.include} disabled={!editable}
                    onChange={(event) => updateDraft(contract.id, (current) => ({ ...current, include: event.target.checked }))} /></td>
                  <td className="min-w-28 py-2 pr-2">
                    <p className="font-semibold text-gray-900">{roomLabel(unit)}</p>
                    <p className="text-xs text-gray-600">{contract.tenant_name}</p>
                    {paid && <p className="whitespace-nowrap text-xs text-amber-800">입금 기록됨</p>}
                    {notice && !paid && <p className="text-xs text-emerald-700">발행됨</p>}
                  </td>
                  {shared.map((item) => {
                    const line = items?.find((entry) => entry.template_id === item.id);
                    return (
                      <td key={item.id} className="whitespace-nowrap py-2 pr-2 pt-4">
                        {line ? formatKRW(line.amount) : <span className="text-gray-400">–</span>}
                        {item.kind === 'area' && <span className="block text-xs text-gray-500">{unit.exclusive_area ? `전용 ${formatReading(unit.exclusive_area)}㎡` : '면적 미등록'}</span>}
                      </td>
                    );
                  })}
                  {metered.map((item) => {
                    const meter = draft.meters[item.id];
                    const line = items?.find((entry) => entry.template_id === item.id);
                    return (
                      <td key={item.id} className="py-2 pr-2">
                        <div className="flex w-44 gap-1">
                          <Input aria-label={`${contract.tenant_name} ${item.label} 전월 검침`} inputMode="decimal" placeholder="전월" value={meter.previous}
                            hint={`${roomLabel(unit)} ${item.label} 전월 검침값을 입력하세요${item.unit ? ` (${item.unit})` : ''}. 지난달 고지서가 있으면 자동으로 채워집니다`}
                            disabled={!editable} onChange={(event) => updateDraft(contract.id, (current) => ({ ...current, meters: { ...current.meters, [item.id]: { ...current.meters[item.id], previous: event.target.value } } }))} />
                          <Input aria-label={`${contract.tenant_name} ${item.label} 당월 검침`} inputMode="decimal" placeholder="당월" value={meter.current}
                            hint={`${roomLabel(unit)} ${item.label} 이번 달 검침값을 입력하세요${item.unit ? ` (${item.unit})` : ''}. 전월 검침값보다 크거나 같아야 합니다`}
                            disabled={!editable} onChange={(event) => updateDraft(contract.id, (current) => ({ ...current, meters: { ...current.meters, [item.id]: { ...current.meters[item.id], current: event.target.value } } }))} />
                        </div>
                        {line && <p className="mt-1 text-xs text-gray-600">{formatReading(line.usage)}{item.unit ?? ''} → <strong className="text-gray-900">{formatKRW(line.amount)}</strong></p>}
                      </td>
                    );
                  })}
                  {manual.map((item) => (
                    <td key={item.id} className="py-2 pr-2"><div className="w-32"><Input aria-label={`${contract.tenant_name} ${item.label} 금액`} inputMode="numeric" suffix="원"
                      hint={`${roomLabel(unit)}의 이번 달 ${item.label} 금액을 원 단위로 입력하세요`}
                      placeholder="0" value={draft.manual[item.id]} disabled={!editable}
                      onChange={(event) => updateDraft(contract.id, (current) => ({ ...current, manual: { ...current.manual, [item.id]: event.target.value } }))} /></div></td>
                  ))}
                  <td className="whitespace-nowrap py-2 pr-2 text-right">
                    {items ? <strong>{formatKRW(rent + items.reduce((sum, line) => sum + line.amount, 0))}</strong> : <span className="text-gray-400">–</span>}
                    {draft.include && entry?.error && <p className="mt-1 text-xs text-red-600">{entry.error}</p>}
                    {draft.include && entry?.unchanged && <p className="mt-1 text-xs text-gray-500">변경 없음</p>}
                    {notice && <div className="mt-1"><FeeNoticePrintButton notices={[notice]} label="인쇄" variant="ghost" className="!px-2 !py-1 text-xs" /></div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="입금 계좌"><Input placeholder="예: ○○은행 123-456-789 (예금주 홍길동)" maxLength={100} value={account} disabled={busy}
          hint="세입자가 입금할 은행, 계좌번호, 예금주를 입력하세요. 이 건물의 기본 계좌로 기억합니다"
          onChange={(event) => setAccount(event.target.value)} /></Field>
        <Field label="안내 문구 (선택)"><Textarea rows={2} maxLength={500} value={memo} disabled={busy} placeholder="예: 11월 검침분 전기·수도 요금입니다."
          hint="모든 고지서 하단에 표시할 안내 문구를 입력하세요 (500자 이내)"
          onChange={(event) => setMemo(event.target.value)} /></Field>
      </div>

      {paidCount > 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        {paidCount === rows.length ? '이 달은 모든 호실' : `${paidCount}개 호실`}에 입금이 이미 기록되어 고지서를 발행하거나 고칠 수 없습니다.
        {paidCount === rows.length && ' 다음 달 고지서는 위에서 고지 월을 바꿔 작성하세요.'}
      </p>}
      {result.errors.length > 0 && <ul role="alert" className="list-inside list-disc text-sm text-red-600">{result.errors.map((message) => <li key={message}>{message}</li>)}</ul>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <p className="text-sm text-gray-600">발행할 고지서 {toIssue.length}건 (이미 발행한 호실은 다시 발행하면 세입자에게 알림이 다시 갑니다)</p>
        <Button type="button" disabled={busy || blocking || toIssue.length === 0} onClick={() => void issue()}>
          {busy ? '발행 중…' : `${toIssue.length}건 발행`}
        </Button>
      </div>
    </section>
  );
}
