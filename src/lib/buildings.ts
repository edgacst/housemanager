import type { Building, BuildingStructure, Unit, UnitUsage } from '@/lib/types';

export const UNIT_USAGES: { value: UnitUsage; label: string }[] = [
  { value: 'residential', label: '주거' },
  { value: 'commercial', label: '상가(근린생활)' },
  { value: 'office', label: '사무실' },
  { value: 'other', label: '기타' },
];

/** 자가 사용(임대 안 함) 호실: 공실·임대율·청구·공실 홍보에서 빠진다 */
export function isOwnerUse(unit: Pick<Unit, 'status'> | undefined) {
  return unit?.status === 'owner_use';
}

export function unitUsageLabel(usage: Unit['usage']) {
  return UNIT_USAGES.find((item) => item.value === usage)?.label ?? '';
}

/** 호실 목록에 보여줄 요약: 층 · 전용면적 · 방/화장실 · 용도 */
export function unitSummary(unit: Unit) {
  return [
    unit.floor !== null && unit.floor !== undefined ? `${unit.floor}층` : '',
    unit.exclusive_area ? `전용 ${unit.exclusive_area.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}㎡(${toPyeong(unit.exclusive_area)}평)` : '',
    unit.rooms || unit.bathrooms ? `방 ${unit.rooms ?? 0} · 화장실 ${unit.bathrooms ?? 0}` : '',
    unitUsageLabel(unit.usage),
  ].filter(Boolean).join(' · ');
}

export const BUILDING_STRUCTURES: { value: BuildingStructure; label: string }[] = [
  { value: 'reinforced_concrete', label: '철근콘크리트조' },
  { value: 'steel_reinforced_concrete', label: '철골철근콘크리트조' },
  { value: 'steel', label: '철골조' },
  { value: 'light_steel', label: '경량철골조' },
  { value: 'masonry', label: '벽돌·조적조' },
  { value: 'wood', label: '목조' },
  { value: 'other', label: '기타' },
];

export function structureLabel(structure: Building['structure']) {
  return BUILDING_STRUCTURES.find((item) => item.value === structure)?.label ?? '';
}

const SQUARE_METERS_PER_PYEONG = 400 / 121;

/** ㎡를 평으로 환산 (1평 = 400/121㎡ ≈ 3.3058㎡), 소수 첫째 자리 */
export function toPyeong(squareMeters: number) {
  return Math.round((squareMeters / SQUARE_METERS_PER_PYEONG) * 10) / 10;
}

export function formatArea(squareMeters: number | null | undefined) {
  if (squareMeters === null || squareMeters === undefined) return '';
  return `${squareMeters.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}㎡ (약 ${toPyeong(squareMeters).toLocaleString('ko-KR')}평)`;
}

/** 빈칸은 null, 숫자가 아니거나 범위를 벗어나면 undefined */
export function parseArea(value: string): number | null | undefined {
  const text = value.replace(/[,\s㎡]/g, '');
  if (!text) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return undefined;
  const area = Number(text);
  return area <= 10_000_000 ? area : undefined;
}

/** 빈칸은 null, 정수가 아니거나 범위를 벗어나면 undefined */
export function parseCount(value: string, min: number, max: number): number | null | undefined {
  const text = value.replace(/[,\s]/g, '');
  if (!text) return null;
  if (!/^\d+$/.test(text)) return undefined;
  const count = Number(text);
  return count >= min && count <= max ? count : undefined;
}

/** 숫자만 받아 000-00-00000 형태로 맞춘다. 10자리가 아니면 null */
export function normalizeBusinessNumber(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length !== 10) return null;
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

/** 국세청 사업자등록번호 검증 숫자(마지막 자리) 확인 */
export function isValidBusinessNumber(formatted: string) {
  const digits = formatted.replace(/\D/g, '').split('').map(Number);
  if (digits.length !== 10) return false;
  const weights = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = weights.reduce((acc, weight, index) => acc + digits[index] * weight, 0);
  sum += Math.floor((digits[8] * 5) / 10);
  return (10 - (sum % 10)) % 10 === digits[9];
}
