export type BuildingType =
  | 'oneroom'
  | 'officetel'
  | 'multiplex'
  | 'rowhouse'
  | 'commercial'
  | 'apartment'
  | 'other';

export type ContractStatus = 'active' | 'terminated';
export type RenewalStatus = 'pending' | 'renew' | 'leave';
export type PaymentStatus = 'unpaid' | 'partial' | 'paid';

export type BuildingStructure = 'reinforced_concrete' | 'steel_reinforced_concrete' | 'steel' | 'light_steel' | 'masonry' | 'wood' | 'other';

/** 관리비 항목 구분: 고정 금액 / 균등 배분 / 면적 배분 / 사용량 배분 / 매달 직접 입력 */
export type FeeItemKind = 'fixed' | 'equal' | 'area' | 'metered' | 'manual';

/** 건물별 관리비 항목표의 한 줄 */
export interface FeeTemplateItem {
  id: string;
  label: string;
  kind: FeeItemKind;
  amount?: number;
  unit?: string;
}

export interface Building {
  id: string;
  name: string;
  address: string;
  building_type: BuildingType;
  memo: string;
  created_at: string;
  auto_invoice_enabled?: boolean;
  fee_notice_account?: string;
  fee_items?: FeeTemplateItem[];
  /** 대지면적 ㎡ */
  land_area?: number | null;
  /** 연면적 ㎡ */
  total_floor_area?: number | null;
  structure?: BuildingStructure | '';
  floors_above?: number | null;
  floors_below?: number | null;
  /** 사용승인일 (준공일) */
  approved_on?: string | null;
  parking_spaces?: number | null;
  has_elevator?: boolean;
  /** 사업자등록번호 000-00-00000 */
  business_number?: string;
  /** 미납 자동 안내: 공통 규칙 적용 / 이 건물만 따로 설정 / 보내지 않음 */
  reminder_mode?: 'default' | 'custom' | 'off';
  /** (따로 설정할 때) 1·2·3차 안내: 가장 오래된 미납의 납부기한 후 일수 */
  reminder_steps?: number[];
  reminder_min_amount?: number;
  /** 발송 시작 시각 (8~20시) */
  reminder_hour?: number;
}

export interface Unit {
  id: string;
  building_id: string;
  room_number: string;
  floor: number | null;
  memo: string;
  /** 전용면적 ㎡ */
  exclusive_area?: number | null;
  rooms?: number | null;
  bathrooms?: number | null;
  usage?: UnitUsage | '';
  /** owner_use: 자가 사용(건물주 거주·관리사무소 등, 임대 안 함). 그 밖의 값은 예전 표시용 */
  status?: 'vacant' | 'occupied' | 'owner_use';
}

export type UnitUsage = 'residential' | 'commercial' | 'office' | 'other';

export interface ContractTerms {
  deposit: number;
  monthly_rent: number;
  maintenance_fee: number;
  start_date: string;
  end_date: string;
}

export interface ContractRenewal {
  previous: ContractTerms;
  next: ContractTerms;
  created_at: string;
}

export interface Contract extends ContractTerms {
  id: string;
  unit_id: string;
  tenant_name: string;
  tenant_phone: string;
  /** 세입자 이메일 (선택) */
  tenant_email?: string;
  payment_day: number;
  status: ContractStatus;
  terminated_on?: string | null;
  renewal_status: RenewalStatus;
  memo: string;
  renewal_history?: ContractRenewal[];
  /** 확정일자를 받은 날 */
  fixed_date?: string | null;
  /** 세입자가 전입신고를 한 날 */
  move_in_reported_on?: string | null;
  /** 특약사항 */
  special_terms?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  tenant_occupation?: string;
  /** 부가세: exempt 면세(주거용) / taxable 과세(상가·사무실, 월세·관리비가 부가세 포함 금액) */
  vat_type?: 'exempt' | 'taxable';
}

export interface Payment {
  id: string;
  contract_id: string;
  period_ym: string;
  status: PaymentStatus;
  amount_paid: number;
  paid_at: string | null;
  memo: string;
  invoice_rent?: number | null;
  invoice_fee?: number | null;
  invoice_due_date?: string | null;
  invoice_issued_at?: string | null;
}

export type ExpenseCategory = 'repair' | 'maintenance' | 'tax' | 'other';

export interface Expense {
  id: string;
  building_id: string;
  unit_id: string | null;
  expense_date: string;
  category: ExpenseCategory;
  amount: number;
  memo: string;
}

export interface BuildingTypeOption {
  value: BuildingType;
  label: string;
}

export const BUILDING_TYPES: BuildingTypeOption[] = [
  { value: 'oneroom', label: '원룸' },
  { value: 'officetel', label: '오피스텔' },
  { value: 'multiplex', label: '다가구' },
  { value: 'rowhouse', label: '다세대' },
  { value: 'commercial', label: '상가' },
  { value: 'apartment', label: '아파트' },
  { value: 'other', label: '기타' },
];

export function buildingTypeLabel(type: BuildingType): string {
  return BUILDING_TYPES.find((t) => t.value === type)?.label ?? '기타';
}
