import { useEffect, useState, type FormEvent } from 'react';
import { Download } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/forms';
import { BuildingOperatingStats } from '@/components/BuildingOperatingStats';
import { OperatingWorkbookButton } from '@/components/OperatingWorkbookButton';
import { PrintReportButton } from '@/components/PrintReport';
import { useAuth } from '@/lib/auth';
import { monthlyDueInfo } from '@/lib/billing';
import { buildingOperatingStats } from '@/lib/buildingOperatingStats';
import { summarizePortfolio } from '@/lib/dashboard';
import { formatDate, formatKRW } from '@/lib/format';
import { fetchReportYear } from '@/lib/renterQueries';
import { operatingReport, reportIssuer, taxLedgerCsv } from '@/lib/reporting';
import type { RenterData } from '@/lib/useRenterData';

interface AnnualReportProps extends RenterData {
  today: string;
  buildingId: string;
  onBuildingChange?: (value: string) => void;
  showCurrentStats?: boolean;
}

export function AnnualOperatingReport({ buildings, units, contracts, payments, today, buildingId, onBuildingChange, showCurrentStats = false }: AnnualReportProps) {
  const { session } = useAuth();
  const currentYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const [yearDraft, setYearDraft] = useState(String(currentYear));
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
  const selectedBuilding = buildingId ? buildings.find((building) => building.id === buildingId)?.name ?? '선택한 건물' : '전체 건물';
  const comparison = showCurrentStats && result
    ? buildingOperatingStats(buildingId ? buildings.filter((building) => building.id === buildingId) : buildings,
      selectedUnits, selectedContracts, payments, ...result, year, today)
    : null;
  const peak = Math.max(1, ...report?.months.flatMap(({ income, expense }) => [income, expense]) ?? []);
  const printable = report && {
    title: '연간 임대 운영 보고서', period: `${year}년`, building: selectedBuilding, date: formatDate(today),
    summary: [
      { label: '실제 수납', amount: formatKRW(report.income) },
      { label: '지출 합계', amount: formatKRW(report.expense) },
      { label: '순수익', amount: formatKRW(report.net) },
    ],
    note: `실제 납부일과 지출일을 기준으로 집계합니다. 납부일 미입력 ${report.undated}건은 합계에서 제외하며 CSV에서 확인할 수 있습니다.`,
    tables: [{
      title: '월별 수납·지출', columns: ['월', '수납', '지출', '순수익'], amounts: [1, 2, 3],
      rows: report.months.map(({ month, income, expense }) => [
        `${Number(month.slice(-2))}월`, formatKRW(income), formatKRW(expense), formatKRW(income - expense),
      ]),
    }],
  };

  function downloadCsv() {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([taxLedgerCsv(report.rows)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    const issuer = reportIssuer(session?.user).replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').slice(0, 100).trim();
    link.download = `${issuer}_${year}_수납지출자료.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  return (
    <section data-tone="blue" className="tinted-card space-y-4 rounded-2xl p-5 shadow-sm" aria-labelledby="statistics-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="statistics-title" className="font-bold text-gray-900">{showCurrentStats ? '상세 통계 및 세금 정리 자료' : '연도별 정산'}</h2>
        <div className="flex flex-wrap gap-2">
          <PrintReportButton report={printable} />
          <Button type="button" variant="secondary" disabled={!report?.rows.length} onClick={downloadCsv}><Download className="h-4 w-4" /> 수납·지출 CSV</Button>
          <OperatingWorkbookButton report={report} issuer={reportIssuer(session?.user)} building={selectedBuilding} year={year} today={today} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <form className="grid grid-cols-[1fr_auto] items-end gap-2" onSubmit={selectYear}>
          <Field label="조회 연도"><Input type="number" min={1900} max={currentYear} value={yearDraft} required onChange={(event) => setYearDraft(event.target.value)} /></Field>
          <Button type="submit" variant="secondary">조회</Button>
        </form>
        {onBuildingChange && <Field label="건물">
          <Select value={buildingId} onChange={(event) => onBuildingChange(event.target.value)}>
            <option value="">전체 건물</option>
            {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
          </Select>
        </Field>}
      </div>
      {showCurrentStats && <>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div data-tone="violet" className="tinted-card rounded-xl p-3"><dt className="text-sm text-gray-600">현재 공실률</dt><dd className="font-bold">{portfolio.rentableUnits ? `${(100 * portfolio.vacantUnits / portfolio.rentableUnits).toFixed(1)}% · ${portfolio.vacantUnits}/${portfolio.rentableUnits}실` : '—'}</dd></div>
          <div data-tone="gold" className="tinted-card rounded-xl p-3"><dt className="text-sm text-gray-600">이번 달 연체율</dt><dd className="font-bold">{dueCount ? `${(100 * lateCount / dueCount).toFixed(1)}% · ${lateCount}/${dueCount}건` : '—'}</dd></div>
        </dl>
        <p className="text-xs text-gray-600">연체율은 이번 달 납부일이 지난 건 중 잔액이 남은 비율입니다.</p>
      </>}
      {comparison && <BuildingOperatingStats rows={comparison} year={year} today={today} />}
      {!report && result === undefined && <p role="status" className="text-sm text-gray-600">{year}년 수납·지출 자료를 불러오는 중입니다.</p>}
      {result === null && <p role="alert" className="text-sm text-red-700">자료를 불러오지 못했습니다. <button className="underline" onClick={() => { setResult(undefined); setRequest(request + 1); }}>다시 시도</button></p>}
      {report && (
        <>
          <h3 className="font-semibold text-gray-900">{year}년 월별 수납·지출</h3>
          <p className="text-xs text-gray-600">각 입금일과 지출일을 기준으로 집계합니다. 납부일 미입력 {report.undated}건은 통계에서 제외하고 CSV에 확인 항목으로 표시합니다.</p>
          <dl className="grid gap-2 sm:grid-cols-3">
            {([['실제 수납', report.income, 'mint'], ['지출 합계', report.expense, 'pink'], ['순수익', report.net, 'teal']] as const).map(([label, value, tone]) => (
              <div key={label} data-tone={tone} className="tinted-card rounded-xl p-3"><dt className="text-sm text-gray-700">{label}</dt><dd className={`break-all font-bold ${value < 0 ? 'text-red-700' : 'text-gray-900'}`}>{formatKRW(value)}</dd></div>
            ))}
          </dl>
          <ul aria-label="수납·지출 그래프 범례" className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-gray-700">
            <li className="flex items-center gap-2"><span aria-hidden="true" className="h-1.5 w-6 rounded-full bg-blue-600" />위 막대 · 실제 수납</li>
            <li className="flex items-center gap-2"><span aria-hidden="true" className="h-1.5 w-6 rounded-full bg-amber-500" />아래 막대 · 지출</li>
          </ul>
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
