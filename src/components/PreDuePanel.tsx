import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CalendarClock } from 'lucide-react';
import { Button, Field, Select } from '@/components/forms';
import { formatBuildingRoom, formatDate, formatKRW, todayISO } from '@/lib/format';
import {
  fetchPreDueLogs, fetchPreDueSettings, fetchUpcomingPreDue, savePreDueSettings,
  type PreDueLog, type PreDueSettings, type UpcomingPreDue,
} from '@/lib/arrearsReminders';
import type { Contract } from '@/lib/types';

const statusText: Record<PreDueLog['email_status'], string> = { pending: '보내는 중', sent: '보냄', failed: '실패', skipped: '보내지 않음' };
const monthText = (ym: string) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5, 7))}월`;

/** 납부일 전 안내: 납부일 며칠 전에 세입자에게 금액·기한·입금 계좌를 이메일로 미리 알린다. */
export function PreDuePanel({ canEdit, mailReady, contracts }: { canEdit: boolean; mailReady: boolean; contracts: Contract[] }) {
  const [settings, setSettings] = useState<PreDueSettings | null>(null);
  const [upcoming, setUpcoming] = useState<UpcomingPreDue[] | null>(null);
  const [logs, setLogs] = useState<PreDueLog[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const contractById = new Map(contracts.map((contract) => [contract.id, contract]));

  const load = useCallback(async () => {
    try {
      const [saved, list, history] = await Promise.all([fetchPreDueSettings(), fetchUpcomingPreDue(), fetchPreDueLogs()]);
      setSettings(saved);
      setUpcoming(list);
      setLogs(history);
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '납부일 전 안내 정보를 불러오지 못했습니다.', error: true });
      setSettings((current) => current ?? { enabled: false, days: 3 });
      setUpcoming((current) => current ?? []);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings) return;
    setBusy(true);
    setMessage(null);
    try {
      await savePreDueSettings(settings);
      setMessage({ text: settings.enabled ? `납부일 ${settings.days}일 전부터 안내 메일을 보냅니다.` : '납부일 전 안내를 껐습니다.', error: false });
      await load();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '저장하지 못했습니다.', error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="pre-due-title">
      <h2 id="pre-due-title" className="flex items-center gap-2 font-bold text-gray-900"><CalendarClock size={18} aria-hidden="true" /> 납부일 전 안내</h2>
      <p className="text-sm text-gray-600">
        납부일이 다가오면 세입자에게 이번 달 납부 금액, 납부일, 입금 계좌를 <strong>이메일</strong>로 미리 알립니다. 관리비 고지서를 발행했으면 항목별 금액이 함께 들어갑니다.
        미납 안내와 같은 보낸사람 이름·발송 시각을 쓰고, 한 달에 한 번만 보냅니다. 이미 완납했으면 보내지 않습니다.
      </p>
      {!mailReady && <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">지금은 서비스 메일 발송이 설정되지 않아 안내 메일이 나가지 않습니다. 운영자가 메일을 설정하면 자동으로 보내기 시작합니다.</p>}
      {settings && (
        <form onSubmit={save} className="flex flex-wrap items-end gap-3">
          <label className="flex items-center gap-2 pb-2 text-sm font-medium text-gray-800">
            <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={settings.enabled} disabled={!canEdit || busy}
              onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })} />
            납부일 전 안내 사용
          </label>
          <div className="w-40">
            <Field label="보내는 때">
              <Select value={String(settings.days)} disabled={!canEdit || busy} onChange={(event) => setSettings({ ...settings, days: Number(event.target.value) })}
                hint="납부일 며칠 전부터 보낼지 고르세요. 그 기간 안에 한 번 보냅니다">
                {[1, 2, 3, 5, 7, 10, 14].map((days) => <option key={days} value={days}>납부일 {days}일 전</option>)}
              </Select>
            </Field>
          </div>
          {canEdit && <Button type="submit" variant="secondary" disabled={busy}>{busy ? '저장 중…' : '저장'}</Button>}
        </form>
      )}
      {!canEdit && <p className="text-xs text-gray-500">설정은 대표 계정에서 바꿀 수 있습니다.</p>}
      {message && <p role={message.error ? 'alert' : 'status'} className={`text-sm ${message.error ? 'text-red-700' : 'text-green-700'}`}>{message.text}</p>}

      {settings?.enabled && upcoming && (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-gray-900">곧 보낼 안내 {upcoming.length}건</h3>
          {upcoming.length === 0 && <p className="text-xs text-gray-500">기간 안에 납부일이 오는, 이메일이 등록된 미납 계약이 없습니다.</p>}
          <ul className="divide-y divide-gray-100 text-sm">
            {upcoming.slice(0, 20).map((item) => (
              <li key={`${item.contract_id}-${item.period_ym}`} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span>{item.tenant_name} · {formatBuildingRoom(item.building_name, item.room_number)}</span>
                <span className="text-gray-600">{monthText(item.period_ym)}분 · 납부일 {formatDate(item.due_date)} · {formatKRW(item.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {logs.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold text-gray-900">보낸 기록 (최근 {logs.length}건)</summary>
          <ul className="mt-1 divide-y divide-gray-100">
            {logs.map((log) => (
              <li key={log.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span>{contractById.get(log.contract_id)?.tenant_name ?? '계약'} · {monthText(log.period_ym)}분 {formatKRW(log.amount)}</span>
                <span className={log.email_status === 'failed' ? 'text-red-700' : 'text-gray-600'}>
                  {statusText[log.email_status]} · {formatDate(todayISO(new Date(log.created_at)))}{log.error ? ` · ${log.error}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
