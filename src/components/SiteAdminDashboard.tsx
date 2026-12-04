import { useEffect, useState, type FormEvent } from 'react';
import { Building2, FileText, Megaphone, Plus, ShieldCheck, UsersRound } from 'lucide-react';
import { DonutChart, type DonutSegment } from '@/components/DonutChart';
import { AdminImportPresets } from '@/components/AdminImportPresets';
import { DONUT_COLORS } from '@/lib/chartColors';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { Modal } from '@/components/Modal';
import { AdminInquiries } from '@/components/AdminInquiries';
import { AdminAlertSettings } from '@/components/AdminAlertSettings';
import { AdminSubscriptionRequests } from '@/components/AdminSubscriptionRequests';
import { AdminMembers } from '@/components/AdminMembers';
import { LocalBackupPanel } from '@/components/LocalBackupPanel';
import { signOutWithDevicePush } from '@/lib/devicePush';
import { portalPaths } from '@/lib/portalEntry';
import { noticeDateFormat, noticeListNumber, noticePageSize, noticeStatuses, type NoticeStatus, type SiteAdminOverview, type SiteNotice } from '@/lib/siteNotices';
import { STATUS_HEX, type StatusKey } from '@/lib/statusTones';
import { supabase } from '@/lib/supabase';

const numberFormat = new Intl.NumberFormat('ko-KR');
const linkStyle = 'inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-[#174d64] hover:bg-slate-50';

export function SiteAdminDashboard() {
  const [overview, setOverview] = useState<SiteAdminOverview | 'forbidden' | 'error' | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void supabase.rpc('site_admin_overview').abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      setOverview(error ? (error.code === '42501' ? 'forbidden' : 'error') : data as SiteAdminOverview);
    });
    return () => controller.abort();
  }, [refresh]);

  async function signOut() {
    setSigningOut(true);
    setSignOutError(false);
    try {
      const { error } = await signOutWithDevicePush();
      if (error) throw error;
      window.location.replace('/');
    } catch {
      setSignOutError(true);
      setSigningOut(false);
    }
  }

  return (
    <div className="site-admin min-h-screen bg-slate-50 text-[#10233a]">
      <header className="bg-[#07182d] text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-5 sm:px-7">
          <a href="/admin" className="flex items-center gap-2 font-bold"><ShieldCheck size={21} aria-hidden="true" className="text-[#79ebde]" /> 하우스매니저 운영</a>
          <nav aria-label="운영 관리자 메뉴" className="flex flex-wrap items-center gap-4 text-sm font-medium text-slate-100">
            <a href="/" className="hover:underline">사이트 홈</a>
            <a href="/notices" className="hover:underline">공지사항</a>
            {overview && typeof overview !== 'string' && <>
              <a href={portalPaths.landlord} className="hover:underline">임대 관리</a>
              <a href="#admin-alerts" className="hover:underline">운영 알림</a>
              <a href="/qna" className="hover:underline">문의게시판</a>
              <a href="#admin-inquiries" className="hover:underline">요금제 문의</a>
              <a href="#admin-members" className="hover:underline">회원 목록</a>
              <a href="#admin-import-presets" className="hover:underline">가져오기 양식</a>
            </>}
            <button type="button" disabled={signingOut} onClick={() => void signOut()} className="rounded-md border border-white/25 px-3 py-1.5 hover:bg-white/10 disabled:opacity-60">로그아웃</button>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-5 py-7 sm:px-7 sm:py-10">
        <h1 className="break-keep text-3xl font-extrabold tracking-tight">사이트 운영 관리자 대시보드</h1>
        {signOutError && <p role="alert" className="text-sm text-red-700">로그아웃하지 못했습니다. 다시 시도해 주세요.</p>}
        {!overview && <p role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">운영 관리자 권한을 확인하는 중입니다.</p>}
        {overview === 'forbidden' && <p role="alert" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">운영 관리자 권한이 필요합니다.</p>}
        {overview === 'error' && <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          <p role="alert" className="text-sm text-slate-700">사이트 현황을 불러오지 못했습니다.</p>
          <Button variant="secondary" onClick={() => { setOverview(null); setRefresh((value) => value + 1); }}>다시 시도</Button>
        </div>}
        {overview && typeof overview !== 'string' && <>
          <OverviewCards overview={overview} />
          <AdminAlertSettings />
          <AdminSubscriptionRequests />
          <AdminInquiries />
          <AdminMembers />
          <AdminImportPresets />
          {import.meta.env.VITE_LOCAL_BACKUP_ENABLED === '1' && <LocalBackupPanel />}
          <AdminNotices onChanged={() => setRefresh((value) => value + 1)} />
        </>}
      </main>
    </div>
  );
}

/** 운영 현황 원형 그래프 색: 검증한 기본 순서 (파랑·주황·청록·노랑) */
const ADMIN_COLORS = [...DONUT_COLORS, '#f2a600'];

function OverviewCards({ overview }: { overview: SiteAdminOverview }) {
  const n = (value: number | undefined) => value ?? 0;
  const slices = (items: [string, number, string, StatusKey?][]): DonutSegment[] =>
    items.map(([label, value, unit, status], index) => ({ label, value, text: `${numberFormat.format(value)}${unit}`, color: status ? STATUS_HEX[status] : ADMIN_COLORS[index] }));
  const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '0%');
  const cards = [
    { title: '전체 계정', tone: 'mint', value: overview.accounts, unit: '개', icon: UsersRound,
      center: `${numberFormat.format(overview.accounts)}`, centerLabel: '계정',
      segments: slices([['사업자 회원', n(overview.business_members), '개'], ['개인 회원', n(overview.personal_members), '개'],
        ['팀원(직원)', n(overview.staff_accounts), '개'], ['세입자', n(overview.tenant_accounts), '개']]) },
    { title: '등록 건물', tone: 'blue', value: overview.buildings, unit: '동', icon: Building2,
      center: percent(n(overview.occupied_units), overview.units), centerLabel: '임대율',
      segments: slices([['임대 중 호실', n(overview.occupied_units), '실', 'active'], ['공실', Math.max(overview.units - n(overview.occupied_units), 0), '실', 'vacant']]) },
    { title: '등록 계약', tone: 'indigo', value: overview.contracts, unit: '건', icon: FileText,
      center: percent(n(overview.active_contracts), overview.contracts), centerLabel: '진행 중',
      segments: slices([['진행 중', n(overview.active_contracts), '건', 'active'], ['만료·종료', Math.max(overview.contracts - n(overview.active_contracts), 0), '건', 'ended']]) },
    { title: '게시 공지', tone: 'gold', value: overview.published_notices, unit: '건', icon: Megaphone,
      center: `${numberFormat.format(overview.published_notices + overview.draft_notices + overview.archived_notices)}`, centerLabel: '전체',
      segments: slices([['게시', overview.published_notices, '건'], ['임시저장', overview.draft_notices, '건'], ['보관', overview.archived_notices, '건']]) },
  ];

  return (
    <dl aria-label="사이트 운영 현황" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map(({ title, tone, value, unit, icon: Icon, center, centerLabel, segments }) => (
        <div key={title} data-tone={tone} className="tinted-card flex flex-col rounded-2xl p-4 sm:p-5">
          <div className="flex items-start justify-between gap-2">
            <span className="tint-icon grid size-9 shrink-0 place-items-center rounded-xl" aria-hidden="true"><Icon size={18} /></span>
            <dd>
              <DonutChart segments={segments} size={72} thickness={15}
                label={`${title} ${centerLabel} ${center}. ${segments.map((segment) => `${segment.label} ${segment.text}`).join(', ')}`}
                center={<><span className="text-xs font-bold tabular-nums text-slate-900">{center}</span><span className="text-[0.55rem] text-slate-500">{centerLabel}</span></>} />
            </dd>
          </div>
          <dt className="mt-1 whitespace-nowrap text-sm font-semibold text-slate-700">{title}</dt>
          <dd className="mt-0.5 text-2xl font-extrabold tabular-nums">{numberFormat.format(value)}<span className="ml-0.5 text-base font-bold text-slate-500">{unit}</span></dd>
          <dd className="tint-divider mt-3 flex-1 border-t pt-2.5">
            <ul className="space-y-1 text-xs">
              {segments.map((segment) => (
                <li key={segment.label} className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 text-slate-600">
                    <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: segment.color }} />
                    <span className="truncate">{segment.label}</span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums text-slate-900">{segment.text}</span>
                </li>
              ))}
            </ul>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function AdminNotices({ onChanged }: { onChanged: () => void }) {
  const [filter, setFilter] = useState<NoticeStatus | 'all'>('all');
  const [page, setPage] = useState(0);
  const [version, setVersion] = useState(0);
  const [list, setList] = useState<{ rows: SiteNotice[]; total: number } | 'error' | null>(null);
  const [editing, setEditing] = useState<SiteNotice | 'new' | null>(null);
  const [confirmation, setConfirmation] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let query = supabase.from('site_notices').select('id,title,body,status,pinned,updated_at,published_at', { count: 'exact' });
    if (filter !== 'all') query = query.eq('status', filter);
    const start = page * noticePageSize;
    void query.order('updated_at', { ascending: false }).order('id', { ascending: false })
      .range(start, start + noticePageSize - 1).abortSignal(controller.signal).then(({ data, count, error }) => {
        if (!controller.signal.aborted) setList(error ? 'error' : { rows: data as SiteNotice[], total: count ?? 0 });
      });
    return () => controller.abort();
  }, [filter, page, version]);

  function turnPage(next: number) {
    setList(null);
    setPage(next);
  }

  function refreshList() {
    setList(null);
    setVersion((value) => value + 1);
  }

  return (
    <section aria-labelledby="admin-notices" data-tone="gold" className="tinted-card rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="admin-notices" className="text-xl font-bold">공지 관리</h2>
        <Button type="button" onClick={() => { setConfirmation(''); setEditing('new'); }}><Plus size={17} aria-hidden="true" /> 공지 작성</Button>
      </div>
      <div className="mt-5 max-w-44">
        <Select aria-label="공지 상태 필터" value={filter} onChange={(event) => { setFilter(event.target.value as typeof filter); turnPage(0); }}>
          <option value="all">전체 상태</option>
          {Object.entries(noticeStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </div>
      {confirmation && <p role="status" className="mt-3 text-sm text-[#14655f]">{confirmation}</p>}
      {!list && <p role="status" className="py-6 text-sm text-slate-600">공지 목록을 불러오는 중입니다.</p>}
      {list === 'error' && <div className="space-y-3 py-6">
        <p role="alert" className="text-sm text-slate-700">공지 목록을 불러오지 못했습니다.</p>
        <Button variant="secondary" onClick={refreshList}>다시 시도</Button>
      </div>}
      {list && list !== 'error' && <>
        <table aria-label="관리자 공지 목록" className="mt-4 w-full table-fixed text-left">
          <thead className="bg-slate-50 text-sm text-slate-700">
            <tr>
              <th scope="col" className="w-14 rounded-tl-lg py-3 text-center sm:w-20">순번</th>
              <th scope="col" className="rounded-tr-lg py-3 pl-3">제목</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 border-y border-slate-100">
            {list.rows.length ? list.rows.map((notice, index) => (
              <tr key={notice.id}>
                <td className="text-center text-sm font-medium tabular-nums text-slate-600">{noticeListNumber(list.total, page, index)}</td>
                <td className="py-4 pl-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="break-words font-semibold">{notice.title}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        <span className={`rounded-md px-1.5 py-0.5 font-semibold ${notice.status === 'published' ? 'bg-[#e0f5f2] text-[#14655f]' : 'bg-slate-100 text-slate-700'}`}>{noticeStatuses[notice.status]}</span>
                        {notice.pinned && <span>상단 고정</span>}
                        <time dateTime={notice.updated_at}>수정 {noticeDateFormat.format(new Date(notice.updated_at))}</time>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {notice.status === 'published' && <a href={`/notices?id=${notice.id}`} className={linkStyle} aria-label={`${notice.title} 공개 공지 보기`}>보기</a>}
                      <Button type="button" variant="ghost" aria-label={`${notice.title} 수정`} onClick={() => { setConfirmation(''); setEditing(notice); }}>수정</Button>
                    </div>
                  </div>
                </td>
              </tr>
            )) : <tr><td colSpan={2} className="px-3 py-8 text-center text-sm text-slate-600">표시할 공지사항이 없습니다.</td></tr>}
          </tbody>
        </table>
        {(page > 0 || list.total > noticePageSize) && <nav aria-label="공지 관리 페이지" className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {page > 0 && <Button variant="ghost" onClick={() => turnPage(list.rows.length ? page - 1 : 0)}>{list.rows.length ? '이전' : '첫 페이지'}</Button>}
          <span className="text-sm text-slate-600">{page + 1}쪽</span>
          {(page + 1) * noticePageSize < list.total && <Button variant="ghost" onClick={() => turnPage(page + 1)}>다음</Button>}
        </nav>}
      </>}
      {editing && <NoticeEditor notice={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(status) => {
        setEditing(null);
        setFilter('all');
        setPage(0);
        setConfirmation(`공지를 ${noticeStatuses[status]} 상태로 저장했습니다.`);
        refreshList();
        onChanged();
      }} />}
    </section>
  );
}

function NoticeEditor({ notice, onClose, onSaved }: { notice: SiteNotice | null; onClose: () => void; onSaved: (status: NoticeStatus) => void }) {
  const [title, setTitle] = useState(notice?.title ?? '');
  const [body, setBody] = useState(notice?.body ?? '');
  const [status, setStatus] = useState<NoticeStatus>(notice?.status ?? 'draft');
  const [pinned, setPinned] = useState(notice?.pinned ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const values = { title: title.trim(), body: body.trim(), status, pinned };
    if (!values.title || !values.body) {
      setError('공지 제목과 내용을 입력해 주세요.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const query = notice
        ? supabase.from('site_notices').update(values).eq('id', notice.id).eq('updated_at', notice.updated_at)
        : supabase.from('site_notices').insert(values);
      const { data, error } = await query.select('id').maybeSingle();
      if (error) throw error;
      if (!data) {
        setError('공지를 저장할 수 없습니다. 목록을 다시 열어 변경 사항이나 권한을 확인해 주세요.');
        return;
      }
      onSaved(status);
    } catch {
      setError('공지사항을 저장하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title={notice ? '공지 수정' : '공지 작성'} onClose={() => { if (!busy) onClose(); }}>
      <form onSubmit={save} className="space-y-4">
        <Field label="제목" required><Input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
        <Field label="내용" required><Textarea required rows={8} maxLength={10000} value={body} onChange={(event) => setBody(event.target.value)} /></Field>
        <Field label="상태">
          <Select value={status} onChange={(event) => setStatus(event.target.value as NoticeStatus)}>
            {Object.entries(noticeStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
        <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
          <input type="checkbox" checked={pinned} onChange={(event) => setPinned(event.target.checked)} className="size-4 accent-blue-600" /> 상단 고정
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>취소</Button>
          <Button type="submit" disabled={busy}>{busy ? '저장 중…' : '저장'}</Button>
        </div>
      </form>
    </Modal>
  );
}
