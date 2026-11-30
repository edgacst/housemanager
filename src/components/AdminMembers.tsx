import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { Button, Input } from '@/components/forms';
import { supabase } from '@/lib/supabase';

const pageSize = 20;
const memberTypes = { personal: '개인회원', business: '사업자 회원', tenant: '세입자', staff: '직원' } as const;
const joinDateFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeZone: 'Asia/Seoul' });

interface Member {
  id: string;
  login: string | null;
  display_name: string | null;
  member_type: keyof typeof memberTypes;
  is_site_admin: boolean;
  created_at: string | null;
}

interface MemberList {
  rows: Member[];
  total: number;
}

export function AdminMembers() {
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState({ keyword: '', page: 0 });
  const [list, setList] = useState<MemberList | 'forbidden' | 'error' | null>(null);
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
                <th scope="col" className="w-7/12 rounded-tl-lg px-3 py-3">회원 정보</th>
                <th scope="col" className="rounded-tr-lg px-3 py-3 sm:rounded-none">회원 유형</th>
                <th scope="col" className="hidden w-1/5 rounded-tr-lg px-3 py-3 sm:table-cell">가입일</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 border-b border-slate-100">
              {list.rows.map((member) => {
                const joined = member.created_at ? joinDateFormat.format(new Date(member.created_at)) : '—';
                return (
                  <tr key={member.id}>
                    <td className="px-3 py-3 [overflow-wrap:anywhere]">
                      <p className="font-semibold">{member.display_name ?? member.login ?? '미등록'}</p>
                      {member.display_name && member.login && <p className="mt-0.5 text-slate-600">{member.login}</p>}
                    </td>
                    <td className="px-3 py-3">
                      <p className="break-keep font-medium">{memberTypes[member.member_type]}</p>
                      {member.is_site_admin && <p className="mt-0.5 text-xs font-semibold text-[#14655f]">운영 관리자</p>}
                      <time dateTime={member.created_at ?? undefined} className="mt-1 block text-xs text-slate-600 sm:hidden"><span className="sr-only">가입일 </span>{joined}</time>
                    </td>
                    <td className="hidden px-3 py-3 text-slate-600 sm:table-cell"><time dateTime={member.created_at ?? undefined}>{joined}</time></td>
                  </tr>
                );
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
