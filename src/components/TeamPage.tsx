import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Check, UserPlus, UsersRound } from 'lucide-react';
import { Button, Field, Input } from '@/components/forms';
import { formatDate, todayISO } from '@/lib/format';
import {
  TEAM_ROLE_DESCRIPTIONS, TEAM_ROLE_LABELS, addTeamMember, cancelTeamInvite, changeTeamInviteEmail, fetchTeam, notifyTeamMember, removeTeamMember, updateTeamMember,
  type TeamInvite, type TeamMember, type TeamOverview, type TeamRole,
} from '@/lib/team';
import { useProFeatures } from '@/lib/proFeatures';
import type { Building } from '@/lib/types';

interface Scope { all: boolean; ids: string[] }
const ROLES: TeamRole[] = ['cashier', 'accountant', 'admin', 'viewer'];

function scopeText(scope: Scope, buildings: Building[]) {
  if (scope.all) return '모든 건물';
  const names = buildings.filter((building) => scope.ids.includes(building.id)).map((building) => building.name);
  return names.length ? names.join(', ') : '담당 건물 없음';
}

/** 역할은 설명이 붙은 카드 4개 중에서 누른다. */
function RoleCards({ value, onChange, disabled, name }: { value: TeamRole; onChange: (role: TeamRole) => void; disabled: boolean; name: string }) {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium text-gray-700">역할</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {ROLES.map((role) => {
          const selected = value === role;
          return (
            <label key={role} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm transition-colors ${selected ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'}`}>
              <input type="radio" name={name} className="sr-only" checked={selected} onChange={() => onChange(role)} />
              <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300'}`} aria-hidden="true">
                {selected && <Check size={11} strokeWidth={3} />}
              </span>
              <span><span className="block font-semibold text-gray-900">{TEAM_ROLE_LABELS[role]}</span><span className="text-gray-600">{TEAM_ROLE_DESCRIPTIONS[role]}</span></span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** 담당 건물: 기본은 모든 건물. 일부 건물만 맡길 때만 펼친다. */
function ScopePicker({ scope, onChange, buildings, disabled }: { scope: Scope; onChange: (scope: Scope) => void; buildings: Building[]; disabled: boolean }) {
  const pro = useProFeatures();
  // 스타터는 새로 건물별 담당을 정할 수 없다. 이미 정해 둔 팀원은 모든 건물로 되돌리는 것만 할 수 있다.
  const locked = !pro && scope.all;
  return (
    <fieldset className="space-y-2 text-sm" disabled={disabled}>
      <legend className="sr-only">담당 건물</legend>
      <label className="flex items-center gap-2 font-medium text-gray-700">
        <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={!scope.all} disabled={locked} onChange={(event) => onChange({ ...scope, all: !event.target.checked })} />
        일부 건물만 맡기기 {locked
          ? <span className="font-normal text-gray-500">(프로 요금제 기능 · 스타터에서는 팀원이 모든 건물을 맡습니다)</span>
          : <span className="font-normal text-gray-500">(체크하지 않으면 앞으로 등록할 건물까지 모든 건물)</span>}
      </label>
      {!scope.all && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-gray-50 p-2">
          {buildings.length === 0 && <span className="text-gray-500">등록된 건물이 없습니다.</span>}
          {buildings.map((building) => (
            <label key={building.id} className="flex items-center gap-1.5">
              <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={scope.ids.includes(building.id)} disabled={!pro}
                onChange={(event) => onChange({ ...scope, ids: event.target.checked ? [...scope.ids, building.id] : scope.ids.filter((id) => id !== building.id) })} />
              {building.name}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/** 대표 전용: 팀원(부계정) 추가와 역할·담당 건물 관리 */
export function TeamPage({ buildings, backAction }: { buildings: Building[]; backAction: ReactNode }) {
  const [team, setTeam] = useState<TeamOverview | null>(null);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    setLoadError('');
    try {
      setTeam(await fetchTeam());
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : '팀원 목록을 불러오지 못했습니다.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const full = team !== null && team.limit !== null && team.used >= team.limit;
  return (
    <div className="space-y-5">
      {backAction}
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><UsersRound className="h-6 w-6" aria-hidden="true" /> 팀원 관리</h1>
        <p className="mt-1 text-sm text-gray-600">직원의 이메일을 등록하면, 그 직원이 같은 이메일로 하우스매니저에 가입하고 로그인할 때 자동으로 팀원이 됩니다.</p>
        {team && (
          <p className="mt-2 text-sm font-semibold text-gray-900">
            팀원 {team.used}명{team.limit === null ? ' (제한 없음)' : ` / ${team.limit}명`}
            <span className="ml-1 font-normal text-gray-600">(가입 대기 포함)</span>
          </p>
        )}
      </div>

      <AddMemberForm buildings={buildings} disabled={!team || full} full={full} onAdded={load} />

      {loadError && <p role="alert" className="text-sm text-red-600">{loadError} <button type="button" className="underline" onClick={() => void load()}>다시 시도</button></p>}
      {team && team.invites.length > 0 && (
        <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="invites-title">
          <h2 id="invites-title" className="font-bold text-gray-900">가입·로그인 대기 {team.invites.length}명</h2>
          <p className="text-xs text-gray-500">아래 이메일로 가입(이미 가입했다면 로그인)하고 이메일 인증을 마치면 자동으로 팀원 목록으로 옮겨집니다.</p>
          <ul className="divide-y divide-gray-100">
            {team.invites.map((invite) => <PendingRow key={invite.id} invite={invite} buildings={buildings} onChanged={load} />)}
          </ul>
        </section>
      )}
      {team && (
        <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="members-title">
          <h2 id="members-title" className="font-bold text-gray-900">활동 중인 팀원 {team.members.length}명</h2>
          {team.members.length === 0 && <p className="text-sm text-gray-600">아직 활동 중인 팀원이 없습니다.</p>}
          <ul className="divide-y divide-gray-100">
            {team.members.map((member) => <MemberRow key={member.member_id} member={member} buildings={buildings} onChanged={load} />)}
          </ul>
        </section>
      )}
      <p className="text-xs text-gray-500">요금제·구독, 팀원 관리, 백업·복원, 건물 삭제, 미납 자동 안내 규칙은 대표만 할 수 있습니다.</p>
    </div>
  );
}

function AddMemberForm({ buildings, disabled, full, onAdded }: { buildings: Building[]; disabled: boolean; full: boolean; onAdded: () => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<TeamRole>('cashier');
  const [scope, setScope] = useState<Scope>({ all: true, ids: [] });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    const target = email.trim().toLowerCase();
    try {
      await addTeamMember({ email: target, role, allBuildings: scope.all, buildingIds: scope.ids });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '팀원을 추가하지 못했습니다.', error: true });
      setBusy(false);
      return;
    }
    // 등록 결과는 바로 보여 주고, 안내 메일은 뒤에서 보낸 뒤 문구만 바꾼다(메일 서버가 느려도 기다리지 않게).
    setMessage({ text: `${target} 을(를) 등록했습니다. 가입 안내 메일을 보내는 중…`, error: false });
    setEmail('');
    setBusy(false);
    void onAdded();
    const { sent } = await notifyTeamMember(target);
    setMessage({
      text: sent
        ? `${target} 을(를) 등록하고 가입 안내 메일을 보냈습니다. 이 이메일로 가입하고 로그인하면 자동으로 팀원이 됩니다.`
        : `${target} 을(를) 등록했습니다. 직원에게 "이 이메일로 하우스매니저에 가입하고 로그인하라"고 알려 주세요.`,
      error: false,
    });
  }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="add-member-title">
      <h2 id="add-member-title" className="flex items-center gap-2 font-bold text-gray-900"><UserPlus size={18} aria-hidden="true" /> 팀원 추가</h2>
      {full && <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">현재 요금제의 팀원 수를 모두 사용했습니다. 팀원을 더 두려면 <a href="/pricing" className="font-semibold underline">요금제 안내</a>에서 더 큰 요금제를 확인해 주세요.</p>}
      <form onSubmit={submit} className="space-y-3">
        <Field label="직원 이메일" required>
          <Input type="email" value={email} required disabled={busy || disabled} onChange={(event) => setEmail(event.target.value)} placeholder="staff@example.com"
            hint="직원이 하우스매니저에 가입할(또는 이미 가입한) 이메일을 입력하세요" />
        </Field>
        <RoleCards value={role} onChange={setRole} disabled={busy || disabled} name="new-member-role" />
        <ScopePicker scope={scope} onChange={setScope} buildings={buildings} disabled={busy || disabled} />
        <Button type="submit" disabled={busy || disabled || (!scope.all && scope.ids.length === 0)}>{busy ? '추가하는 중…' : '팀원 추가'}</Button>
      </form>
      {message && <p role={message.error ? 'alert' : 'status'} className={`rounded-lg p-2 text-sm ${message.error ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-900'}`}>{message.text}</p>}
    </section>
  );
}

const ACCOUNT_STATUS: Record<NonNullable<TeamInvite['account_status']>, { text: string; tone: string }> = {
  none: { text: '이 이메일로 가입한 계정이 아직 없습니다. 직원이 가입 전이 아니라면 이메일에 오타가 없는지 확인해 주세요.', tone: 'bg-amber-50 text-amber-900' },
  unconfirmed: { text: '가입했지만 이메일 인증 전입니다. 직원에게 받은 메일의 [이메일 인증하기]를 누르라고 알려 주세요.', tone: 'bg-blue-50 text-blue-900' },
  ready: { text: '가입·인증을 마쳤습니다. 직원이 다음에 로그인하면 바로 합류합니다.', tone: 'bg-green-50 text-green-800' },
  blocked: { text: '이 이메일 계정은 직접 건물을 등록해 쓰고 있거나 이미 다른 회사의 팀원이라 합류할 수 없습니다. 팀원용 다른 이메일로 등록해 주세요.', tone: 'bg-red-50 text-red-800' },
};

function PendingRow({ invite, buildings, onChanged }: { invite: TeamInvite; buildings: Building[]; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState(invite.email);
  const status = invite.account_status ? ACCOUNT_STATUS[invite.account_status] : null;

  async function act(task: () => Promise<void>) {
    setBusy(true);
    setNote(null);
    try { await task(); } catch (error) { setNote({ text: error instanceof Error ? error.message : '처리하지 못했습니다.', error: true }); } finally { setBusy(false); }
  }

  return (
    <li className="space-y-1 py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="font-semibold text-gray-900">{invite.email}</p>
          <p className="text-gray-600">{TEAM_ROLE_LABELS[invite.role]} · {scopeText({ all: invite.all_buildings, ids: invite.building_ids }, buildings)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="ghost" className="!px-3 !py-2 text-xs" disabled={busy} onClick={() => { setEditing((value) => !value); setEmail(invite.email); setNote(null); }}>
            {editing ? '닫기' : '이메일 수정'}
          </Button>
          <Button type="button" variant="secondary" className="!px-3 !py-2 text-xs" disabled={busy}
            onClick={() => void act(async () => {
              const { sent } = await notifyTeamMember(invite.email);
              setNote(sent ? { text: '안내 메일을 다시 보냈습니다.', error: false } : { text: '메일 발송이 설정되어 있지 않습니다. 직원에게 직접 알려 주세요.', error: true });
            })}>안내 메일 보내기</Button>
          <Button type="button" variant="ghost" className="!px-3 !py-2 text-xs" disabled={busy}
            onClick={() => { if (confirm(`${invite.email} 등록을 취소할까요?`)) void act(async () => { await cancelTeamInvite(invite.id); await onChanged(); }); }}>등록 취소</Button>
        </div>
      </div>
      {status && <p className={`rounded-lg px-2.5 py-1.5 text-xs ${status.tone}`}>{status.text}</p>}
      {editing && (
        <form className="flex flex-wrap items-end gap-2 rounded-xl bg-gray-50 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void act(async () => {
              await changeTeamInviteEmail(invite.id, email);
              setEditing(false);
              await onChanged();
            });
          }}>
          <div className="min-w-0 flex-1">
            <Field label="바른 이메일">
              <Input type="email" required value={email} disabled={busy} onChange={(event) => setEmail(event.target.value)} hint="직원이 가입한(가입할) 이메일을 정확히 입력하세요" />
            </Field>
          </div>
          <Button type="submit" disabled={busy || email.trim().toLowerCase() === invite.email}>{busy ? '저장 중…' : '저장'}</Button>
        </form>
      )}
      {note && <p role={note.error ? 'alert' : 'status'} className={note.error ? 'text-amber-800' : 'text-green-700'}>{note.text}</p>}
    </li>
  );
}

function MemberRow({ member, buildings, onChanged }: { member: TeamMember; buildings: Building[]; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [role, setRole] = useState<TeamRole>(member.role);
  const [scope, setScope] = useState<Scope>({ all: member.all_buildings, ids: member.building_ids });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function act(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await task(); setEditing(false); await onChanged(); }
    catch (actionError) { setError(actionError instanceof Error ? actionError.message : '처리하지 못했습니다.'); }
    finally { setBusy(false); }
  }

  return (
    <li className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="font-semibold text-gray-900">{member.name ? `${member.name} · ` : ''}{member.email}</p>
          <p className="text-gray-600">{TEAM_ROLE_LABELS[member.role]} · {scopeText({ all: member.all_buildings, ids: member.building_ids }, buildings)}</p>
          <p className="text-xs text-gray-500">{formatDate(todayISO(new Date(member.created_at)))} 합류</p>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" className="!px-3 !py-2 text-xs" disabled={busy} onClick={() => setEditing((value) => !value)}>
            {editing ? '닫기' : '역할·건물 변경'}
          </Button>
          <Button type="button" variant="ghost" className="!px-3 !py-2 text-xs" disabled={busy}
            onClick={() => { if (confirm(`${member.email} 님을 팀에서 내보낼까요? 바로 회사 자료에 접근할 수 없게 됩니다.`)) void act(() => removeTeamMember(member.member_id)); }}>
            내보내기
          </Button>
        </div>
      </div>
      {editing && (
        <form className="space-y-3 rounded-xl bg-gray-50 p-3"
          onSubmit={(event) => { event.preventDefault(); void act(() => updateTeamMember({ memberId: member.member_id, role, allBuildings: scope.all, buildingIds: scope.ids })); }}>
          <RoleCards value={role} onChange={setRole} disabled={busy} name={`role-${member.member_id}`} />
          <ScopePicker scope={scope} onChange={setScope} buildings={buildings} disabled={busy} />
          <Button type="submit" disabled={busy || (!scope.all && scope.ids.length === 0)}>{busy ? '저장 중…' : '저장'}</Button>
        </form>
      )}
      {error && <p role="alert" className="text-red-600">{error}</p>}
    </li>
  );
}
