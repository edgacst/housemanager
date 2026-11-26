import type { PaymentStatus } from '@/lib/types';

export const staffRoles = { viewer: '조회 전용', operator: '수납 담당' };
export type StaffRole = keyof typeof staffRoles;

export interface StaffDirectory {
  members: { id: string; email: string | null; role: StaffRole }[];
  invite_expires_at: string | null;
}

export interface StaffRow {
  contract_id: string;
  room: string;
  tenant: string;
  expected: number;
  due_date: string;
  payment: { id: string; status: PaymentStatus; amount: number; date: string | null } | null;
}

export interface StaffLedger {
  month: string;
  buildings: { id: string; name: string; role: StaffRole; unit_count: number; rows: StaffRow[] }[];
}
