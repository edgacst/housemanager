import { useState } from 'react';
import { Modal } from '@/components/Modal';
import { Button, Field, Input, Select } from '@/components/forms';
import { formatDate, formatKRW, todayISO } from '@/lib/format';
import { expectedMonthly, monthlyDueDate, paymentAmount } from '@/lib/billing';
import { supabase } from '@/lib/supabase';
import type { Contract, Payment, PaymentStatus } from '@/lib/types';

interface PaymentModalProps {
  open: boolean;
  onClose: () => void;
  contract: Contract;
  ym: string;
  payment: Payment | null;
  onSaved: () => void;
}

export function PaymentModal({ open, onClose, contract, ym, payment, onSaved }: PaymentModalProps) {
  const expected = expectedMonthly(contract, payment);
  const [status, setStatus] = useState<PaymentStatus>(payment?.status ?? 'paid');
  const [amount, setAmount] = useState<string>(
    payment?.status === 'partial' ? String(payment.amount_paid) : ''
  );
  const [paidAt, setPaidAt] = useState<string>(payment?.paid_at ?? todayISO());
  const [memo, setMemo] = useState(payment?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    setError(null);
    const amountPaid = paymentAmount(status, Number(amount), expected);
    if (amountPaid === null) {
      setError('일부납 금액은 0원보다 크고 월 납부액보다 작아야 합니다.');
      return;
    }
    setBusy(true);
    const values = {
      contract_id: contract.id,
      period_ym: ym,
      status,
      amount_paid: amountPaid,
      paid_at: status === 'unpaid' ? null : paidAt || todayISO(),
      memo,
    };
    let result;
    if (payment) {
      const update = supabase.from('payments').update(values).eq('id', payment.id)
        .eq('status', payment.status).eq('amount_paid', payment.amount_paid).eq('memo', payment.memo);
      if (payment.paid_at) update.eq('paid_at', payment.paid_at);
      else update.is('paid_at', null);
      if (payment.invoice_issued_at) update.eq('invoice_issued_at', payment.invoice_issued_at);
      else update.is('invoice_issued_at', null);
      result = await update.select('id').maybeSingle();
    } else {
      result = await supabase.from('payments').insert(values).select('id').single();
      if (result.error?.code === '23505') {
        // 다른 탭이 먼저 만든 빈 미납 기록만 갱신한다.
        result = await supabase.from('payments').update(values)
          .eq('contract_id', contract.id).eq('period_ym', ym)
          .eq('status', 'unpaid').eq('amount_paid', 0).is('paid_at', null).is('invoice_issued_at', null).eq('memo', '')
          .select('id').maybeSingle();
      }
    }
    setBusy(false);
    if (!result.data) {
      setError(result.error?.message ?? '납부 기록이 변경되었습니다. 창을 닫고 목록을 새로고침한 뒤 다시 시도해 주세요.');
      return;
    }
    onSaved();
    onClose();
  }

  return (
    <Modal open={open} title="납부 처리" onClose={onClose}>
      <div className="space-y-4">
        <div className="rounded-xl bg-blue-50 p-4">
          <p className="text-sm font-semibold text-blue-900">{contract.tenant_name}</p>
          <p className="mt-1 text-xs text-blue-700">납부일 {formatDate(monthlyDueDate(contract, ym, payment))}</p>
          <p className="mt-2 text-lg font-bold text-blue-900">{formatKRW(expected)}</p>
          <p className="text-xs text-blue-600">
            (월세 {formatKRW(payment?.invoice_rent ?? contract.monthly_rent)} + 관리비 {formatKRW(payment?.invoice_fee ?? contract.maintenance_fee)})
          </p>
        </div>

        <Field label="납부 상태" required>
          <Select value={status} onChange={(e) => setStatus(e.target.value as PaymentStatus)}>
            <option value="paid">완납</option>
            <option value="partial">일부납</option>
            <option value="unpaid">미납</option>
          </Select>
        </Field>

        {status === 'partial' && (
          <Field label="납부 금액">
            <Input
              type="text"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
              suffix="원"
            />
          </Field>
        )}

        {status !== 'unpaid' && (
          <Field label="납부일">
            <Input type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
          </Field>
        )}

        <Field label="비고">
          <Input
            type="text"
            placeholder="예: 계좌이체"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
          />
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
