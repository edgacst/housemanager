import { useEffect, useState, type FormEvent } from 'react';
import { Search, Trash2 } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/forms';
import { PLAN_LABELS, saveAccountPlan, usageText, type AccountPlan, type PlanId } from '@/lib/accountPlan';
import { formatDate } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { signupSourceLabel } from '@/lib/signupSource';

const pageSize = 20;
const memberTypes = { personal: '개인회원', business: '사업자 회원', tenant: '세입자', staff: '팀원' } as const;
const joinDateFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeZone: 'Asia/Seoul' });

interface Member {
  id: string;
  login: string | null;
  display_name: string | null;
  member_type: keyof typeof memberTypes;
  is_site_admin: boolean;
  created_at: string | null;
  signup_source: string | null;
  signup_campaign: string | null;
  plan: AccountPlan;
  subscription: { max_buildings: number | null; max_units: number | null; max_members: number | null; max_storage_gb: number | null; note: string } | null;
  usage: { buildings: number; units: number };
}

interface MemberList {
  rows: Member[];
  total: number;
}

export function AdminMembers() {
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState({ keyword: '', page: 0 });
  const [list, setList] = useState<MemberList | 'forbidden' | 'error' | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const { keyword, page } = query;

  useEffect(() => {
    const controller = new AbortController();
    void supabase.rpc('site_admin_members', { p_search: query.keyword, p_offset: query.page * pageSize, p_limit: pageSize })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) {
          setList(error.code === '42501' ? 'forbidden' : 'error');
          return;
        }
        const result = data as MemberList;
        const lastPage = Math.max(0, Math.ceil(result.total / pageSize) - 1);
        if (query.page > lastPage) {
          setQuery({ keyword: query.keyword, page: lastPage });
          return;
        }
        setList(result);
      });
    return () => controller.abort();
  }, [query]);

  function load(keyword: string, page = 0) {
    setList(null);
    setQuery({ keyword, page });
  }

  return (
    <section id="admin-members" aria-labelledby="admin-members-title" data-tone="mint" className="tinted-card rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id="admin-members-title" className="text-xl font-bold">회원 목록</h2>
        {list && typeof list !== 'string' && (
          <p role="status" className="text-sm tabular-nums text-slate-600">{keyword ? '검색 결과' : '전체'} {list.total.toLocaleString('ko-KR')}명</p>
        )}
      </div>

      <form role="search" aria-label="회원 검색" className="mt-4 flex max-w-xl flex-wrap gap-2" onSubmit={(event) => {
        event.preventDefault();
        load(term.trim());
      }}>
        <div className="min-w-0 flex-1 basis-40">
          <Input type="search" aria-label="이메일, 아이디, 이름 또는 회사명" placeholder="이메일, 아이디, 이름 또는 회사명"
            maxLength={120} value={term} onChange={(event) => setTerm(event.target.value)} />
        </div>
        <Button type="submit" variant="secondary"><Search size={16} aria-hidden="true" />검색</Button>
        {keyword && <Button type="button" variant="ghost" onClick={() => { setTerm(''); load(''); }}>초기화</Button>}
      </form>

      <SignupSources />

      {notice && <p role="status" className="mt-3 rounded-lg bg-white px-3 py-2 text-sm font-medium text-[#14655f] ring-1 ring-[#14655f]/20">{notice}</p>}
      {!list && <p role="status" className="py-6 text-sm text-slate-600">회원 목록을 불러오는 중입니다.</p>}
      {list === 'forbidden' && <p role="alert" className="py-6 text-sm text-slate-700">운영 관리자 권한이 필요합니다.</p>}
      {list === 'error' && <div className="space-y-3 py-6">
        <p role="alert" className="text-sm text-slate-700">회원 목록을 불러오지 못했습니다.</p>
        <Button variant="secondary" onClick={() => load(keyword, page)}>다시 시도</Button>
      </div>}
      {list && typeof list !== 'string' && <>
        {list.rows.length > 0 ? (
          <table aria-label="등록 회원" className="mt-4 w-full table-fixed text-left text-sm">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th scope="col" className="w-5/12 rounded-tl-lg px-3 py-3">회원 정보</th>
                <th scope="col" className="px-3 py-3">회원 유형</th>
                <th scope="col" className="w-1/4 px-3 py-3">요금제·사용량</th>
                <th scope="col" className="hidden w-1/5 rounded-tr-lg px-3 py-3 sm:table-cell">가입일</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 border-b border-slate-100">
              {list.rows.map((member) => {
                const joined = member.created_at ? joinDateFormat.format(new Date(member.created_at)) : '—';
                return [
                  <tr key={member.id}>
                    <td className="px-3 py-3 [overflow-wrap:anywhere]">
                      <p className="font-semibold">{member.display_name ?? member.login ?? '미등록'}</p>
                      {member.display_name && member.login && <p className="mt-0.5 text-slate-600">{member.login}</p>}
                      {!member.is_site_admin && (
                        <button type="button" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-red-700 underline"
                          onClick={() => { setEditing(null); setDeleting(deleting === member.id ? null : member.id); }}>
                          <Trash2 size={12} aria-hidden="true" />회원 삭제
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <p className="break-keep font-medium">{memberTypes[member.member_type]}</p>
                      {member.is_site_admin && <p className="mt-0.5 text-xs font-semibold text-[#14655f]">운영 관리자</p>}
                      <time dateTime={member.created_at ?? undefined} className="mt-1 block text-xs text-slate-600 sm:hidden"><span className="sr-only">가입일 </span>{joined}</time>
                      {member.signup_source && <span className="sm:hidden"><SourceTag member={member} /></span>}
                    </td>
                    <td className="px-3 py-3 align-top">
                      {member.member_type === 'tenant' || member.member_type === 'staff' ? <span className="text-xs text-slate-500">{member.member_type === 'staff' ? '소속 회사 요금제' : '해당 없음'}</span> : <>
                        <p className="font-semibold">{member.plan.operator ? '운영자 (제한 없음)' : PLAN_LABELS[member.plan.plan]}{!member.plan.operator && member.plan.trial && <span className="ml-1 text-xs text-blue-700">(무료 체험)</span>}{member.plan.expired && <span className="ml-1 text-xs text-red-700">(기간 종료)</span>}</p>
                        <p className="text-xs text-slate-600">건물 {usageText(member.usage.buildings, member.plan.limits.buildings, '동')}</p>
                        <p className="text-xs text-slate-600">호실 {usageText(member.usage.units, member.plan.limits.units, '개')}</p>
                        {member.plan.ends_at && <p className="text-xs text-slate-600">{formatDate(member.plan.ends_at)}까지</p>}
                        <button type="button" className="mt-1 text-xs font-semibold text-blue-700 underline" onClick={() => { setDeleting(null); setEditing(editing === member.id ? null : member.id); }}>
                          요금제 변경
                        </button>
                      </>}
                    </td>
                    <td className="hidden px-3 py-3 text-slate-600 sm:table-cell"><time dateTime={member.created_at ?? undefined}>{joined}</time>
                      {member.signup_source && <SourceTag member={member} />}</td>
                  </tr>,
                  deleting === member.id && (
                    <tr key={`${member.id}-delete`}>
                      <td colSpan={4} className="bg-red-50 px-3 py-3">
                        <DeleteMember member={member} onCancel={() => setDeleting(null)} onDeleted={(message) => {
                          setDeleting(null);
                          setNotice(message);
                          load(keyword, page);
                        }} />
                      </td>
                    </tr>
                  ),
                  editing === member.id && (
                    <tr key={`${member.id}-plan`}>
                      <td colSpan={4} className="bg-slate-50 px-3 py-3">
                        <PlanEditor member={member} onCancel={() => setEditing(null)} onSaved={() => {
                          setEditing(null);
                          load(keyword, page);
                        }} />
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        ) : <p className="py-6 text-sm text-slate-600">{keyword ? '검색 조건에 맞는 회원이 없습니다.' : '표시할 회원이 없습니다.'}</p>}
        {(page > 0 || list.total > pageSize) && (
          <nav aria-label="회원 목록 페이지" className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button variant="ghost" disabled={page === 0} onClick={() => load(keyword, page - 1)}>이전</Button>
            <span className="px-2 text-sm text-slate-600">{page + 1} / {Math.ceil(list.total / pageSize)}쪽</span>
            <Button variant="ghost" disabled={(page + 1) * pageSize >= list.total} onClick={() => load(keyword, page + 1)}>다음</Button>
          </nav>
        )}
      </>}
    </section>
  );
}

function PlanEditor({ member, onCancel, onSaved }: { member: Member; onCancel: () => void; onSaved: (plan: AccountPlan) => void }) {
  const [plan, setPlan] = useState<PlanId>(member.plan.saved_plan);
  const [endsAt, setEndsAt] = useState(member.plan.ends_at ?? '');
  const [maxBuildings, setMaxBuildings] = useState(member.subscription?.max_buildings?.toString() ?? '');
  const [maxUnits, setMaxUnits] = useState(member.subscription?.max_units?.toString() ?? '');
  const [maxMembers, setMaxMembers] = useState(member.subscription?.max_members?.toString() ?? '');
  const [maxStorageGb, setMaxStorageGb] = useState(member.subscription?.max_storage_gb?.toString() ?? '');
  const [note, setNote] = useState(member.subscription?.note ?? '');
  const [trial, setTrial] = useState(member.plan.trial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      onSaved(await saveAccountPlan({ ownerId: member.id, plan, endsAt, maxBuildings, maxUnits, maxMembers, maxStorageGb, note, trial }));
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '저장하지 못했습니다.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-3 sm:grid-cols-3" aria-label={`${member.display_name ?? member.login ?? '회원'} 요금제 변경`}>
      <Field label="요금제">
        <Select value={plan} disabled={busy} onChange={(event) => setPlan(event.target.value as PlanId)}
          hint="스타터 10동·100실·팀원 5명·1GB / 프로 20동·400실·팀원 10명·10GB / 엔터프라이즈는 아래에서 한도를 정합니다">
          {Object.entries(PLAN_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </Field>
      <Field label="이용 종료일 (선택)">
        <Input type="date" value={endsAt} disabled={busy} onChange={(event) => setEndsAt(event.target.value)}
          hint="이 날까지 이용할 수 있습니다. 지나면 새 건물·호실·팀원 추가가 막힙니다. 비우면 기간 제한이 없습니다" />
      </Field>
      <Field label="메모">
        <Input value={note} maxLength={200} disabled={busy} onChange={(event) => setNote(event.target.value)} placeholder="예: 연간 계약, 12월 입금 확인"
          hint="운영자만 보는 메모입니다 (계약 조건, 입금 확인 등)" />
      </Field>
      {plan === 'enterprise' && <>
        <Field label="건물 한도">
          <Input inputMode="numeric" suffix="동" value={maxBuildings} disabled={busy} onChange={(event) => setMaxBuildings(event.target.value)} placeholder="제한 없음"
            hint="협의한 건물 수를 입력하세요. 비우면 제한이 없습니다" />
        </Field>
        <Field label="호실 한도">
          <Input inputMode="numeric" suffix="개" value={maxUnits} disabled={busy} onChange={(event) => setMaxUnits(event.target.value)} placeholder="제한 없음"
            hint="협의한 호실 수를 입력하세요. 비우면 제한이 없습니다" />
        </Field>
        <Field label="팀원 한도">
          <Input inputMode="numeric" suffix="명" value={maxMembers} disabled={busy} onChange={(event) => setMaxMembers(event.target.value)} placeholder="제한 없음"
            hint="협의한 팀원(부계정) 수를 입력하세요. 비우면 제한이 없습니다" />
        </Field>
        <Field label="저장 공간 한도">
          <Input inputMode="numeric" suffix="GB" value={maxStorageGb} disabled={busy} onChange={(event) => setMaxStorageGb(event.target.value)} placeholder="제한 없음"
            hint="계약서·사진·증빙 파일 공간입니다. 비우면 제한이 없습니다" />
        </Field>
      </>}
      {plan === 'starter' && (
        <label className="flex items-center gap-2 text-sm font-medium sm:col-span-3">
          <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={trial} disabled={busy} onChange={(event) => setTrial(event.target.checked)} />
          무료 체험으로 표시 (체험 연장 시 종료일과 함께 체크, 결제 확인 후에는 해제)
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
        <Button type="submit" disabled={busy}>{busy ? '저장 중…' : '요금제 저장'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>취소</Button>
        <span className="text-xs text-slate-600">이미 등록된 건물·호실은 한도를 넘어도 그대로 유지되고, 새로 등록할 때만 한도가 적용됩니다.</span>
        {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
      </div>
    </form>
  );
}

function DeleteMember({ member, onCancel, onDeleted }: { member: Member; onCancel: () => void; onDeleted: (message: string) => void }) {
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const login = member.login ?? '';
  const name = member.display_name ?? login;
  const owner = member.member_type === 'personal' || member.member_type === 'business';
  const matches = login !== '' && confirm.trim().toLowerCase() === login.toLowerCase();

  async function remove(event: FormEvent) {
    event.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setError('');
    const { data, error: rpcError } = await supabase.rpc('site_admin_delete_member', { p_user_id: member.id, p_confirm: confirm.trim() });
    if (rpcError) {
      setError(/[가-힣]/.test(rpcError.message) ? rpcError.message : '삭제하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
      setBusy(false);
      return;
    }
    const result = data as { buildings: number; units: number; contracts: number; tenant_accounts: number };
    const parts = [result.buildings && `건물 ${result.buildings}동`, result.units && `호실 ${result.units}개`, result.contracts && `계약 ${result.contracts}건`, result.tenant_accounts && `세입자 계정 ${result.tenant_accounts}개`].filter(Boolean);
    onDeleted(`${name} 회원을 삭제했습니다.${parts.length ? ` (함께 삭제: ${parts.join(', ')})` : ''}`);
  }

  return (
    <form onSubmit={remove} className="space-y-3" aria-label={`${name} 회원 삭제`}>
      <p className="font-bold text-red-800">{name} 회원을 삭제할까요? 되돌릴 수 없습니다.</p>
      <ul className="list-disc space-y-0.5 pl-5 text-sm text-red-900">
        <li>로그인 계정이 바로 삭제되어 다시 로그인할 수 없습니다.</li>
        {owner && <li>이 회원이 등록한 건물 {member.usage.buildings}동·호실 {member.usage.units}개와 계약, 입금, 고지서, 지출, 수리, 첨부 파일, 팀원 연결, 세입자 계정까지 모두 삭제됩니다.</li>}
        {member.member_type === 'staff' && <li>소속 회사의 자료는 그대로 남고, 이 팀원의 연결만 끊어집니다.</li>}
        {member.member_type === 'tenant' && <li>임대인의 계약 자료는 그대로 남고, 이 세입자의 포털 접속만 끊어집니다.</li>}
        <li>게시판에 쓴 글은 남되 글쓴이 연결만 끊어집니다. 필요하면 게시판에서 따로 지워 주세요.</li>
        {owner && <li>삭제 전에 필요하면 회원에게 백업 파일을 내려받도록 안내해 주세요.</li>}
      </ul>
      <div className="max-w-lg">
        <Field label={`확인을 위해 ${login} 을(를) 그대로 입력하세요`}>
          <Input value={confirm} autoComplete="off" spellCheck={false} disabled={busy} onChange={(event) => setConfirm(event.target.value)} placeholder={login} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!matches || busy}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-red-600 px-4 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50">
          <Trash2 size={15} aria-hidden="true" />{busy ? '삭제 중…' : '회원 영구 삭제'}
        </button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>취소</Button>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </form>
  );
}

function SourceTag({ member }: { member: Member }) {
  return (
    <span className="mt-1 inline-block rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700" title="가입 유입 경로">
      {signupSourceLabel(member.signup_source)}{member.signup_campaign ? ` · ${member.signup_campaign}` : ''}
    </span>
  );
}

const sourcePeriods = [[7, '7일'], [30, '30일'], [90, '90일'], [0, '전체']] as const;

/** 가입 유입 경로 집계: 어느 광고·매체를 보고 가입했는지 */
function SignupSources() {
  const [days, setDays] = useState<number>(30);
  const [rows, setRows] = useState<{ source: string; count: number }[] | 'error' | null>(null);
  useEffect(() => {
    let alive = true;
    setRows(null);
    void supabase.rpc('site_admin_signup_sources', { p_days: days }).then(({ data, error }) => {
      if (alive) setRows(error ? 'error' : (data as { source: string; count: number }[]));
    });
    return () => { alive = false; };
  }, [days]);
  const total = Array.isArray(rows) ? rows.reduce((sum, row) => sum + row.count, 0) : 0;
  return (
    <section aria-labelledby="signup-sources-title" className="mt-4 rounded-xl bg-white p-4 ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="signup-sources-title" className="font-bold">가입 유입 경로 <span className="text-xs font-normal text-slate-500">(대표 회원 기준)</span></h3>
        <div role="group" aria-label="기간" className="flex gap-1">
          {sourcePeriods.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={days === value} onClick={() => setDays(value)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${days === value ? 'bg-[#14655f] text-white' : 'bg-slate-100 text-slate-700'}`}>{label}</button>
          ))}
        </div>
      </div>
      {rows === null && <p role="status" className="mt-3 text-sm text-slate-600">불러오는 중입니다.</p>}
      {rows === 'error' && <p role="alert" className="mt-3 text-sm text-slate-700">유입 경로를 불러오지 못했습니다.</p>}
      {Array.isArray(rows) && (rows.length === 0 ? <p className="mt-3 text-sm text-slate-600">이 기간에 가입한 회원이 없습니다.</p> : (
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row.source} className="grid grid-cols-[7.5rem_1fr_4.5rem] items-center gap-2 text-sm">
              <span className="truncate font-medium">{row.source === 'unknown' ? '기록 없음(이전 가입)' : signupSourceLabel(row.source)}</span>
              <span className="h-2.5 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-[#14655f]" style={{ width: `${(row.count / total) * 100}%` }} /></span>
              <span className="text-right tabular-nums text-slate-700">{row.count}명 <span className="text-xs text-slate-500">{Math.round((row.count / total) * 100)}%</span></span>
            </li>
          ))}
        </ul>
      ))}
      <p className="mt-3 break-keep text-xs text-slate-500">광고 링크에 꼬리표를 붙이면 매체별로 집계됩니다. 예: houserent365.com/?from=youtube · ?from=naver · ?from=tiktok · ?from=instagram (캠페인 구분은 &amp;c=winter)</p>
    </section>
  );
}
