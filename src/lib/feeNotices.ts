import { supabase } from '@/lib/supabase';
import type { FeeItemKind, FeeTemplateItem, PaymentStatus } from '@/lib/types';

export const MAX_FEE_ITEMS = 20;
export const MAX_FEE_LABEL = 30;
export const MAX_FEE_UNIT = 10;
export const MAX_FEE_AMOUNT = 100_000_000;
export const MAX_READING = 1_000_000_000;
export const DEFAULT_FEE_LABELS = ['일반관리비', '전기료', '수도료', '가스료'];
export const FEE_KIND_LABELS: Record<FeeItemKind, string> = {
  fixed: '고정', equal: '균등 배분', area: '면적 배분', metered: '사용량 배분', manual: '직접 입력',
};
/** 건물 전체 금액을 입력해 호실에 나누는 구분 */
export const SHARED_FEE_KINDS: FeeItemKind[] = ['equal', 'area', 'metered'];

export interface FeeItem {
  label: string;
  amount: number;
  kind?: FeeItemKind;
  template_id?: string;
  unit?: string;
  previous_reading?: number;
  current_reading?: number;
  usage?: number;
  building_total_amount?: number;
  /** 입력한 건물 전체 사용량. 없으면 호실 사용량 합계로 배분했다. */
  building_total_usage?: number;
  /** 면적 배분: 이 호실 전용면적과 전체 호실 전용면적 합계 */
  area?: number;
  total_area?: number;
  /** 균등 배분: 나눈 호실 수 */
  share_count?: number;
}

/** 입력 중인 항목. 금액은 사용자가 입력한 문자열 그대로 둔다. */
export interface FeeItemDraft {
  label: string;
  amount: string;
}

export interface FeeNoticeDocument {
  payment_id: string;
  contract_id: string;
  period_ym: string;
  tenant_name: string;
  building_id: string;
  building_name: string;
  room_number: string;
  rent: number;
  fee_total: number;
  items: FeeItem[];
  due_date: string;
  issued_at: string;
  payment_account: string;
  memo: string;
  status: PaymentStatus;
  amount_paid: number;
  previous_arrears: number;
}

export function parseFeeAmount(value: string): number | null {
  const digits = value.replace(/[,\s원]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  const amount = Number(digits);
  return Number.isSafeInteger(amount) && amount <= MAX_FEE_AMOUNT ? amount : null;
}

/** 입력값을 검사해 발행할 항목 목록을 돌려준다. 잘못된 값이 있으면 오류 문구를 돌려준다. */
export function validateFeeItems(drafts: FeeItemDraft[]): { items: FeeItem[] } | { error: string } {
  const filled = drafts.filter((draft) => draft.label.trim() || draft.amount.trim());
  if (filled.length === 0) return { error: '관리비 항목을 하나 이상 입력해 주세요.' };
  if (filled.length > MAX_FEE_ITEMS) return { error: `관리비 항목은 ${MAX_FEE_ITEMS}개까지 입력할 수 있습니다.` };
  const items: FeeItem[] = [];
  for (const draft of filled) {
    const label = draft.label.trim();
    if (!label) return { error: '금액을 입력한 항목의 이름을 적어 주세요.' };
    if (label.length > MAX_FEE_LABEL) return { error: `항목명은 ${MAX_FEE_LABEL}자 이내로 입력해 주세요.` };
    const amount = parseFeeAmount(draft.amount);
    if (amount === null) return { error: `'${label}' 금액은 0원 이상 1억 원 이하의 숫자로 입력해 주세요.` };
    items.push({ label, amount });
  }
  return { items };
}

/** 새 고지서의 기본 항목: 지난달 고지서 항목과 금액 → 계약 관리비 → 기본 항목명 순. */
export function defaultFeeDrafts(previous: FeeItem[] | undefined, maintenanceFee: number): FeeItemDraft[] {
  if (previous?.length) return previous.map((item) => ({ label: item.label, amount: String(item.amount) }));
  if (maintenanceFee > 0) return [{ label: '관리비', amount: String(maintenanceFee) }];
  return DEFAULT_FEE_LABELS.map((label) => ({ label, amount: '' }));
}

/** 건물 항목표로 시작하는 입력값: 고정 항목은 금액까지, 나머지는 이름만 채운다. */
export function templateFeeDrafts(template: FeeTemplateItem[]): FeeItemDraft[] {
  return template.map((item) => ({ label: item.label, amount: item.kind === 'fixed' ? String(item.amount ?? 0) : '' }));
}

/** 검침값·사용량: 0 이상, 소수 둘째 자리까지 */
export function parseReading(value: string): number | null {
  const text = value.replace(/[,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const reading = Number(text);
  return reading <= MAX_READING ? reading : null;
}

const hundredths = (value: number) => BigInt(Math.round(value * 100));

/**
 * 건물 고지 금액을 호실 사용량 비율로 1원 단위로 나눈다.
 * 기준 사용량(건물 전체 사용량)을 주지 않으면 호실 사용량 합계로 나누어, 배분 합계가 고지 금액과 정확히 같다.
 * 기준 사용량을 주면 남는 몫(공용·공실분)은 배분하지 않는다. 끝수는 나머지가 큰 호실부터 1원씩 더한다.
 */
export function allocateByUsage(total: number, usages: number[], basisUsage?: number): number[] {
  const parts = usages.map(hundredths);
  const sum = parts.reduce((acc, part) => acc + part, 0n);
  const basis = basisUsage === undefined ? sum : hundredths(basisUsage);
  if (basis <= 0n || sum === 0n) return usages.map(() => 0);
  if (basis < sum) throw new Error('건물 전체 사용량이 호실 사용량 합계보다 작습니다.');
  const amount = BigInt(total);
  const target = basis === sum ? amount : (amount * sum * 2n + basis) / (basis * 2n);
  const shares = parts.map((part) => amount * part / basis);
  let left = target - shares.reduce((acc, share) => acc + share, 0n);
  const order = parts.map((part, index) => ({ index, remainder: amount * part % basis }))
    .sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1));
  for (const { index } of order) {
    if (left <= 0n) break;
    shares[index] += 1n;
    left -= 1n;
  }
  return shares.map(Number);
}

export interface MeterDraft { previous: string; current: string }
export interface BatchRowDraft {
  contractId: string;
  /** 호실 이름 (오류 안내용) */
  unitLabel?: string;
  /** 전용면적 ㎡ (면적 배분용) */
  area?: number | null;
  /** 이번 발행에 포함 */
  include: boolean;
  /** 입금이 기록돼 고칠 수 없는 호실. 기존 사용량으로 배분 비율에만 참여한다. */
  locked: boolean;
  meters: Record<string, MeterDraft>;
  manual: Record<string, string>;
}
export interface MeteredTotalDraft { amount: string; usage: string }
export type BatchRowResult = { contractId: string; items: FeeItem[] } | { contractId: string; error: string };

/**
 * 건물 항목표와 호실별 입력값으로 호실별 고지 항목을 계산한다.
 * 균등·면적 배분은 이번에 고지하지 않는 호실(공실 등, otherUnits)까지 모든 호실로 나누고, 그 몫은 청구하지 않는다(임대인 부담).
 */
export function computeFeeBatch(template: FeeTemplateItem[], rows: BatchRowDraft[], totals: Record<string, MeteredTotalDraft>,
  otherUnits: { label: string; area: number | null | undefined }[] = []): { rows: BatchRowResult[]; errors: string[] } {
  const errors: string[] = [];
  const sharedAmounts = new Map<string, Map<string, FeeItem>>();
  const allUnits = [
    ...rows.map((row) => ({ id: row.contractId, label: row.unitLabel ?? '', area: row.area })),
    ...otherUnits.map((unit, index) => ({ id: `other:${index}`, label: unit.label, area: unit.area })),
  ];
  for (const item of template.filter((entry) => entry.kind === 'equal' || entry.kind === 'area')) {
    const total = parseFeeAmount((totals[item.id] ?? { amount: '' }).amount);
    if (total === null) { errors.push(`${item.label}: 건물 전체 금액을 입력해 주세요.`); continue; }
    if (item.kind === 'area') {
      const missing = allUnits.filter((unit) => !unit.area || unit.area <= 0).map((unit) => unit.label || '이름 없는 호실');
      if (missing.length) {
        errors.push(`${item.label}: 전용면적이 없는 호실이 있습니다 (${missing.join(', ')}). 건물 화면에서 호실 정보를 수정해 주세요.`);
        continue;
      }
    }
    const weights = allUnits.map((unit) => item.kind === 'area' ? unit.area as number : 1);
    const shares = allocateByUsage(total, weights);
    const totalArea = Number(weights.reduce((acc, weight) => acc + hundredths(weight), 0n).toString()) / 100;
    const byRow = new Map<string, FeeItem>();
    allUnits.forEach((unit, index) => byRow.set(unit.id, {
      label: item.label, amount: shares[index], kind: item.kind, template_id: item.id, building_total_amount: total,
      ...(item.kind === 'area' ? { area: unit.area as number, total_area: totalArea } : { share_count: allUnits.length }),
    }));
    sharedAmounts.set(item.id, byRow);
  }

  const participants = rows.filter((row) => row.include || row.locked);
  const rowErrors = new Map<string, string>();
  const meteredAmounts = new Map<string, Map<string, FeeItem>>();

  for (const item of template.filter((entry) => entry.kind === 'metered')) {
    const draft = totals[item.id] ?? { amount: '', usage: '' };
    const total = parseFeeAmount(draft.amount);
    const basis = draft.usage.trim() ? parseReading(draft.usage) : undefined;
    if (total === null) { errors.push(`${item.label}: 건물 전체 고지 금액을 입력해 주세요.`); continue; }
    if (basis === null) { errors.push(`${item.label}: 건물 전체 사용량은 숫자로 입력해 주세요.`); continue; }

    const usable: { row: BatchRowDraft; previous: number; current: number; usage: number }[] = [];
    for (const row of participants) {
      const meter = row.meters[item.id] ?? { previous: '', current: '' };
      const previous = parseReading(meter.previous);
      const current = parseReading(meter.current);
      if (previous === null || current === null) { rowErrors.set(row.contractId, `${item.label} 전월·당월 검침값을 입력해 주세요.`); continue; }
      if (current < previous) { rowErrors.set(row.contractId, `${item.label} 당월 검침값이 전월보다 작습니다.`); continue; }
      usable.push({ row, previous, current, usage: Number(((hundredths(current) - hundredths(previous))).toString()) / 100 });
    }
    if (usable.length !== participants.length) continue;
    let shares: number[];
    try {
      shares = allocateByUsage(total, usable.map((entry) => entry.usage), basis);
    } catch (allocationError) {
      errors.push(`${item.label}: ${(allocationError as Error).message}`);
      continue;
    }
    const byRow = new Map<string, FeeItem>();
    usable.forEach((entry, index) => byRow.set(entry.row.contractId, {
      label: item.label, amount: shares[index], kind: 'metered', template_id: item.id, ...(item.unit ? { unit: item.unit } : {}),
      previous_reading: entry.previous, current_reading: entry.current, usage: entry.usage,
      building_total_amount: total, ...(basis === undefined ? {} : { building_total_usage: basis }),
    }));
    meteredAmounts.set(item.id, byRow);
  }

  const results = rows.map((row): BatchRowResult => {
    const rowError = rowErrors.get(row.contractId);
    if (rowError) return { contractId: row.contractId, error: rowError };
    const items: FeeItem[] = [];
    for (const item of template) {
      if (item.kind === 'fixed') {
        items.push({ label: item.label, amount: item.amount ?? 0, kind: 'fixed', template_id: item.id });
      } else if (item.kind === 'manual') {
        const amount = parseFeeAmount(row.manual[item.id] ?? '');
        if (amount === null) return { contractId: row.contractId, error: `${item.label} 금액을 입력해 주세요.` };
        items.push({ label: item.label, amount, kind: 'manual', template_id: item.id });
      } else if (item.kind === 'equal' || item.kind === 'area') {
        const shared = sharedAmounts.get(item.id)?.get(row.contractId);
        if (!shared) return { contractId: row.contractId, error: `${item.label}: 건물 전체 금액이나 호실 전용면적을 확인해 주세요.` };
        items.push(shared);
      } else {
        const metered = meteredAmounts.get(item.id)?.get(row.contractId);
        if (!metered) return { contractId: row.contractId, error: `${item.label}: 다른 호실 검침값이나 건물 고지 금액이 비어 있어 배분할 수 없습니다.` };
        items.push(metered);
      }
    }
    return { contractId: row.contractId, items };
  });
  return { rows: results, errors };
}

export function validateFeeTemplate(items: FeeTemplateItem[]): string | null {
  if (items.length > MAX_FEE_ITEMS) return `항목은 ${MAX_FEE_ITEMS}개까지 등록할 수 있습니다.`;
  const labels = new Set<string>();
  for (const item of items) {
    const label = item.label.trim();
    if (!label) return '항목명을 입력해 주세요.';
    if (label.length > MAX_FEE_LABEL) return `항목명은 ${MAX_FEE_LABEL}자 이내로 입력해 주세요.`;
    if (labels.has(label)) return `'${label}' 항목이 중복됩니다.`;
    labels.add(label);
    if (item.kind === 'fixed' && (!Number.isSafeInteger(item.amount) || (item.amount ?? -1) < 0 || (item.amount ?? 0) > MAX_FEE_AMOUNT)) {
      return `'${label}' 고정 금액을 0원 이상 1억 원 이하로 입력해 주세요.`;
    }
    if ((item.unit ?? '').length > MAX_FEE_UNIT) return `'${label}' 단위는 ${MAX_FEE_UNIT}자 이내로 입력해 주세요.`;
  }
  return null;
}

export async function saveBuildingFeeTemplate(buildingId: string, items: FeeTemplateItem[]) {
  const clean = items.map((item) => ({
    id: item.id, label: item.label.trim(), kind: item.kind,
    ...(item.kind === 'fixed' ? { amount: item.amount ?? 0 } : {}),
    ...(item.kind === 'metered' && item.unit?.trim() ? { unit: item.unit.trim() } : {}),
  }));
  const { data, error } = await supabase.from('buildings').update({ fee_items: clean }).eq('id', buildingId).select('id').maybeSingle();
  if (error || !data) throw new Error(error?.message ?? '항목표를 저장하지 못했습니다.');
}

export async function issueFeeNotices(month: string, notices: { contractId: string; items: FeeItem[]; account: string; memo: string }[]) {
  const { data, error } = await supabase.rpc('issue_fee_notices', {
    p_month: month,
    p_notices: notices.map((notice) => ({ contract_id: notice.contractId, items: notice.items, account: notice.account, memo: notice.memo })),
  });
  if (error) throw new Error(error.message);
  return Number(data) || 0;
}

export function formatReading(value: number | undefined) {
  return value === undefined ? '' : value.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
}

export function feeNoticeTotals(notice: Pick<FeeNoticeDocument, 'rent' | 'fee_total' | 'status' | 'amount_paid' | 'previous_arrears'>) {
  const charged = notice.rent + notice.fee_total;
  const outstanding = notice.status === 'paid' ? 0 : Math.max(charged - notice.amount_paid, 0);
  return { charged, outstanding, payable: outstanding + Math.max(notice.previous_arrears, 0) };
}

export function feeNoticeTitle(periodYm: string) {
  const [year, month] = periodYm.split('-');
  return `${year}년 ${Number(month)}월 관리비 고지서`;
}

export async function fetchOwnerFeeNotices(month: string): Promise<FeeNoticeDocument[]> {
  const { data, error } = await supabase.rpc('owner_fee_notices', { p_month: month });
  if (error) throw new Error(error.message);
  return (data ?? []) as FeeNoticeDocument[];
}

export async function fetchTenantFeeNotices(): Promise<FeeNoticeDocument[]> {
  const { data, error } = await supabase.rpc('tenant_fee_notices');
  if (error) throw new Error(error.message);
  return (data ?? []) as FeeNoticeDocument[];
}

export async function issueFeeNotice(input: { contractId: string; month: string; items: FeeItem[]; account: string; memo: string }) {
  const { error } = await supabase.rpc('issue_fee_notice', {
    p_contract: input.contractId, p_month: input.month, p_items: input.items, p_account: input.account, p_memo: input.memo,
  });
  if (error) throw new Error(error.message);
}

export async function saveBuildingFeeAccount(buildingId: string, account: string) {
  const { data, error } = await supabase.from('buildings').update({ fee_notice_account: account.trim() })
    .eq('id', buildingId).select('id').maybeSingle();
  if (error || !data) throw new Error(error?.message ?? '건물 정보를 저장하지 못했습니다.');
}
