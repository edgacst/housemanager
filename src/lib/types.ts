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

export interface Building {
  id: string;
  name: string;
  address: string;
  building_type: BuildingType;
  memo: string;
  created_at: string;
  auto_invoice_enabled?: boolean;
}

export interface Unit {
  id: string;
  building_id: string;
  room_number: string;
  floor: number | null;
  memo: string;
}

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
  payment_day: number;
  status: ContractStatus;
  terminated_on?: string | null;
  renewal_status: RenewalStatus;
  memo: string;
  renewal_history?: ContractRenewal[];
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
