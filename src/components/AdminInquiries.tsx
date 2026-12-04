import { useEffect, useState } from 'react';
import { Inbox, RefreshCw } from 'lucide-react';
import { Button } from '@/components/forms';
import { normalizeInquiryPhone, type SitePlanInquiry } from '@/lib/siteInquiries';
import { subscriptionPlans } from '@/lib/subscriptionPlans';
import { supabase } from '@/lib/supabase';

const pageSize = 15;
const inquiryDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' });

interface InquiryList {
  rows: SitePlanInquiry[];
  total: number;
}

export function AdminInquiries() {
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<InquiryList | 'error' | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void supabase.from('site_plan_inquiries')
      .select('id,plan,contact_name,phone,message,handled,created_at', { count: 'exact' })
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(page * pageSize, (page + 1) * pageSize - 1).abortSignal(controller.signal)
      .then(({ data, count, error }) => {
        if (controller.signal.aborted) return;
        setList(error || !data ? 'error' : { rows: data as SitePlanInquiry[], total: count ?? 0 });
      });
    return () => controller.abort();
  }, [page, refresh]);

  function load(nextPage: number) {
    setList(null);
    setError('');
    setPage(nextPage);
    setRefresh((value) => value + 1);
  }

  async function markHandled(inquiry: SitePlanInquiry) {
    if (updating) return;
    setUpdating(inquiry.id);
    setError('');
    try {
      const { data, error } = await supabase.from('site_plan_inquiries').update({ handled: true })
        .eq('id', inquiry.id).select('id').maybeSingle();
      if (error || !data) throw error ?? new Error('Missing inquiry');
      setList((current) => current && typeof current !== 'string'
        ? { ...current, rows: current.rows.map((item) => item.id === inquiry.id ? { ...item, handled: true } : item) }
        : current);
    } catch {
      setError('처리 상태를 저장하지 못했습니다. 목록을 새로고침해 주세요.');
    } finally {
      setUpdating(null);
    }
  }

  return (
    <section id="admin-inquiries" aria-labelledby="admin-inquiries-title" data-tone="sky" className="tinted-card scroll-mt-4 rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id="admin-inquiries-title" className="flex items-center gap-2 text-xl font-bold">
            <Inbox size={20} aria-hidden="true" className="tint-accent" /> 요금제 문의 접수
          </h2>
          {list && typeof list !== 'string' && <span className="text-sm text-slate-600">전체 {list.total.toLocaleString('ko-KR')}건</span>}
        </div>
        <Button type="button" variant="secondary" disabled={list === null || Boolean(updating)} onClick={() => load(0)}>
          <RefreshCw size={15} aria-hidden="true" /> 새로고침
        </Button>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {list === null && <p role="status" className="mt-4 text-sm text-slate-600">문의 목록을 불러오는 중입니다.</p>}
      {list === 'error' && <p role="alert" className="mt-4 text-sm text-red-700">문의 목록을 불러오지 못했습니다. 새로고침을 눌러 주세요.</p>}
      {list && typeof list !== 'string' && (
        <>
          {!list.rows.length && <p className="mt-4 text-sm text-slate-600">접수된 문의가 없습니다.</p>}
          <ul className="mt-4 space-y-2 empty:hidden">
            {list.rows.map((inquiry) => (
              <li key={inquiry.id}>
                <details className="rounded-xl border border-slate-200 bg-white">
                  <summary className="cursor-pointer rounded-xl px-4 py-3 text-sm marker:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
                    <span className="ml-1 break-words font-bold">{inquiry.contact_name}</span>
                    <span className="ml-2 text-slate-600">{subscriptionPlans.find((plan) => plan.id === inquiry.plan)?.name ?? inquiry.plan}</span>
                    <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${inquiry.handled ? 'bg-slate-100 text-slate-600' : 'bg-blue-50 text-blue-800'}`}>
                      {inquiry.handled ? '처리 완료' : '신규'}
                    </span>
                    <time dateTime={inquiry.created_at} className="ml-3 mt-1 block text-xs text-slate-600 sm:ml-2 sm:mt-0 sm:inline">
                      {inquiryDate.format(new Date(inquiry.created_at))}
                    </time>
                  </summary>
                  <div className="space-y-3 border-t border-slate-100 px-4 py-3">
                    <dl className="text-sm">
                      <div className="flex flex-wrap gap-x-2 gap-y-1">
                        <dt className="font-semibold">전화번호</dt>
                        <dd><a href={`tel:${normalizeInquiryPhone(inquiry.phone)}`} className="font-medium text-blue-700 underline">{inquiry.phone}</a></dd>
                      </div>
                      <div className="mt-3">
                        <dt className="font-semibold">문의 내용</dt>
                        <dd className="mt-1 whitespace-pre-wrap break-words text-slate-700">{inquiry.message}</dd>
                      </div>
                    </dl>
                    {!inquiry.handled && <Button type="button" variant="secondary" disabled={Boolean(updating)} onClick={() => void markHandled(inquiry)}>
                      {updating === inquiry.id ? '저장 중…' : '처리 완료로 표시'}
                    </Button>}
                  </div>
                </details>
              </li>
            ))}
          </ul>
          {(page > 0 || list.total > pageSize) && (
            <nav aria-label="접수 문의 페이지" className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <Button type="button" variant="ghost" disabled={page === 0 || Boolean(updating)} onClick={() => load(page - 1)}>이전</Button>
              <span className="px-2 text-sm text-slate-600">{page + 1} / {Math.max(1, Math.ceil(list.total / pageSize))}쪽</span>
              <Button type="button" variant="ghost" disabled={(page + 1) * pageSize >= list.total || Boolean(updating)} onClick={() => load(page + 1)}>다음</Button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
