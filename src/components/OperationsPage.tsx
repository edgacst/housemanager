import { useEffect, useState, type FormEvent } from 'react';
import { Download, ReceiptText } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/forms';
import { monthlyDueInfo } from '@/lib/billing';
import { summarizePortfolio } from '@/lib/dashboard';
import { formatKRW } from '@/lib/format';
import { fetchReportYear } from '@/lib/renterQueries';
import { operatingReport, taxLedgerCsv } from '@/lib/reporting';
import { supabase } from '@/lib/supabase';
import type { Building } from '@/lib/types';
import type { RenterData } from '@/lib/useRenterData';

interface OperationsProps extends RenterData {
  today: string;
  reload: () => Promise<void>;
}

export function OperationsPage({ buildings, units, contracts, payments, today, reload }: OperationsProps) {
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-gray-900">운영 도구</h1>
      <InvoiceControls buildings={buildings} count={payments.filter((item) => item.invoice_issued_at).length} reload={reload} />
      <OperatingStats buildings={buildings} units={units} contracts={contracts} payments={payments} today={today} />
    </div>
  );
}

function InvoiceControls({ buildings, count, reload }: { buildings: Building[]; count: number; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function update(building: Building, enabled: boolean) {
    setBusy(true);
    setError('');
    setNotice('');
    const { data } = await supabase.from('buildings').update({ auto_invoice_enabled: enabled }).eq('id', building.id).select('id').maybeSingle();
    if (!data) setError('자동 청구 설정을 저장하지 못했습니다.');
    else {
      setNotice(`${building.name} 자동 청구를 ${enabled ? '켰습니다' : '껐습니다'}.`);
      await reload();
    }
    setBusy(false);
  }

  async function issue() {
    setBusy(true);
    setError('');
    setNotice('');
    const { data, error } = await supabase.rpc('issue_my_current_rent_invoices');
    if (error) setError('이번 달 청구서를 발행하지 못했습니다.');
    else {
      setNotice(data ? `청구서 ${data}건을 발행했습니다.` : '새로 발행할 청구서가 없습니다.');
      await reload();
    }
    setBusy(false);
  }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm" aria-labelledby="invoice-settings">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="invoice-settings" className="flex items-center gap-2 font-bold text-gray-900"><ReceiptText aria-hidden="true" className="h-5 w-5 text-blue-700" /> 월별 청구서</h2>
        <span className="text-sm text-gray-600">이번 달 발행 {count}건</span>
      </div>
      <p className="text-sm text-gray-600">설정을 켠 건물은 로컬 서버가 실행 중일 때 이번 달 청구서를 자동 발행합니다. 발행한 청구서는 세입자 포털에서 볼 수 있습니다.</p>
      {buildings.length ? (
        <ul className="divide-y divide-gray-100">
          {buildings.map((building) => (
            <li key={building.id} className="py-2">
              <label className="flex items-center justify-between gap-2 text-sm font-medium">
                {building.name}<span className="flex shrink-0 items-center gap-2 text-gray-600"><input type="checkbox" className="h-4 w-4 accent-blue-600" checked={Boolean(building.auto_invoice_enabled)} disabled={busy} onChange={(event) => update(building, event.target.checked)} /> 자동 청구</span>
              </label>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-gray-600">건물을 등록하면 자동 청구를 설정할 수 있습니다.</p>}
      <Button type="button" variant="secondary" disabled={busy || !buildings.some((building) => building.auto_invoice_enabled)} onClick={issue}>이번 달 지금 발행</Button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-700">{notice}</p>}
    </section>
  );
}

function OperatingStats({ buildings, units, contracts, payments, today }: Omit<OperationsProps, 'reload'>) {
  const currentYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const [yearDraft, setYearDraft] = useState(String(currentYear));
  const [buildingId, setBuildingId] = useState('');
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState<Awaited<ReturnType<typeof fetchReportYear>> | null>();

  useEffect(() => {
    const controller = new AbortController();
    fetchReportYear(year, controller.signal)
      .then((rows) => { if (!controller.signal.aborted) setResult(rows); })
      .catch(() => { if (!controller.signal.aborted) setResult(null); });
    return () => controller.abort();
  }, [year, request]);

  function selectYear(event: FormEvent) {
    event.preventDefault();
    const value = Number(yearDraft);
    if (!Number.isInteger(value) || value < 1900 || value > currentYear || value === year) return;
    setResult(undefined);
    setYear(value);
  }

  const selectedUnits = buildingId ? units.filter((unit) => unit.building_id === buildingId) : units;
  const unitIds = new Set(selectedUnits.map((unit) => unit.id));
  const selectedContracts = contracts.filter((contract) => unitIds.has(contract.unit_id));
  const portfolio = summarizePortfolio(selectedUnits, selectedContracts, today);
  const due = monthlyDueInfo(selectedContracts, payments, today.slice(0, 7), today);
  const dueCount = due.filter((row) => row.expected > 0 && row.dueDate < today).length;
  const lateCount = due.filter((row) => row.overdue).length;
  const report = result ? operatingReport(buildings, units, contracts, ...result, year, buildingId) : null;
  const peak = Math.max(1, ...report?.months.flatMap(({ income, expense }) => [income, expense]) ?? []);

  function downloadCsv() {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([taxLedgerCsv(report.rows)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `하우스매니저_${year}_수납지출자료.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  return (
    <section className="space-y-4 rounded-2xl bg-white p-5 shadow-sm" aria-labelledby="statistics-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="statistics-title" className="font-bold text-gray-900">상세 통계 및 세금 정리 자료</h2>
        <Button type="button" variant="secondary" disabled={!report?.rows.length} onClick={downloadCsv}><Download className="h-4 w-4" /> 수납·지출 CSV</Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <form className="grid grid-cols-[1fr_auto] items-end gap-2" onSubmit={selectYear}>
          <Field label="조회 연도"><Input type="number" min={1900} max={currentYear} value={yearDraft} required onChange={(event) => setYearDraft(event.target.value)} /></Field>
          <Button type="submit" variant="secondary">조회</Button>
        </form>
        <Field label="건물">
          <Select value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">전체 건물</option>
            {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
          </Select>
        </Field>
      </div>
      <dl className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl bg-gray-50 p-3"><dt className="text-sm text-gray-600">현재 공실률</dt><dd className="font-bold">{selectedUnits.length ? `${(100 * portfolio.vacantUnits / selectedUnits.length).toFixed(1)}% · ${portfolio.vacantUnits}/${selectedUnits.length}실` : '—'}</dd></div>
        <div className="rounded-xl bg-gray-50 p-3"><dt className="text-sm text-gray-600">이번 달 연체율</dt><dd className="font-bold">{dueCount ? `${(100 * lateCount / dueCount).toFixed(1)}% · ${lateCount}/${dueCount}건` : '—'}</dd></div>
      </dl>
      <p className="text-xs text-gray-600">연체율은 이번 달 납부일이 지난 건 중 잔액이 남은 비율입니다.</p>
      {!report && result === undefined && <p role="status" className="text-sm text-gray-600">{year}년 수납·지출 자료를 불러오는 중입니다.</p>}
      {result === null && <p role="alert" className="text-sm text-red-700">자료를 불러오지 못했습니다. <button className="underline" onClick={() => { setResult(undefined); setRequest(request + 1); }}>다시 시도</button></p>}
      {report && (
        <>
          <h3 className="font-semibold text-gray-900">{year}년 월별 수납·지출</h3>
          <p className="text-xs text-gray-600">저장된 최종 납부일과 지출일을 기준으로 집계합니다. 납부일 미입력 {report.undated}건은 통계에서 제외하고 CSV에 확인 항목으로 표시합니다.</p>
          <dl className="grid gap-2 sm:grid-cols-3">
            {([['실제 수납', report.income], ['지출 합계', report.expense], ['순수익', report.net]] as const).map(([label, value]) => (
              <div key={label} className="rounded-xl bg-blue-50 p-3"><dt className="text-sm text-gray-700">{label}</dt><dd className={`break-all font-bold ${value < 0 ? 'text-red-700' : 'text-blue-950'}`}>{formatKRW(value)}</dd></div>
            ))}
          </dl>
          <div className="overflow-x-auto">
            <table className="min-w-[30rem] w-full text-right text-sm">
              <thead className="border-b border-gray-200 text-gray-600"><tr><th scope="col" className="py-2 text-left">월</th><th scope="col" className="w-1/4">수납·지출 비교</th><th scope="col">수납</th><th scope="col">지출</th><th scope="col">순수익</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {report.months.map(({ month, income, expense }) => (
                  <tr key={month}>
                    <th scope="row" className="py-2 text-left font-medium">{Number(month.slice(-2))}월</th>
                    <td className="px-2"><div className="space-y-1" aria-hidden="true"><div className="h-1.5 rounded bg-blue-600" style={{ width: `${100 * income / peak}%` }} /><div className="h-1.5 rounded bg-amber-500" style={{ width: `${100 * expense / peak}%` }} /></div></td>
                    <td>{formatKRW(income)}</td><td>{formatKRW(expense)}</td><td className={income < expense ? 'text-red-700' : ''}>{formatKRW(income - expense)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
