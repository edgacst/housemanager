import { useState, type FormEvent } from 'react';
import { CircleCheck } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { Button, Field, Input, Textarea } from '@/components/forms';
import { useAuth } from '@/lib/auth';
import { submitSubscriptionRequest, type RequestablePlan } from '@/lib/accountPlan';
import { formatPlanCapacity, type PaidSubscriptionPlan } from '@/lib/subscriptionPlans';

/** 이 플랜 구독하기: 신청을 받아 담당자가 결제 방법을 안내하고, 결제 확인 후 요금제를 적용한다. */
export function SubscribeDialog({ plan, onClose }: { plan: PaidSubscriptionPlan; onClose: () => void }) {
  const { session } = useAuth();
  const metadata = session?.user.user_metadata ?? {};
  const [contactName, setContactName] = useState<string>(
    (typeof metadata.company_name === 'string' && metadata.company_name) || (typeof metadata.full_name === 'string' && metadata.full_name) || '',
  );
  const [phone, setPhone] = useState<string>(typeof metadata.contact_phone === 'string' ? metadata.contact_phone : '');
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await submitSubscriptionRequest({ plan: plan.id as RequestablePlan, contactName, phone, memo });
      setSent(true);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '구독 신청을 접수하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title={`${plan.name} 구독하기`} onClose={() => { if (!busy) onClose(); }}>
      {sent ? (
        <div className="space-y-4">
          <p role="status" className="flex items-center gap-2 font-bold text-emerald-800">
            <CircleCheck size={21} aria-hidden="true" /> 구독 신청이 접수되었습니다.
          </p>
          <p className="text-sm text-gray-700">입력하신 연락처로 담당자가 결제 방법(계좌이체, 세금계산서 발행)을 안내드립니다. 결제가 확인되면 바로 {plan.name} 요금제가 적용됩니다.</p>
          <div className="flex justify-end"><Button type="button" onClick={onClose}>확인</Button></div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div className="rounded-xl bg-gray-50 p-3 text-sm">
            <p className="font-bold text-gray-900">{plan.name} · {plan.price} <span className="font-normal text-gray-600">{'priceDetail' in plan ? plan.priceDetail : ''}</span></p>
            <p className="mt-1 text-gray-700">{formatPlanCapacity(plan.capacity)}</p>
          </div>
          <Field label="담당자 이름 또는 회사명" required>
            <Input value={contactName} maxLength={80} disabled={busy} onChange={(event) => setContactName(event.target.value)}
              hint="결제 안내를 받을 담당자 이름이나 회사명을 입력하세요" />
          </Field>
          <Field label="연락받을 전화번호" required>
            <Input type="tel" value={phone} maxLength={32} disabled={busy} onChange={(event) => setPhone(event.target.value)} placeholder="010-1234-5678"
              hint="결제 방법을 안내받을 전화번호를 입력하세요" />
          </Field>
          <Field label="요청 사항 (선택)">
            <Textarea rows={3} maxLength={1000} value={memo} disabled={busy} onChange={(event) => setMemo(event.target.value)}
              placeholder="예: 세금계산서 발행 필요, 연간 결제 희망"
              hint="세금계산서 발행, 결제 희망일 등 요청 사항이 있으면 적어 주세요" />
          </Field>
          <p className="text-xs text-gray-600">신청하면 담당자가 결제 방법을 안내드리고, 결제가 확인되면 요금제가 적용됩니다. 무료 체험 중이라면 남은 체험 기간은 그대로 쓸 수 있습니다.</p>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>취소</Button>
            <Button type="submit" disabled={busy}>{busy ? '신청 중…' : '구독 신청'}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
