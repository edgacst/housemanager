import { useRef, useState, type FormEvent } from 'react';
import { CircleCheck } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { Button, Field, Input, Textarea } from '@/components/forms';
import { normalizeInquiryPhone } from '@/lib/siteInquiries';
import type { PaidSubscriptionPlan } from '@/lib/subscriptionPlans';
import { supabase } from '@/lib/supabase';

export function PlanInquiryDialog({ plan, onClose }: { plan: PaidSubscriptionPlan; onClose: () => void }) {
  const attempt = useRef<{ id: string; content: string } | null>(null);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    setError('');
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name') ?? '').trim();
    const phone = String(form.get('phone') ?? '').trim();
    const message = String(form.get('message') ?? '').trim();
    if (!/^\+?[0-9]{7,15}$/.test(normalizeInquiryPhone(phone))) {
      setError('연락받을 전화번호를 올바르게 입력해 주세요.');
      return;
    }
    if (!name || !message) {
      setError('이름 또는 회사명과 문의 내용을 입력해 주세요.');
      return;
    }

    const content = JSON.stringify([plan.id, name, phone, message]);
    if (attempt.current?.content !== content) attempt.current = { id: crypto.randomUUID(), content };
    sending.current = true;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('submit_site_plan_inquiry', {
        p_id: attempt.current.id, p_plan: plan.id, p_contact_name: name, p_phone: phone, p_message: message,
      });
      if (error) throw error;
      setSent(true);
    } catch {
      setError('문의를 접수하지 못했습니다. 입력한 내용을 확인하고 다시 시도해 주세요.');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal open title={`${plan.name} 문의하기`} onClose={() => { if (!sending.current) onClose(); }}>
      {sent ? (
        <div className="space-y-4">
          <p role="status" className="flex items-center gap-2 font-bold text-emerald-800">
            <CircleCheck size={21} aria-hidden="true" /> 문의가 접수되었습니다.
          </p>
          <p className="text-sm text-gray-700">입력하신 전화번호로 답변드리겠습니다.</p>
          <div className="flex justify-end"><Button type="button" onClick={onClose}>확인</Button></div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <Field label="이름 또는 회사명" required><Input name="name" required maxLength={80} autoFocus /></Field>
            <Field label="전화번호" required>
              <Input name="phone" type="tel" autoComplete="tel" required maxLength={32} placeholder="010-0000-0000" />
            </Field>
            <Field label="문의 내용" required>
              <Textarea name="message" required rows={5} maxLength={2000} />
            </Field>
          </fieldset>
          <p className="break-keep text-xs leading-relaxed text-gray-600">
            입력하신 정보는 문의 답변에 사용됩니다. <a href="/privacy" target="_blank" rel="noreferrer" className="font-medium underline">개인정보처리방침</a>
          </p>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>취소</Button>
            <Button type="submit" disabled={busy}>{busy ? '접수 중…' : '문의 접수'}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
