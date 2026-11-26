import type { Contract, Payment } from '@/lib/types';

export const repairStatuses = {
  submitted: '접수',
  in_progress: '처리 중',
  completed: '완료',
};

export interface RepairRequest {
  id: string;
  title: string;
  description: string;
  status: keyof typeof repairStatuses;
  created_at: string;
}

export interface OwnerPortalOverview {
  linked: boolean;
  managed_username: string | null;
  invite_expires_at: string | null;
  repairs: RepairRequest[];
}

export interface PortalContract extends Pick<Contract, 'id' | 'deposit' | 'monthly_rent' | 'maintenance_fee' | 'start_date' | 'end_date' | 'payment_day' | 'status'> {
  building_name: string;
  room_number: string;
  can_request_repair: boolean;
  payments: Pick<Payment, 'period_ym' | 'status' | 'amount_paid' | 'paid_at' | 'invoice_rent' | 'invoice_fee' | 'invoice_due_date' | 'invoice_issued_at'>[];
  repairs: RepairRequest[];
}
