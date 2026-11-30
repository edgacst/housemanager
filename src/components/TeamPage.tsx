import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Copy, UserPlus, UsersRound } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/forms';
import { formatDate, todayISO } from '@/lib/format';
import {
  TEAM_ROLE_DESCRIPTIONS, TEAM_ROLE_LABELS, cancelTeamInvite, fetchTeam, inviteTeamMember, removeTeamMember, updateTeamMember,
  type TeamInvite, type TeamMember, type TeamOverview, type TeamRole,
} from '@/lib/team';
import type { Building } from '@/lib/types';

interface Scope { all: boolean; ids: string[] }

function scopeText(scope: Scope, buildings: Building[]) {
  if (scope.all) return '모든 건물';
  const names = buildings.filter((building) => scope.ids.includes(building.id)).map((building) => building.name);
  return names.length ? names.join(', ') : '담당 건물 없음';
}

function ScopePicker({ scope, onChange, buildings, disabled, idPrefix }: {
  scope: Scope; onChange: (scope: Scope) => void; buildings: Building[]; disabled: boolean; idPrefix: string;
}) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium text-gray-700">담당 건물</legend>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="radio" name={`${idPrefix}-scope`} className="accent-blue-600" checked={scope.all}
          onChange={() => onChange({ ...scope, all: true })} /> 모든 건물 (앞으로 등록할 건물 포함)</label>
        <label className="flex items-center gap-2"><input type="radio" name={`${idPrefix}-scope`} className="accent-blue-600" checked={!scope.all}
          onChange={() => onChange({ ...scope, all: false })} /> 선택한 건물만</label>
      </div>
      {!scope.all && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-gray-50 p-2 text-sm">
          {buildings.length === 0 && <span className="text-gray-500">등록된 건물이 없습니다.</span>}
          {buildings.map((building) => (
            <label key={building.id} className="flex items-center gap-1.5">
              <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={scope.ids.includes(building.id)}
                onChange={(event) => onChange({ ...scope, ids: event.target.checked ? [...scope.ids, building.id] : scope.ids.filter((id) => id !== building.id) })} />
              {building.name}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

function RoleSelect({ value, onChange, disabled, hint }: { value: TeamRole; onChange: (role: TeamRole) => void; disabled: boolean; hint?: string }) {
  return (
    <Select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as TeamRole)}
      hint={hint ?? '팀원이 할 수 있는 일을 고르세요. 아래 역할 안내를 참고하세요'}>
      {Object.entries(TEAM_ROLE_LABELS).map(([role, label]) => <option key={role} value={role}>{label}</option>)}
    </Select>
  );
}

function LinkBox({ link, children }: { link: string; children?: ReactNode }) {
  const [copied, setCopied] = useState('');
  return (
    <div className="space-y-2 rounded-xl bg-blue-50 p-3 text-sm">
      {children}
      <div className="flex gap-2">
        <div className="min-w-0 flex-1"><Input aria-label="초대 링크" readOnly value={link} onFocus={(event) => event.target.select()} /></div>
        <Button type="button" variant="secondary" onClick={async () => {
          try { await navigator.clipboard.writeText(link); setCopied('링크를 복사했습니다.'); }
          catch { setCopied('링크를 선택해 복사해 주세요.'); }
        }}><Copy size={16} aria-hidden="true" /> 복사</Button>
      </div>
      {copied && <p role="status" className="text-xs text-blue-900">{copied}</p>}
    </div>
  );
}

/** 대표 전용: 팀원(부계정) 초대와 역할·담당 건물 관리 */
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
        <p className="mt-1 text-sm text-gray-600">직원이나 관리인을 팀원(부계정)으로 초대하면, 각자 자기 계정으로 로그인해 정해진 역할과 건물 범위에서 회사 자료를 다룹니다.</p>
        {team && (
          <p className="mt-2 text-sm font-semibold text-gray-900">
            팀원 {team.used}명{team.limit === null ? ' (제한 없음)' : ` / ${team.limit}명`}
            <span className="ml-1 font-normal text-gray-600">(초대 대기 포함)</span>
          </p>
        )}
      </div>

      <section className="rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="role-guide-title">
        <h2 id="role-guide-title" className="font-bold text-gray-900">역할 안내</h2>
        <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
          {(Object.keys(TEAM_ROLE_LABELS) as TeamRole[]).map((role) => (
            <div key={role} className="rounded-lg bg-gray-50 p-2"><dt className="font-semibold text-gray-900">{TEAM_ROLE_LABELS[role]}</dt><dd className="text-gray-600">{TEAM_ROLE_DESCRIPTIONS[role]}</dd></div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-gray-500">요금제·구독, 팀원 관리, 백업·복원, 건물 삭제, 미납 자동 안내 규칙은 대표만 할 수 있습니다.</p>
      </section>

      <InviteForm buildings={buildings} disabled={!team || full} full={full} onInvited={load} />

      {loadError && <p role="alert" className="text-sm text-red-600">{loadError} <button type="button" className="underline" onClick={() => void load()}>다시 시도</button></p>}
      {team && team.invites.length > 0 && (
        <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="invites-title">
          <h2 id="invites-title" className="font-bold text-gray-900">수락 대기 중인 초대 {team.invites.length}건</h2>
          <ul className="divide-y divide-gray-100">
            {team.invites.map((invite) => <InviteRow key={invite.id} invite={invite} buildings={buildings} onChanged={load} />)}
          </ul>
        </section>
      )}
      {team && (
        <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="members-title">
          <h2 id="members-title" className="font-bold text-gray-900">팀원 {team.members.length}명</h2>
          {team.members.length === 0 && <p className="text-sm text-gray-600">아직 팀원이 없습니다. 위에서 초대해 보세요.</p>}
          <ul className="divide-y divide-gray-100">
            {team.members.map((member) => <MemberRow key={member.member_id} member={member} buildings={buildings} onChanged={load} />)}
          </ul>
        </section>
      )}
    </div>
  );
}

function InviteForm({ buildings, disabled, full, onInvited }: { buildings: Building[]; disabled: boolean; full: boolean; onInvited: () => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<TeamRole>('cashier');
  const [scope, setScope] = useState<Scope>({ all: true, ids: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState<{ url: string; email: string } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const url = await inviteTeamMember({ email, role, allBuildings: scope.all, buildingIds: scope.ids });
      setLink({ url, email: email.trim().toLowerCase() });
      setEmail('');
      await onInvited();
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : '초대를 만들지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="invite-title">
      <h2 id="invite-title" className="flex items-center gap-2 font-bold text-gray-900"><UserPlus size={18} aria-hidden="true" /> 팀원 초대</h2>
      {full && <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">현재 요금제의 팀원 수를 모두 사용했습니다. 팀원을 더 두려면 <a href="/pricing" className="font-semibold underline">요금제 안내</a>에서 더 큰 요금제를 확인해 주세요.</p>}
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field label="초대할 이메일" required>
          <Input type="email" value={email} required disabled={busy || disabled} onChange={(event) => setEmail(event.target.value)} placeholder="staff@example.com"
            hint="팀원이 로그인에 쓸 이메일을 입력하세요. 이 이메일로 가입·인증한 계정만 초대를 수락할 수 있습니다" />
        </Field>
        <Field label="역할" required>
          <RoleSelect value={role} onChange={setRole} disabled={busy || disabled} />
        </Field>
        <div className="sm:col-span-2"><ScopePicker scope={scope} onChange={setScope} buildings={buildings} disabled={busy || disabled} idPrefix="invite" /></div>
        <div className="sm:col-span-2"><Button type="submit" disabled={busy || disabled}>{busy ? '만드는 중…' : '초대 링크 만들기'}</Button></div>
      </form>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {link && (
        <LinkBox link={link.url}>
          <p className="text-blue-900"><strong>{link.email}</strong> 초대 링크를 만들었습니다. 문자·카카오톡·이메일로 전달해 주세요.</p>
          <p className="text-xs text-blue-900">7일 동안 유효합니다. 받은 사람이 링크를 열고 이 이메일로 회원가입(또는 로그인)한 뒤 수락하면 팀원이 됩니다. 이 링크는 지금만 볼 수 있으니 바로 복사해 두세요.</p>
        </LinkBox>
      )}
    </section>
  );
}

function InviteRow({ invite, buildings, onChanged }: { invite: TeamInvite; buildings: Building[]; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');

  async function act(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await task(); } catch (actionError) { setError(actionError instanceof Error ? actionError.message : '처리하지 못했습니다.'); } finally { setBusy(false); }
  }

  return (
    <li className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="font-semibold text-gray-900">{invite.email}</p>
          <p className="text-gray-600">{TEAM_ROLE_LABELS[invite.role]} · {scopeText({ all: invite.all_buildings, ids: invite.building_ids }, buildings)}</p>
          <p className={invite.expired ? 'text-red-700' : 'text-gray-500'}>{invite.expired ? '만료됨' : `${formatDate(todayISO(new Date(invite.expires_at)))}까지 유효`}</p>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" className="!px-3 !py-2 text-xs" disabled={busy}
            onClick={() => void act(async () => {
              setLink(await inviteTeamMember({ email: invite.email, role: invite.role, allBuildings: invite.all_buildings, buildingIds: invite.building_ids }));
              await onChanged();
            })}>링크 다시 만들기</Button>
          <Button type="button" variant="ghost" className="!px-3 !py-2 text-xs" disabled={busy}
            onClick={() => { if (confirm(`${invite.email} 초대를 취소할까요?`)) void act(async () => { await cancelTeamInvite(invite.id); await onChanged(); }); }}>초대 취소</Button>
        </div>
      </div>
      {link && <LinkBox link={link}><p className="text-xs text-blue-900">새 링크입니다. 이전 링크는 더 이상 쓸 수 없습니다.</p></LinkBox>}
      {error && <p role="alert" className="text-red-600">{error}</p>}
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
        <form className="grid gap-3 rounded-xl bg-gray-50 p-3 sm:grid-cols-2"
          onSubmit={(event) => { event.preventDefault(); void act(() => updateTeamMember({ memberId: member.member_id, role, allBuildings: scope.all, buildingIds: scope.ids })); }}>
          <Field label="역할"><RoleSelect value={role} onChange={setRole} disabled={busy} hint="바꾸면 팀원이 다음 화면부터 바로 새 역할로 일합니다" /></Field>
          <div className="sm:col-span-2"><ScopePicker scope={scope} onChange={setScope} buildings={buildings} disabled={busy} idPrefix={`member-${member.member_id}`} /></div>
          <div className="sm:col-span-2"><Button type="submit" disabled={busy}>{busy ? '저장 중…' : '저장'}</Button></div>
        </form>
      )}
      {error && <p role="alert" className="text-red-600">{error}</p>}
    </li>
  );
}
