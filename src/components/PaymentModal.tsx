import { useEffect, useState, type FormEvent } from 'react';
import { Modal } from '@/components/Modal';
import { Button, Field, Input } from '@/components/forms';
import { formatDate, formatKRW, todayISO } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { useTeamAccess } from '@/lib/teamAccess';

interface PaymentModalProps {
  open: boolean;
  onClose: () => void;
  contractId: string;
  tenantName: string;
  ym: string;
  onSaved: () => void;
}

interface ReceiptEntry {
  id: string;
  amount_paid: number;
  paid_at: string | null;
  memo: string;
}

interface ReceiptLedger {
  charged: number;
  received: number;
  remaining: number;
  due_date: string;
  can_manage_notes: boolean;
  receipts: ReceiptEntry[];
}

export function PaymentModal({ open, onClose, contractId, tenantName, ym, onSaved }: PaymentModalProps) {
  // 팀원 중 수납 권한이 없는 역할은 입금 기록을 보기만 한다. (직원 포털은 팀 정보가 없어 기본값으로 입력할 수 있다)
  const canRecord = useTeamAccess().can('payments');
  const [ledger, setLedger] = useState<ReceiptLedger | 'error' | null>(null);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<ReceiptEntry | null>(null);
  const [draft, setDraft] = useState<{ amount: string; date: string; memo: string } | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const today = todayISO();
  const data = ledger === 'error' ? null : ledger;
  const entry = draft ?? { amount: '', date: today, memo: '' };

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void supabase.rpc('payment_receipt_context', { p_contract: contractId, p_month: ym }).abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (!controller.signal.aborted) setLedger(error || !data ? 'error' : data as ReceiptLedger);
      });
    return () => controller.abort();
  }, [contractId, open, version, ym]);

  function stopEditing() {
    setEditing(null);
    setDraft(null);
  }

  function reload() {
    stopEditing();
    setRequestId(null);
    setLedger(null);
    setError('');
    setNotice('');
    setVersion((value) => value + 1);
  }

  function startEditing(receipt: ReceiptEntry) {
    setEditing(receipt);
    setDraft({ amount: String(receipt.amount_paid), date: receipt.paid_at ?? '', memo: receipt.memo });
    setError('');
    setNotice('');
  }

  async function save(action: 'add' | 'edit' | 'remove', receipt: ReceiptEntry | null) {
    if (busy || !data) return;
    const amountText = entry.amount.trim();
    const amount = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(amountText) ? Number(amountText.replace(/,/g, '')) : NaN;
    if (action !== 'remove' && (!Number.isInteger(amount) || amount <= 0 || amount > 2_147_483_647
      || amount > data.remaining + (receipt?.amount_paid ?? 0) || !entry.date || entry.date > today)) {
      setError('남은 금액 이내의 입금액과 오늘 또는 이전 입금일을 입력해 주세요.');
      return;
    }
    const id = receipt?.id ?? requestId ?? crypto.randomUUID();
    if (action === 'add') setRequestId(id);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data, error } = await supabase.rpc('save_payment_receipt', {
        p_contract: contractId, p_month: ym, p_action: action, p_id: id,
        p_amount: action === 'remove' ? null : amount, p_date: action === 'remove' ? null : entry.date,
        p_memo: entry.memo, p_previous: receipt,
      });
      if (error || !data) {
        setError(error?.code === 'P0001' ? error.message : '입금 기록을 저장하지 못했습니다. 다시 시도해 주세요.');
        return;
      }
      if (action === 'add') setRequestId(null);
      setLedger(data as ReceiptLedger);
      stopEditing();
      setNotice(action === 'remove' ? '입금 기록을 삭제했습니다.' : '입금 기록을 저장했습니다.');
      onSaved();
    } catch {
      setError('입금 기록을 저장하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void save(editing ? 'edit' : 'add', editing);
  }

  return (
    <Modal open={open} title="납부 처리" onClose={() => { if (!busy) onClose(); }}>
      <div className="space-y-4">
        <div className="rounded-xl bg-blue-50 p-4 text-blue-900">
          <p className="font-bold">{tenantName}</p>
          <p className="mt-1 text-xs">{ym.replace('-', '년 ')}월분{data && ` · 납부 기한 ${formatDate(data.due_date)}`}</p>
          {data && <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
            <div><dt>청구액</dt><dd className="break-all font-bold">{formatKRW(data.charged)}</dd></div>
            <div><dt>입금 합계</dt><dd className="break-all font-bold">{formatKRW(data.received)}</dd></div>
            <div><dt>남은 금액</dt><dd className="break-all font-bold">{formatKRW(data.remaining)}</dd></div>
          </dl>}
        </div>
        {!ledger && <p role="status" className="text-sm text-gray-600">입금 기록을 불러오는 중입니다.</p>}
        {ledger === 'error' && <div className="space-y-2">
          <p role="alert" className="text-sm text-red-700">입금 기록을 불러오지 못했습니다.</p>
          <Button variant="secondary" onClick={reload}>다시 시도</Button>
        </div>}

        {data && !canRecord && <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">입금 기록을 볼 수 있습니다. 입금 추가·수정은 수납 권한이 있는 계정에서 할 수 있습니다.</p>}
        {data && canRecord && (editing || data.remaining > 0 ? (
          <form className="space-y-3" onSubmit={submit}>
            <div className="grid grid-cols-2 gap-3">
              <Field label="입금 금액" required>
                <Input required inputMode="numeric" value={entry.amount} suffix="원" placeholder="실제 입금액" disabled={busy}
                  hint="통장에 실제로 들어온 금액을 입력하세요. 나눠서 들어왔으면 입금 건마다 따로 기록합니다"
                  onChange={(event) => setDraft({ ...entry, amount: event.target.value })} />
              </Field>
              <Field label="입금일" required>
                <Input type="date" required max={today} className="min-w-0" value={entry.date} disabled={busy}
                  hint="실제로 입금된 날을 고르세요. 일자별 정산에 이 날짜로 집계됩니다"
                  onChange={(event) => setDraft({ ...entry, date: event.target.value })} />
              </Field>
            </div>
            {data.can_manage_notes && <details open={editing?.memo ? true : undefined}>
              <summary className="cursor-pointer text-sm font-medium text-gray-600">비고 (선택)</summary>
              <Input className="mt-2" aria-label="비고" value={entry.memo} placeholder="예: 계좌이체" disabled={busy}
                hint="입금 방법이나 입금자명 등 참고할 내용을 적으세요 (선택)"
                onChange={(event) => setDraft({ ...entry, memo: event.target.value })} />
            </details>}
            <div className="flex gap-2">
              {editing && <Button type="button" variant="ghost" disabled={busy} onClick={() => { stopEditing(); setError(''); }}>취소</Button>}
              <Button type="submit" disabled={busy || !entry.amount.trim()}>{busy ? '저장 중…' : editing ? '수정 저장' : '입금 추가'}</Button>
            </div>
          </form>
        ) : <p className="text-sm font-semibold text-emerald-700">{data.charged > 0 ? '완납되었습니다.' : '납부할 금액이 없습니다.'}</p>)}

        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
        {data && data.receipts.length > 0 && (
          <section aria-labelledby="receipt-history-title" className="border-t border-gray-100 pt-3">
            <div className="flex items-center justify-between gap-2">
              <h3 id="receipt-history-title" className="text-sm font-bold text-gray-900">입금 기록</h3>
              <Button type="button" variant="secondary" disabled={busy} className="!px-2 !py-1 text-xs" onClick={reload}>다시 불러오기</Button>
            </div>
            <ul className="divide-y divide-gray-100">
              {data.receipts.map((receipt) => (
                <li key={receipt.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0 break-words text-sm">
                    <p className="font-semibold">{formatKRW(receipt.amount_paid)}</p>
                    <p className="text-xs text-gray-600">{receipt.paid_at ? formatDate(receipt.paid_at) : '입금일 미입력'}{receipt.memo && ` · ${receipt.memo}`}</p>
                  </div>
                  {canRecord && <div className="flex gap-1.5">
                    <Button type="button" variant="ghost" className="!px-2 !py-1 text-xs" disabled={busy} onClick={() => startEditing(receipt)}>수정</Button>
                    <Button type="button" variant="danger" className="!px-2 !py-1 text-xs" disabled={busy}
                      onClick={() => { if (window.confirm('이 입금 기록을 삭제할까요?')) void save('remove', receipt); }}>삭제</Button>
                  </div>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
}
