import { useEffect, useState } from 'react';
import { Button, Field, Input } from '@/components/forms';
import { PrintReportButton } from '@/components/PrintReport';
import { formatBuildingRoom, formatDate, formatKRW } from '@/lib/format';
import { fetchReportDay } from '@/lib/renterQueries';
import { dailyCashReport } from '@/lib/reporting';
import type { RenterData } from '@/lib/useRenterData';

interface DailyReportProps extends Pick<RenterData, 'buildings' | 'units' | 'contracts'> {
  today: string;
  buildingId: string;
}

export function DailyCashReport({ buildings, units, contracts, today, buildingId }: DailyReportProps) {
  const [selectedDay, setSelectedDay] = useState('');
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ day: string; data: Awaited<ReturnType<typeof fetchReportDay>> | null }>();
  const day = selectedDay || today;
  const currentResult = result?.day === day ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    fetchReportDay(day, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setResult({ day, data }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ day, data: null }); });
    return () => controller.abort();
  }, [day, retry]);

  const report = currentResult?.data ? dailyCashReport(buildings, units, contracts, ...currentResult.data, day, buildingId) : null;
  const building = buildingId ? buildings.find((item) => item.id === buildingId)?.name ?? '선택한 건물' : '전체 건물';
  const note = '납부 기록에 저장된 실제 납부일과 실제 지출일을 기준으로 집계합니다.';
  const summary = report ? [
    { label: '실제 수납액', amount: formatKRW(report.income), tone: 'mint' },
    { label: '지출 합계', amount: formatKRW(report.expense), tone: 'pink' },
    { label: '순수익', amount: formatKRW(report.net), tone: 'teal' },
  ] : [];
  const printable = report && {
    title: '일자별 임대 운영 보고서', period: formatDate(day), building, date: formatDate(today), summary, note,
    tables: [{
      title: '수납·지출 내역', columns: ['구분', '건물·호실', '항목', '납부 대상 월', '메모', '금액'], amounts: [5],
      rows: report.rows.map((row) => [
        row.kind, formatBuildingRoom(row.building, row.room), row.category,
        row.period || '—', row.memo || '—', formatKRW(row.amount),
      ]),
    }],
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900">일자별 정산</h2>
          <p className="mt-1 text-sm text-gray-600">{note}</p>
        </div>
        <PrintReportButton report={printable} />
      </div>
      <div data-tone="blue" className="tinted-card rounded-2xl p-4 shadow-sm">
        <div className="max-w-xs">
          <Field label="조회 일자"><Input type="date" value={day} max={today} onChange={(event) => {
            const value = event.target.value;
            if (!value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && value <= today)) setSelectedDay(value);
          }} /></Field>
        </div>
      </div>
      {!currentResult && <p role="status" className="rounded-2xl bg-white p-6 text-center text-sm text-gray-600 shadow-sm">일자별 수납과 지출을 불러오는 중입니다.</p>}
      {currentResult?.data === null && <div className="space-y-3 rounded-2xl bg-white p-6 text-center shadow-sm">
        <p role="alert" className="text-sm text-gray-700">일자별 자료를 불러오지 못했습니다.</p>
        <Button variant="secondary" onClick={() => { setResult(undefined); setRetry((value) => value + 1); }}>다시 시도</Button>
      </div>}
      {report && <>
        <dl aria-label="일자별 수납·지출 합계" className="grid gap-3 sm:grid-cols-3">
          {summary.map(({ label, amount, tone }) => <div key={label} data-tone={tone} className="tinted-card rounded-2xl p-4 shadow-sm">
            <dt className="text-sm text-gray-600">{label}</dt><dd className="mt-1 break-all text-xl font-bold text-gray-900">{amount}</dd>
          </div>)}
        </dl>
        <section aria-labelledby="daily-ledger-title" data-tone="sky" className="tinted-card rounded-2xl shadow-sm">
          <div className="tint-divider flex items-center justify-between border-b px-4 py-3">
            <h3 id="daily-ledger-title" className="font-bold text-gray-900">수납·지출 내역</h3>
            <span className="text-sm text-gray-600">{report.rows.length}건</span>
          </div>
          {report.rows.length ? (
            <ul className="divide-y divide-gray-100">
              {report.rows.map((row, index) => <li key={index} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold text-gray-900">{row.kind} · {row.category}</p>
                  <p className="mt-1 break-words text-xs text-gray-600">
                    {formatBuildingRoom(row.building, row.room)}{row.period && ` · 납부 대상 ${row.period}`}
                  </p>
                  {row.memo && <p className="mt-1 break-words text-sm text-gray-700">{row.memo}</p>}
                </div>
                <strong className="shrink-0 text-sm tabular-nums">{formatKRW(row.amount)}</strong>
              </li>)}
            </ul>
          ) : <p className="p-6 text-center text-sm text-gray-600">선택한 일자와 건물에 수납·지출 내역이 없습니다.</p>}
        </section>
      </>}
    </div>
  );
}
