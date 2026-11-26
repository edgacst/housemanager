import { useState } from 'react';
import { AlertTriangle, Bell, CalendarClock, Sparkles } from 'lucide-react';
import { PaymentModal } from '@/components/PaymentModal';
import { ReminderModal } from '@/components/ReminderModal';
import { formatKRW, formatDate, daysUntil } from '@/lib/format';
import { EXPIRY_REMINDER_DAYS, EXPIRY_REMINDER_WINDOWS, isDueSoon } from '@/lib/dashboard';
import { monthlyDueInfo, missingPaymentContracts } from '@/lib/billing';
import { generateMonthlyPayments } from '@/lib/payments';
import { supabase } from '@/lib/supabase';
import { Button, Field, Select } from '@/components/forms';
import type { Contract, Payment, RenewalStatus, Unit } from '@/lib/types';

interface UnpaidPageProps {
  contracts: Contract[];
  payments: Payment[];
  units: Unit[];
  today: string;
  reload: () => Promise<void>;
}

export function UnpaidPage({ contracts, payments, units, today, reload }: UnpaidPageProps) {
  const [target, setTarget] = useState<{ contract: Contract; ym: string; payment: Payment | null } | null>(null);
  const [reminder, setReminder] = useState<{ contract: Contract; ym: string; remaining: number } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const unitById = new Map(units.map((u) => [u.id, u]));
  const ym = today.slice(0, 7);
  const missingCount = missingPaymentContracts(contracts, payments, ym).length;

  async function handleGenerate() {
    setGenerating(true);
    setGenerateError(null);
    try {
      await generateMonthlyPayments(contracts, payments, ym);
      await reload();
    } catch {
      setGenerateError('납부 기록 생성에 실패했습니다. 다시 시도해 주세요.');
    } finally {
      setGenerating(false);
    }
  }

  const rows = monthlyDueInfo(contracts, payments, ym, today)
    .filter((row) => row.overdue)
    .sort((a, b) => b.remaining - a.remaining);

  const total = rows.reduce((s, r) => s + r.remaining, 0);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-gray-900">미납 목록</h1>

      <div className="rounded-2xl bg-red-500 p-4 text-white shadow-sm">
        <div className="flex items-center gap-2 text-red-100">
          <AlertTriangle className="h-4 w-4" />
          <span className="text-xs font-medium">{ym.replace('-', '년 ')}월 미납</span>
        </div>
        <p className="mt-1.5 text-3xl font-bold">{formatKRW(total)}</p>
        <p className="mt-1 text-xs text-red-100">{rows.length}건 미납</p>
      </div>

      {missingCount > 0 && (
        <button
          onClick={handleGenerate}
          disabled={generating}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-white border border-blue-200 px-4 py-3 text-sm font-semibold text-blue-700 hover:bg-blue-50 transition-colors disabled:opacity-50"
        >
          <Sparkles className="h-4 w-4" />
          {generating ? '생성 중...' : `이번 달 납부 기록 ${missingCount}건 생성`}
        </button>
      )}

      {generateError && <p role="alert" className="text-sm text-red-600">{generateError}</p>}

      {rows.length === 0 ? (
        <div className="rounded-2xl bg-white p-10 text-center shadow-sm">
          <p className="text-sm text-green-600 font-medium">납부일이 지난 미납 건이 없습니다.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map(({ contract, payment, expected, paid, remaining, dueDate }) => {
            const unit = unitById.get(contract.unit_id);
            return (
              <li key={contract.id} className="rounded-2xl bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-bold text-gray-900">{contract.tenant_name}</p>
                    <p className="text-xs text-gray-400">
                      {unit ? `${unit.room_number}호 · ` : ''}납부일 {formatDate(dueDate)}
                    </p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${paid > 0 ? 'bg-amber-50 text-amber-600' : 'bg-red-50 text-red-600'}`}>
                    {paid > 0 ? '일부납' : '미납'}
                  </span>
                </div>
                <div className="mt-3 flex items-end justify-between">
                  <div>
                    <p className="text-xs text-gray-400">
                      {formatKRW(paid)} / {formatKRW(expected)}
                    </p>
                    <p className="text-lg font-bold text-red-600">미납 {formatKRW(remaining)}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setReminder({ contract, ym, remaining })}
                      className="flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-2 text-xs font-semibold text-amber-950 hover:bg-amber-300 transition-colors"
                    >
                      <Bell className="h-3.5 w-3.5" />
                      납부 안내
                    </button>
                    <button
                      onClick={() => setTarget({ contract, ym, payment })}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors"
                    >
                      납부 처리
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {target && (
        <PaymentModal
          open
          contract={target.contract}
          ym={target.ym}
          payment={target.payment}
          onClose={() => setTarget(null)}
          onSaved={reload}
        />
      )}

      {reminder && (
        <ReminderModal
          open
          contract={reminder.contract}
          unit={unitById.get(reminder.contract.unit_id) ?? null}
          ym={reminder.ym}
          remaining={reminder.remaining}
          onClose={() => setReminder(null)}
        />
      )}
    </div>
  );
}

interface ExpiringPageProps {
  contracts: Contract[];
  units: Unit[];
  today: string;
  reload: () => Promise<void>;
}

const renewalLabels: Record<RenewalStatus, string> = {
  pending: '미확인',
  renew: '갱신 예정',
  leave: '퇴거 예정',
};

export function ExpiringPage({ contracts, units, today, reload }: ExpiringPageProps) {
  const [windowDays, setWindowDays] = useState<number>(EXPIRY_REMINDER_DAYS);
  const [reminder, setReminder] = useState<Contract | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ id: string; error: boolean; text: string } | null>(null);
  const unitById = new Map(units.map((u) => [u.id, u]));
  const expiring = contracts
    .filter((c) => isDueSoon(c, today, windowDays))
    .sort((a, b) => a.end_date.localeCompare(b.end_date));

  async function updateRenewal(contract: Contract, status: RenewalStatus) {
    setSaving(contract.id);
    setFeedback(null);
    const { data, error } = await supabase.from('contracts').update({ renewal_status: status })
      .eq('id', contract.id).eq('status', 'active').eq('end_date', contract.end_date)
      .eq('renewal_status', contract.renewal_status ?? 'pending').select('id').maybeSingle();
    if (data) await reload();
    setFeedback({ id: contract.id, error: !data, text: data ? '갱신 의향을 저장했습니다.' : error ? '갱신 의향을 저장하지 못했습니다.' : '계약 정보가 변경되었습니다. 목록을 새로고침해 주세요.' });
    setSaving(null);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-bold text-gray-900">계약 만료·갱신</h1>
        <Field label="만료 범위">
          <Select value={windowDays} onChange={(event) => setWindowDays(Number(event.target.value))} className="!w-36">
            {EXPIRY_REMINDER_WINDOWS.map((days) => <option key={days} value={days}>{days}일 이내</option>)}
          </Select>
        </Field>
      </div>

      {expiring.length === 0 ? (
        <div className="rounded-2xl bg-white p-10 text-center shadow-sm">
          <CalendarClock className="mx-auto h-10 w-10 text-gray-300" />
          <p className="mt-3 text-sm text-gray-500">{windowDays}일 이내 만료되는 계약이 없습니다.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {expiring.map((c) => {
            const unit = unitById.get(c.unit_id);
            const d = daysUntil(c.end_date, today);
            return (
              <li key={c.id} className="rounded-2xl bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-bold text-gray-900">{c.tenant_name}</p>
                    <p className="text-xs text-gray-400">{unit ? `${unit.room_number}호` : ''} · {c.tenant_phone}</p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${d <= 7 ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-600'}`}>
                    {d === 0 ? '오늘 만료' : `D-${d}`}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <div className="rounded-xl bg-gray-50 p-3">
                    <p className="text-xs text-gray-400">계약 종료일</p>
                    <p className="font-semibold text-gray-900">{formatDate(c.end_date)}</p>
                  </div>
                  <div className="rounded-xl bg-gray-50 p-3">
                    <p className="text-xs text-gray-400">월 납부액</p>
                    <p className="font-semibold text-gray-900">{formatKRW(c.monthly_rent + c.maintenance_fee)}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-end justify-between gap-2">
                  <Field label="갱신 의향">
                    <Select value={c.renewal_status ?? 'pending'} disabled={saving !== null} onChange={(event) => updateRenewal(c, event.target.value as RenewalStatus)}>
                      {Object.entries(renewalLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
                    </Select>
                  </Field>
                  <Button type="button" variant="secondary" onClick={() => setReminder(c)}><Bell className="h-4 w-4" /> 계약 만료 안내</Button>
                </div>
                {feedback?.id === c.id && <p role={feedback.error ? 'alert' : 'status'} className={`mt-2 text-sm ${feedback.error ? 'text-red-700' : 'text-green-700'}`}>{feedback.text}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {reminder && <ReminderModal open kind="expiry" contract={reminder} unit={unitById.get(reminder.unit_id) ?? null} onClose={() => setReminder(null)} />}
    </div>
  );
}
