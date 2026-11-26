import { useState } from 'react';
import { Copy, MessageCircle, MessageSquare } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { Button, Textarea } from '@/components/forms';
import { formatDate, formatKRW } from '@/lib/format';
import type { Contract, Unit } from '@/lib/types';

type ReminderModalProps = {
  open: boolean;
  onClose: () => void;
  contract: Contract;
  unit: Unit | null;
} & ({ kind: 'expiry' } | { kind?: 'payment'; ym: string; remaining: number });

function buildReminderText(
  contract: Contract,
  unit: Unit | null,
  ym: string,
  remaining: number
): string {
  const [y, m] = ym.split('-');
  return [
    `[월세 납부 안내]`,
    `${contract.tenant_name}님, 안녕하세요.`,
    `${y}년 ${m}월 월세가 미납되어 안내드립니다.`,
    ``,
    `· 호실: ${unit ? `${unit.room_number}호` : '-'}`,
    `· 납부 대상 금액: ${formatKRW(remaining)}`,
    `· 매월 납부일: ${contract.payment_day}일`,
    ``,
    `확인 후 입금 부탁드립니다. 감사합니다.`,
  ].join('\n');
}

export function ReminderModal(props: ReminderModalProps) {
  const { open, onClose, contract, unit } = props;
  const expiry = props.kind === 'expiry';
  const [text, setText] = useState(() => expiry ? [
    '[임대차 계약 만료 및 갱신 안내]',
    `${contract.tenant_name}님, 안녕하세요.`,
    `${unit ? `${unit.room_number}호 ` : ''}임대차 계약 종료일은 ${formatDate(contract.end_date)}입니다.`,
    '계약 갱신 의향이나 퇴거 일정 확인을 위해 회신 부탁드립니다. 감사합니다.',
  ].join('\n\n') : buildReminderText(contract, unit, props.ym, props.remaining));
  const [notice, setNotice] = useState('');
  const phone = contract.tenant_phone.replace(/\D/g, '');

  async function copyText(forKakao = false) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(forKakao ? '안내 문구를 복사했습니다. 카카오톡 대화창에 붙여넣어 보내세요.' : '안내 문구를 복사했습니다.');
    } catch {
      setNotice('복사할 수 없습니다. 안내 문구를 직접 선택해 복사해 주세요.');
    }
  }

  return (
    <Modal open={open} title={expiry ? '계약 만료·갱신 안내' : '납부 안내 보내기'} onClose={onClose}>
      <div className="space-y-4">
        <div className="rounded-xl bg-blue-50 p-4 text-sm">
          <p className="font-semibold text-blue-900">
            {contract.tenant_name}
            {unit ? ` · ${unit.room_number}호` : ''}
          </p>
          <p className="mt-0.5 text-xs text-blue-700">
            {expiry ? `만료일 ${formatDate(contract.end_date)}` : `${props.ym.replace('-', '년 ')}월 미납 ${formatKRW(props.remaining)}`} · 연락처{' '}
            {contract.tenant_phone || '미등록'}
          </p>
        </div>

        <div>
          <span className="block text-sm font-medium text-gray-700 mb-1.5">안내 문구</span>
          <Textarea aria-label="안내 문구" rows={8} value={text} onChange={(e) => { setText(e.target.value); setNotice(''); }} />
          <p className="mt-1.5 text-xs text-gray-400">문구를 자유롭게 수정한 뒤 보낼 수 있습니다.</p>
        </div>

        <div className="grid gap-2">
          {phone ? (
            <a
              href={`sms:${phone}?body=${encodeURIComponent(text)}`}
              className="flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700 transition-colors"
            >
              <MessageSquare className="h-4 w-4" />
              문자 앱에서 작성
            </a>
          ) : (
            <p className="rounded-lg bg-amber-50 px-3.5 py-2.5 text-xs text-amber-700">
              임차인 연락처가 등록되지 않아 문자 보내기를 사용할 수 없습니다. 계약 정보에서 연락처를
              추가해 주세요.
            </p>
          )}
          <button
            onClick={() => copyText(true)}
            className="flex items-center justify-center gap-2 rounded-lg bg-amber-400 px-4 py-3 text-sm font-semibold text-amber-950 hover:bg-amber-300 transition-colors"
          >
            <MessageCircle className="h-4 w-4" />
            카카오톡용 문구 복사
          </button>
          <Button variant="ghost" onClick={() => copyText()}>
            <Copy className="h-4 w-4" /> 문구만 복사
          </Button>
          {notice && <p role="status" className="text-sm text-gray-700">{notice}</p>}
        </div>
      </div>
    </Modal>
  );
}
