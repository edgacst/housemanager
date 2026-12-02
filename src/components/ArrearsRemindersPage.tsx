import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Mail, Send } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/forms';
import { ReminderSetupGuide } from '@/components/ReminderSetupGuide';
import {
  DEFAULT_REMINDER_SETTINGS, REMINDER_MODE_LABELS, fetchDueReminders, fetchOwnerReminderSettings, fetchReminderIdentity,
  fetchReminderLogs, getServiceMailStatus, parseReminderSteps, reminderServiceEnabled, reminderStepLabel, runRemindersNow,
  saveBuildingReminderMode, saveOwnerReminderSettings, saveReminderIdentity, sendPreviewMail,
  type BuildingReminderMode, type DueReminder, type ReminderIdentity, type ReminderLog, type ReminderRule, type ServiceMailStatus,
} from '@/lib/arrearsReminders';
import { formatBuildingRoom, formatDate, formatKRW, todayISO } from '@/lib/format';
import { parseFeeAmount } from '@/lib/feeNotices';
import type { Building, Contract, Unit } from '@/lib/types';
import { useTeamAccess } from '@/lib/teamAccess';
import { fetchLateInterestRate, saveLateInterestRate } from '@/lib/tenantNotices';
import { PreDuePanel } from '@/components/PreDuePanel';
import { ExpiryNoticePanel } from '@/components/ExpiryNoticePanel';
import { ProFeatureNotice } from '@/components/ProFeatureNotice';
import { useProFeatures } from '@/lib/proFeatures';

interface Props {
  buildings: Building[];
  units: Unit[];
  contracts: Contract[];
  backAction: ReactNode;
  reload: () => Promise<void>;
}

export function ArrearsRemindersPage({ buildings, units, contracts, backAction, reload }: Props) {
  const { isOwner, canCompanyWide } = useTeamAccess();
  const pro = useProFeatures();
  const [due, setDue] = useState<DueReminder[] | null>(null);
  const [logs, setLogs] = useState<ReminderLog[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [identity, setIdentity] = useState<ReminderIdentity | null>(null);
  const [service, setService] = useState<ServiceMailStatus | null>(null);
  const [ruleEnabled, setRuleEnabled] = useState<boolean | null>(null);

  const refresh = useCallback(async () => {
    setLoadError('');
    try {
      const [dueRows, logRows, rule, sender] = await Promise.all([
        fetchDueReminders(), fetchReminderLogs(), fetchOwnerReminderSettings(), fetchReminderIdentity(),
      ]);
      setDue(dueRows);
      setLogs(logRows);
      setRuleEnabled(rule.enabled);
      setIdentity(sender);
    } catch {
      setLoadError('안내 정보를 불러오지 못했습니다.');
    }
  }, []);

  const active = contracts.filter((contract) => contract.status === 'active');
  const missingEmail = active.filter((contract) => !contract.tenant_email);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!reminderServiceEnabled) { setService({ mailReady: false }); return; }
    getServiceMailStatus().then(setService).catch(() => setService({ mailReady: false }));
  }, []);

  return (
    <div className="space-y-5">
      {backAction}
      <div>
        <h1 className="text-2xl font-bold text-gray-900">미납 자동 안내</h1>
        <p className="mt-1 text-sm text-gray-600">
          납부기한이 지난 미납이 있으면 정해 둔 일정에 따라 세입자에게 <strong>이메일</strong>과 <strong>PC·휴대폰 알림(웹 푸시)</strong>으로 안내합니다.
          같은 미납에 같은 단계 안내는 한 번만 보내고, 입금이 확인되면 다음 안내는 보내지 않습니다. 밤 9시부터 아침 8시까지는 보내지 않습니다.
        </p>
      </div>

      {!pro && (
        <ProFeatureNotice feature="미납 자동 안내 · 납부일 전 안내 · 계약 만료 안내"
          detail="스타터 요금제에서는 세입자에게 자동 안내가 나가지 않습니다. 미납 목록은 수납 화면에서 확인하고 직접 연락할 수 있습니다. 프로로 바꾸면 정해 둔 일정에 따라 회사 이름으로 이메일과 알림이 자동으로 나갑니다." />
      )}

      <ReminderSetupGuide status={{
        activeContracts: active.length, contractsWithEmail: active.length - missingEmail.length,
        missingEmailNames: missingEmail.map((contract) => contract.tenant_name), ruleEnabled,
        senderName: identity?.effective_sender_name ?? '', replyTo: identity?.effective_reply_to ?? '',
      }} />

      {isOwner ? <>
        <SenderPanel identity={identity} service={service} onSaved={refresh} />
        <RuleSettings buildings={buildings} onSaved={async () => { await reload(); await refresh(); }} />
        <LateInterestSettings />
      </> : (
        <p className="rounded-2xl bg-white p-4 text-sm text-gray-600 shadow-sm">
          발신 정보와 안내 규칙은 대표 계정에서 설정합니다. 이 화면에서는 보낼 안내와 보낸 기록을 확인할 수 있습니다.
        </p>
      )}

      {pro && <>
        <PreDuePanel canEdit={isOwner} mailReady={Boolean(service?.mailReady)} contracts={contracts} />
        <ExpiryNoticePanel canEdit={isOwner} mailReady={Boolean(service?.mailReady)} contracts={contracts} />
        <DuePanel due={due} mailReady={Boolean(service?.mailReady)} onSent={refresh} canSend={canCompanyWide('payments')} />
      </>}

      {loadError && <p role="alert" className="text-sm text-red-600">{loadError} <button type="button" className="font-semibold underline" onClick={() => void refresh()}>다시 시도</button></p>}
      <HistoryPanel logs={logs} buildings={buildings} units={units} contracts={contracts} />
    </div>
  );
}

/* ───────────── 발신 정보 (세입자에게 보이는 보낸사람·답장 주소) ───────────── */

function SenderPanel({ identity, service, onSaved }: {
  identity: ReminderIdentity | null;
  service: ServiceMailStatus | null;
  onSaved: () => Promise<void>;
}) {
  const [senderName, setSenderName] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!identity) return;
    setSenderName(identity.sender_name);
    setReplyTo(identity.reply_to);
  }, [identity]);

  async function act(task: () => Promise<string>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      setMessage(await task());
    } catch (taskError) {
      setError(taskError instanceof Error ? taskError.message : '처리하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void act(async () => {
      await saveReminderIdentity({ senderName, replyTo });
      await onSaved();
      return '발신 정보를 저장했습니다.';
    });
  }

  const shownName = identity?.effective_sender_name || '불러오는 중…';
  const shownReply = identity?.effective_reply_to || '없음';
  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="sender-title">
      <h2 id="sender-title" className="flex items-center gap-2 font-bold text-gray-900"><Mail size={18} aria-hidden="true" /> 발신 정보</h2>
      <p className="mt-1 text-sm text-gray-600">안내 메일은 우리 회사 이름으로 발송됩니다. 가입할 때 입력한 회사 이름과 이메일을 그대로 쓰므로 <strong>따로 설정하지 않아도 됩니다.</strong></p>

      <dl className="mt-3 grid gap-2 rounded-xl bg-gray-50 p-3 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-gray-500">세입자에게 보이는 보낸사람</dt><dd className="font-semibold text-gray-900 [overflow-wrap:anywhere]">{shownName}</dd></div>
        <div><dt className="text-xs text-gray-500">세입자가 답장하면 받는 곳</dt><dd className="font-semibold text-gray-900 [overflow-wrap:anywhere]">{shownReply}</dd></div>
        <div className="sm:col-span-2"><dt className="text-xs text-gray-500">메일 맨 아래 서명</dt><dd className="text-gray-900">{shownName}</dd></div>
      </dl>
      {service && !service.mailReady && (
        <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">지금은 서비스 메일 발송이 준비 중이라 이메일 대신 PC·휴대폰 알림(웹 푸시)으로만 안내합니다.</p>
      )}

      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-semibold text-blue-700">이름이나 답장 받을 이메일 바꾸기 (선택)</summary>
        <form onSubmit={save} className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="보낸사람 이름">
            <Input value={senderName} maxLength={40} disabled={busy || !identity} onChange={(event) => setSenderName(event.target.value)}
              placeholder={identity?.effective_sender_name || '예: (주)행복임대'}
              hint="세입자 메일함과 메일 맨 아래 서명에 표시할 회사 이름입니다. 비워 두면 가입할 때 입력한 회사 이름을 씁니다" />
          </Field>
          <Field label="답장 받을 이메일">
            <Input type="email" value={replyTo} maxLength={254} disabled={busy || !identity} onChange={(event) => setReplyTo(event.target.value)}
              placeholder={identity?.login_email || 'manager@example.com'}
              hint="세입자가 안내 메일에 답장하면 이 주소로 갑니다. 비워 두면 로그인 이메일로 받습니다" />
          </Field>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button type="submit" variant="secondary" disabled={busy || !identity}>{busy ? '저장 중…' : '발신 정보 저장'}</Button>
          </div>
        </form>
      </details>

      {reminderServiceEnabled && service?.mailReady && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" variant="ghost" disabled={busy || !identity?.effective_reply_to}
            onClick={() => void act(async () => `${(await sendPreviewMail()).sentTo} 주소로 미리보기 메일을 보냈습니다. 세입자에게 가는 모양 그대로 확인해 보세요.`)}>
            내 메일로 미리보기 받기
          </Button>
          <span className="text-xs text-gray-500">예시 내용으로 된 안내 메일을 답장 받을 이메일로 보내 드립니다. (하루 5번)</span>
        </div>
      )}
      {message && <p role="status" className="mt-2 text-sm font-medium text-emerald-700">{message}</p>}
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
    </section>
  );
}

/* ───────────── 안내 규칙 (모든 건물 공통 + 건물별 예외) ───────────── */

interface RuleDraft { days: string[]; minAmount: string; hour: string }

const toDraft = (rule: ReminderRule): RuleDraft => ({
  days: [0, 1, 2].map((index) => rule.steps[index] === undefined ? '' : String(rule.steps[index])),
  minAmount: String(rule.minAmount),
  hour: String(rule.hour),
});

function fromDraft(draft: RuleDraft): ReminderRule | string {
  const steps = parseReminderSteps(draft.days);
  if (typeof steps === 'string') return steps;
  const minAmount = parseFeeAmount(draft.minAmount);
  if (minAmount === null) return '최소 금액은 0원 이상 숫자로 입력해 주세요.';
  return { steps, minAmount, hour: Number(draft.hour) };
}

function RuleFields({ draft, onChange, busy }: { draft: RuleDraft; onChange: (draft: RuleDraft) => void; busy: boolean }) {
  const stepNames = ['1차 안내', '2차 안내', '3차(최종) 안내'];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
      {stepNames.map((name, index) => (
        <Field key={name} label={name}>
          <Input inputMode="numeric" suffix="일 후" value={draft.days[index]} disabled={busy} placeholder={index === 0 ? '1' : '사용 안 함'}
            onChange={(event) => onChange({ ...draft, days: draft.days.map((value, position) => position === index ? event.target.value : value) })}
            hint={index === 0
              ? '납부기한이 지나고 며칠 뒤에 첫 안내를 보낼지 입력하세요 (예: 1)'
              : `${name}를 납부기한 며칠 뒤에 보낼지 입력하세요. 앞 단계보다 늦어야 하고, 비우면 보내지 않습니다`} />
        </Field>
      ))}
      <Field label="최소 금액">
        <Input inputMode="numeric" suffix="원" value={draft.minAmount} disabled={busy} onChange={(event) => onChange({ ...draft, minAmount: event.target.value })}
          hint="미납 합계가 이 금액보다 적으면 안내하지 않습니다. 소액 차이로 안내가 가지 않게 할 때 씁니다" />
      </Field>
      <Field label="발송 시각">
        <Select value={draft.hour} disabled={busy} onChange={(event) => onChange({ ...draft, hour: event.target.value })}
          hint="이 시각 이후에 보냅니다. 밤 9시부터 아침 8시까지는 보내지 않습니다">
          {Array.from({ length: 13 }, (_, index) => index + 8).map((value) => <option key={value} value={value}>{value}시부터</option>)}
        </Select>
      </Field>
    </div>
  );
}

function RuleSettings({ buildings, onSaved }: { buildings: Building[]; onSaved: () => Promise<void> }) {
  const [enabled, setEnabled] = useState(false);
  const [draft, setDraft] = useState<RuleDraft>(() => toDraft(DEFAULT_REMINDER_SETTINGS));
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    fetchOwnerReminderSettings()
      .then((settings) => { setEnabled(settings.enabled); setDraft(toDraft(settings)); })
      .catch(() => setError('공통 규칙을 불러오지 못했습니다.'))
      .finally(() => setLoaded(true));
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    const rule = fromDraft(draft);
    if (typeof rule === 'string') { setError(rule); return; }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await saveOwnerReminderSettings({ enabled, ...rule });
      setMessage(enabled ? '저장했습니다. 모든 건물(예외 건물 제외)에 자동 안내를 보냅니다.' : '저장했습니다. 자동 안내를 보내지 않습니다.');
      await onSaved();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '저장하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  const exceptions = buildings.filter((building) => (building.reminder_mode ?? 'default') !== 'default').length;
  return (
    <section className="space-y-4 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="rule-title">
      <form onSubmit={save} className="space-y-3">
        <div>
          <h2 id="rule-title" className="font-bold text-gray-900">안내 규칙 · 모든 건물 공통</h2>
          <p className="text-sm text-gray-600">한 번 저장하면 모든 건물과 <strong>앞으로 등록할 건물</strong>에 적용됩니다. 안내 일정은 가장 오래된 미납의 납부기한으로부터 지난 일수이며, 마지막 단계는 &lsquo;최종 안내&rsquo; 문구로 보냅니다.</p>
        </div>
        <label className="flex items-center gap-2 font-semibold text-gray-900">
          <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={enabled} disabled={busy || !loaded} onChange={(event) => setEnabled(event.target.checked)} />
          미납 자동 안내 사용
        </label>
        <RuleFields draft={draft} onChange={setDraft} busy={busy || !loaded} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy || !loaded}>{busy ? '저장 중…' : '공통 규칙 저장'}</Button>
          {message && <p role="status" className="text-sm font-medium text-emerald-700">{message}</p>}
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </div>
      </form>

      <details className="rounded-xl border border-gray-100 p-3" open={exceptions > 0}>
        <summary className="cursor-pointer text-sm font-semibold text-gray-900">
          건물별 예외 설정 {exceptions > 0 ? `(${exceptions}개 건물)` : '(모든 건물이 공통 규칙을 따름)'}
        </summary>
        <p className="mt-2 text-xs text-gray-600">일정이 다른 건물만 &lsquo;이 건물만 따로 설정&rsquo;을, 안내를 보내지 않을 건물은 &lsquo;보내지 않음&rsquo;을 고르세요.</p>
        <ul className="mt-2 divide-y divide-gray-100">
          {buildings.map((building) => <BuildingRuleRow key={building.id} building={building} fallback={draft} onSaved={onSaved} />)}
        </ul>
      </details>
    </section>
  );
}

function BuildingRuleRow({ building, fallback, onSaved }: { building: Building; fallback: RuleDraft; onSaved: () => Promise<void> }) {
  const savedMode = building.reminder_mode ?? 'default';
  const [mode, setMode] = useState<BuildingReminderMode>(savedMode);
  const [draft, setDraft] = useState<RuleDraft>(() => savedMode === 'custom'
    ? toDraft({ steps: building.reminder_steps ?? [1, 7, 30], minAmount: building.reminder_min_amount ?? 10000, hour: building.reminder_hour ?? 10 })
    : fallback);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function persist(nextMode: BuildingReminderMode, rule?: ReminderRule) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await saveBuildingReminderMode(building.id, nextMode, rule);
      setMessage('저장했습니다.');
      await onSaved();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '저장하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  function changeMode(nextMode: BuildingReminderMode) {
    setMode(nextMode);
    setMessage('');
    // 공통 규칙·보내지 않음은 바로 저장한다. 따로 설정은 값을 입력한 뒤 저장 버튼으로 저장한다.
    if (nextMode !== 'custom') void persist(nextMode);
  }

  function saveCustom(event: FormEvent) {
    event.preventDefault();
    const rule = fromDraft(draft);
    if (typeof rule === 'string') { setError(rule); return; }
    void persist('custom', rule);
  }

  return (
    <li className="space-y-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-gray-900">{building.name}</span>
        <div className="w-48">
          <Select aria-label={`${building.name} 자동 안내 적용 방식`} value={mode} disabled={busy}
            onChange={(event) => changeMode(event.target.value as BuildingReminderMode)}
            hint="공통 규칙을 따를지, 이 건물만 일정을 따로 정할지, 이 건물은 안내를 보내지 않을지 고르세요">
            {Object.entries(REMINDER_MODE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </div>
      </div>
      {mode === 'custom' && (
        <form onSubmit={saveCustom} className="space-y-3 rounded-lg bg-gray-50 p-3">
          <RuleFields draft={draft} onChange={setDraft} busy={busy} />
          <Button type="submit" variant="secondary" disabled={busy} className="!px-3 !py-2 text-xs">{busy ? '저장 중…' : `${building.name} 규칙 저장`}</Button>
        </form>
      )}
      {message && <p role="status" className="text-sm font-medium text-emerald-700">{message}</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </li>
  );
}

/* ───────────── 지금 보낼 안내 ───────────── */

function DuePanel({ due, mailReady, onSent, canSend }: { due: DueReminder[] | null; mailReady: boolean; onSent: () => Promise<void>; canSend: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', hour12: false }).format(new Date()));
  const quiet = hour < 8 || hour >= 21;

  async function send() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await runRemindersNow();
      const parts = [`안내 ${result.notices}건`, `이메일 ${result.emailed}건`, `웹 푸시 ${result.pushed}건`];
      if (result.failed) parts.push(`이메일 실패 ${result.failed}건`);
      if (result.noChannel) parts.push(`연락 수단 없음 ${result.noChannel}건`);
      setMessage(`${parts.join(' · ')}을 처리했습니다.`);
      await onSent();
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : '안내를 보내지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="due-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="due-title" className="font-bold text-gray-900">지금 보낼 안내 {due ? `${due.length}건` : ''}</h2>
        {reminderServiceEnabled && canSend && (
          <Button type="button" disabled={busy || !due?.length || quiet} onClick={() => void send()}>
            <Send size={16} aria-hidden="true" /> {busy ? '보내는 중…' : '지금 보내기'}
          </Button>
        )}
      </div>
      <p className="text-sm text-gray-600">
        {quiet ? '지금은 발송하지 않는 시간(밤 9시~아침 8시)입니다. ' : ''}
        자동 발송은 건물별 발송 시각 이후에 로컬 서버가 처리합니다. [지금 보내기]는 발송 시각을 기다리지 않고 바로 보냅니다.
      </p>
      {due === null && <p role="status" className="text-sm text-gray-500">불러오는 중…</p>}
      {due?.length === 0 && <p className="text-sm text-gray-600">지금 보낼 안내가 없습니다. (자동 안내를 켰을 때, 보내지 않음으로 정한 건물을 뺀 진행 중인 계약만 확인합니다)</p>}
      {due && due.length > 0 && (
        <ul className="divide-y divide-gray-100">
          {due.map((item) => {
            const channels = [
              item.tenant_email ? (mailReady ? `이메일 ${item.tenant_email}` : '이메일 (서비스 발송 준비 중)') : '',
              item.tenant_id ? '웹 푸시' : '',
            ].filter(Boolean);
            return (
              <li key={item.contract_id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">{item.tenant_name} · {formatBuildingRoom(item.building_name, item.room_number)}</p>
                  <p className="text-gray-600">{reminderStepLabel(item.step, item.step_count)} · 납부기한 {formatDate(item.anchor_due)}부터 {item.days_overdue}일 지남 · {item.items.length}개월</p>
                  <p className={channels.length ? 'text-gray-500' : 'text-amber-800'}>
                    {channels.length ? `보낼 곳: ${channels.join(', ')}` : '보낼 곳이 없습니다. 계약에 이메일을 등록하거나 세입자 포털을 연결해 주세요.'}
                  </p>
                </div>
                <strong className="whitespace-nowrap text-red-700">{formatKRW(item.total)}</strong>
              </li>
            );
          })}
        </ul>
      )}
      {message && <p role="status" className="text-sm font-medium text-emerald-700">{message}</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </section>
  );
}

/* ───────────── 발송 이력 ───────────── */

const emailStatusLabels: Record<ReminderLog['email_status'], string> = { pending: '보내는 중', sent: '발송', failed: '실패', skipped: '보내지 않음' };

function HistoryPanel({ logs, buildings, units, contracts }: { logs: ReminderLog[] | null; buildings: Building[]; units: Unit[]; contracts: Contract[] }) {
  const lookup = useMemo(() => {
    const unitById = new Map(units.map((unit) => [unit.id, unit]));
    const buildingById = new Map(buildings.map((building) => [building.id, building]));
    return new Map(contracts.map((contract) => {
      const unit = unitById.get(contract.unit_id);
      return [contract.id, { name: contract.tenant_name, place: formatBuildingRoom(buildingById.get(unit?.building_id ?? '')?.name, unit?.room_number) }];
    }));
  }, [buildings, contracts, units]);

  return (
    <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="history-title">
      <h2 id="history-title" className="font-bold text-gray-900">발송 이력 (최근 50건)</h2>
      {logs === null && <p role="status" className="text-sm text-gray-500">불러오는 중…</p>}
      {logs?.length === 0 && <p className="text-sm text-gray-600">아직 보낸 안내가 없습니다.</p>}
      {logs && logs.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="border-b text-xs text-gray-600 [&_th]:whitespace-nowrap">
              <tr><th className="py-2 pr-2">보낸 시각</th><th className="pr-2">세입자</th><th className="pr-2">단계</th><th className="pr-2 text-right">미납 합계</th><th className="pr-2">이메일</th><th className="pr-2">웹 푸시</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {logs.map((log) => {
                const who = lookup.get(log.contract_id);
                const sentAt = new Date(log.created_at);
                return (
                  <tr key={log.id} className="align-top">
                    <td className="whitespace-nowrap py-2 pr-2">{formatDate(todayISO(sentAt))} {sentAt.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul' })}</td>
                    <td className="pr-2">{who ? <>{who.name}<span className="block text-xs text-gray-500">{who.place}</span></> : '삭제된 계약'}</td>
                    <td className="whitespace-nowrap pr-2">{log.step}차</td>
                    <td className="whitespace-nowrap pr-2 text-right">{formatKRW(log.total_amount)}</td>
                    <td className="pr-2">
                      <span className={log.email_status === 'failed' ? 'text-red-700' : log.email_status === 'sent' ? 'text-emerald-700' : 'text-gray-500'}>
                        {emailStatusLabels[log.email_status]}
                      </span>
                      {log.email_to && <span className="block text-xs text-gray-500">{log.email_to}</span>}
                      {log.error && <span className="block text-xs text-red-600">{log.error}</span>}
                    </td>
                    <td className="whitespace-nowrap pr-2">{log.push_status === 'queued' ? '보냄' : '포털 미연결'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** 연체 이자(선택): 연 이율을 정하면 미납 목록에 참고 금액을 함께 보여 준다. 자동으로 청구하지는 않는다. */
function LateInterestSettings() {
  const [rate, setRate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  // 저장된 값을 다 불러오기 전에는 입력을 막아, 늦게 도착한 값이 입력한 값을 덮어쓰지 않게 한다.
  useEffect(() => {
    let active = true;
    fetchLateInterestRate()
      .then((value) => { if (active) setRate(String(value)); })
      .catch(() => { if (active) { setRate('0'); setMessage({ text: '저장된 연체 이자 설정을 불러오지 못했습니다.', error: true }); } });
    return () => { active = false; };
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const value = Number(rate || 0);
      await saveLateInterestRate(value);
      setMessage({ text: value > 0 ? `연 ${value}%로 저장했습니다. 미납 목록에 연체 이자(참고)가 표시됩니다.` : '연체 이자 표시를 껐습니다.', error: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '저장하지 못했습니다.', error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="late-interest-title">
      <h2 id="late-interest-title" className="font-bold text-gray-900">연체 이자 (선택)</h2>
      <p className="text-sm text-gray-600">
        계약서에 연체 이자 약정이 있을 때 연 이율을 입력하면, 미납 목록에 납부기한 다음 날부터 오늘까지의 연체 이자를 참고 금액으로 보여 줍니다.
        자동으로 청구하거나 안내 메일에 넣지는 않습니다. 이자제한법에 따라 연 20%를 넘을 수 없습니다.
      </p>
      <form onSubmit={save} className="flex flex-wrap items-end gap-2">
        <div className="w-40">
          <Field label="연 이율">
            <Input inputMode="decimal" value={rate ?? ''} suffix="%" disabled={busy || rate === null} onChange={(event) => setRate(event.target.value.replace(/[^0-9.]/g, ''))}
              hint="0이면 표시하지 않습니다. 예: 12 (연 12%)" />
          </Field>
        </div>
        <Button type="submit" variant="secondary" disabled={busy || rate === null}>{busy ? '저장 중…' : '저장'}</Button>
      </form>
      {message && <p role={message.error ? 'alert' : 'status'} className={`text-sm ${message.error ? 'text-red-700' : 'text-green-700'}`}>{message.text}</p>}
    </section>
  );
}
