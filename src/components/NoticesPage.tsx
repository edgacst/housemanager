import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronDown, Pin } from 'lucide-react';
import { Button } from '@/components/forms';
import { noticeDateFormat, noticeListNumber, noticePageSize, type SiteNotice } from '@/lib/siteNotices';
import { supabase } from '@/lib/supabase';

type Announcement = Pick<SiteNotice, 'id' | 'title' | 'pinned' | 'published_at'>;
type BoardResult = { kind: 'list'; notices: (Announcement & { body: string })[]; total: number }
  | { kind: 'detail'; notice: (Announcement & { body: string }) | null };

async function readBoard(id: string | null, page: number, signal: AbortSignal): Promise<BoardResult> {
  if (id !== null) {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return { kind: 'detail', notice: null };
    const { data, error } = await supabase.from('site_notices').select('id,title,body,pinned,published_at')
      .eq('status', 'published').eq('id', id).abortSignal(signal).maybeSingle();
    if (error) throw error;
    return { kind: 'detail', notice: data };
  }
  const offset = (page - 1) * noticePageSize;
  const { data, count, error } = await supabase.from('site_notices').select('id,title,body,pinned,published_at', { count: 'exact' })
    .eq('status', 'published').order('pinned', { ascending: false }).order('published_at', { ascending: false })
    .order('id', { ascending: false }).range(offset, offset + noticePageSize - 1).abortSignal(signal);
  if (error?.code === 'PGRST103' && page > 1) return { kind: 'list', notices: [], total: count ?? 0 };
  if (error) throw error;
  return { kind: 'list', notices: data, total: count ?? 0 };
}

const navigationLink = 'inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-[#174d64] hover:bg-slate-50';

function NoticeDate({ value }: { value: string | null }) {
  return value && <time dateTime={value} className="text-sm text-slate-600">{noticeDateFormat.format(new Date(value))}</time>;
}

export function NoticesPage() {
  const params = new URLSearchParams(window.location.search);
  const id = params.get('id');
  const requestedPage = params.get('page') ?? '';
  const page = /^[1-9][0-9]{0,5}$/.test(requestedPage) ? Number(requestedPage) : 1;
  const [result, setResult] = useState<BoardResult | 'error' | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void readBoard(id, page, controller.signal).then((next) => {
      if (!controller.signal.aborted) setResult(next);
    }, () => {
      if (!controller.signal.aborted) setResult('error');
    });
    return () => controller.abort();
  }, [id, page, attempt]);

  const pageLink = (number: number) => number === 1 ? '/notices' : `/notices?page=${number}`;

  return (
    <main id="content" tabIndex={-1}>
      <div className="bg-gradient-to-br from-[#07182d] via-[#0e2b44] to-[#15546a] text-white">
        <div className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
          <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">공지사항</h1>
          <p className="mt-3 break-keep text-slate-100">하우스매니저 업데이트와 이용 안내를 확인하세요.</p>
        </div>
      </div>

      <div className="mx-auto min-h-[24rem] max-w-5xl px-5 py-8 sm:px-8 sm:py-12">
        {result === null && <p role="status" className="py-8 text-center text-sm text-slate-600">공지사항을 불러오는 중입니다.</p>}
        {result === 'error' && <div className="space-y-3 py-8 text-center">
          <p role="alert" className="text-sm text-slate-700">공지사항을 불러오지 못했습니다.</p>
          <Button variant="secondary" onClick={() => { setResult(null); setAttempt((value) => value + 1); }}>다시 시도</Button>
        </div>}
        {result && result !== 'error' && (result.kind === 'detail' ? (
          <>
            <a href={pageLink(page)} className={navigationLink}><ArrowLeft size={16} aria-hidden="true" /> 공지 목록</a>
            {result.notice ? (
              <article className="mt-5 border-y border-t-2 border-t-[#10233a] border-b-slate-300">
                <header className="border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
                  <h2 className="break-words text-lg font-bold text-[#10233a] sm:text-xl">{result.notice.title}</h2>
                  <p className="mt-1.5 text-sm text-slate-600">하우스매니저 운영자 <span aria-hidden="true" className="mx-1 text-slate-300">|</span><NoticeDate value={result.notice.published_at} /></p>
                </header>
                <p className="min-h-32 whitespace-pre-wrap break-words px-4 py-6 leading-7 text-slate-700 sm:px-5">{result.notice.body}</p>
              </article>
            ) : <p className="py-12 text-center text-sm text-slate-600">해당 공지사항을 찾을 수 없습니다.</p>}
          </>
        ) : (
          <>
            <table aria-label="공지 목록" className="w-full table-fixed border-t-2 border-[#10233a] text-left text-sm">
              <thead className="border-b border-slate-300 bg-slate-50 text-slate-700">
                <tr>
                  <th scope="col" className="w-14 py-2.5 text-center font-semibold sm:w-20">번호</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold sm:px-4">
                    <span className="flex justify-between gap-3"><span>제목</span><span className="pr-7">등록일</span></span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.notices.length ? result.notices.map((notice, index) => (
                  <tr key={notice.id} className={`border-b border-slate-200 align-top ${notice.pinned ? 'bg-[#f3fbf9]' : ''}`}>
                    <td className="py-3 text-center tabular-nums text-slate-500">
                      {notice.pinned
                        ? <span className="inline-flex items-center gap-0.5 rounded bg-[#14655f] px-1.5 py-0.5 text-xs font-bold text-white"><Pin size={11} aria-hidden="true" />공지</span>
                        : noticeListNumber(result.total, page - 1, index)}
                    </td>
                    <td>
                      {/* 제목을 누르면 목록 안에서 내용이 펼쳐지고, 다시 누르면 접힌다. */}
                      <details className="group">
                        <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-3 hover:bg-slate-50 focus-visible:!-outline-offset-2 sm:px-4 [&::-webkit-details-marker]:hidden">
                          <span className={`min-w-0 flex-1 truncate text-[#10233a] group-open:whitespace-normal ${notice.pinned ? 'font-bold' : 'font-medium'}`}>{notice.title}</span>
                          <span className="shrink-0 whitespace-nowrap tabular-nums"><NoticeDate value={notice.published_at} /></span>
                          <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-slate-400 transition-transform group-open:rotate-180" />
                        </summary>
                        <p className="mx-3 mb-3 whitespace-pre-wrap break-words border-l-2 border-slate-300 bg-slate-50 px-4 py-3 leading-7 text-slate-700 sm:mx-4">{notice.body}</p>
                      </details>
                    </td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan={2} className="px-3 py-12 text-center text-slate-600">
                      {page > 1 ? '이 페이지에 표시할 공지사항이 없습니다.' : '아직 게시된 공지사항이 없습니다.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {result.total > noticePageSize || page > 1 ? (
              <nav aria-label="공지 페이지" className="mt-5 flex flex-wrap items-center justify-center gap-3">
                {page > 1 && <a href={pageLink(result.notices.length ? page - 1 : 1)} className={navigationLink}>{result.notices.length ? '이전' : '첫 페이지'}</a>}
                <span className="text-sm text-slate-600">{page}쪽</span>
                {page * noticePageSize < result.total && <a href={pageLink(page + 1)} className={navigationLink}>다음</a>}
              </nav>
            ) : null}
          </>
        ))}
      </div>
    </main>
  );
}
