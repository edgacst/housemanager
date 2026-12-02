import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import writeXlsxFile, { type Cell, type SheetData } from 'write-excel-file/browser';
import { Button, Field, Input, Select } from '@/components/forms';
import { PrintReportButton, type PrintableReport } from '@/components/PrintReport';
import { useAuth } from '@/lib/auth';
import { formatBuildingRoom, formatDate, formatKRW } from '@/lib/format';
import { reportIssuer } from '@/lib/reporting';
import {
  HOUSING_DEPOSIT_THRESHOLD, SEPARATE_TAX_LIMIT, estimateHousingTax, fetchYearData, housingDeemedRent, rentalIncomeReport, type RentalIncomeReport,
} from '@/lib/rentalIncome';
import { DEFAULT_DEEMED_RENT_RATE } from '@/lib/vatReport';
import type { RenterData } from '@/lib/useRenterData';

const won = (value: number): Cell => ({ value, format: '#,##0' });
const heading = (value: string): Cell => ({ value, fontWeight: 'bold', backgroundColor: '#EAF1FA', textColor: '#172C45' });

/** 주택 임대소득 자료: 주거용(면세) 계약의 연간 수입, 주택 간주임대료, 분리과세 예상 세액 (종합소득세 신고 참고용, 프로) */
export function RentalIncomeView({ buildings, units, contracts, today, buildingId }: RenterData & { today: string; buildingId: string }) {
  const { session } = useAuth();
  // 종합소득세는 다음 해 5월에 신고하므로 지난해를 기본으로 보여 준다.
  const [year, setYear] = useState(Number(today.slice(0, 4)) - 1);
  const [rate, setRate] = useState(String(DEFAULT_DEEMED_RENT_RATE));
  const [includeFee, setIncludeFee] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [threeHouses, setThreeHouses] = useState(false);
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchYearData>> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError('');
    fetchYearData(year, controller.signal).then(setData).catch(() => {
      if (!controller.signal.aborted) setError('그 해의 납부 기록을 불러오지 못했습니다.');
    });
    return () => controller.abort();
  }, [year]);

  const rateValue = Math.min(20, Math.max(0, Number(rate) || 0));
  const report: RentalIncomeReport | null = data ? rentalIncomeReport({ year, contracts, units, buildings, payments: data.payments, receipts: data.receipts, buildingId }) : null;
  const deemed = report ? housingDeemedRent(report.totals.depositDays, report.daysInYear, rateValue, threeHouses) : 0;
  const income = report ? report.totals.rent + (includeFee ? report.totals.fee : 0) + deemed : 0;
  const tax = estimateHousingTax(income, { registered });
  const buildingName = buildingId ? buildings.find((building) => building.id === buildingId)?.name ?? '선택한 건물' : '전체 건물';
  const conditions = [`관리비 ${includeFee ? '포함' : '제외'}`, registered ? '등록 임대주택' : '미등록', threeHouses ? '주택 3채 이상' : '주택 2채 이하'].join(' · ');
  const taxNote = tax.kind === 'separate'
    ? `분리과세 예상: (${formatKRW(income)} × ${Math.round((1 - tax.expenseRate) * 100)}% − 기본공제 ${formatKRW(tax.deduction)}) × 14% = ${formatKRW(tax.tax)}, 지방소득세 ${formatKRW(tax.localTax)}`
    : `주택 임대 수입이 ${formatKRW(SEPARATE_TAX_LIMIT)}을 넘어 종합과세 대상입니다. 다른 소득과 합쳐 계산하므로 세무사와 확인하세요.`;
  const note = `약정 납부일(청구 월) 기준 금액입니다 (${conditions}). 1주택자(기준시가 12억 원 이하)의 월세는 비과세이고, 소형주택(전용 40㎡·기준시가 2억 원 이하)은 간주임대료 주택 수에서 빠집니다. 기본공제는 임대 외 종합소득금액이 2천만 원 이하일 때만 적용됩니다. 세액 감면(등록 임대주택 30~75%)은 반영하지 않았습니다. 실제 신고 금액은 세무사와 확인하세요.`;

  const printable: PrintableReport | null = report ? {
    title: '주택 임대소득 신고 참고 자료', period: `${year}년 (1~12월)`, building: buildingName, date: formatDate(today),
    summary: [
      { label: '월세 수입', amount: formatKRW(report.totals.rent) },
      { label: '관리비 수입', amount: formatKRW(report.totals.fee) },
      { label: '주택 간주임대료', amount: formatKRW(deemed) },
      { label: '총수입금액 (계산 기준)', amount: formatKRW(income) },
      { label: tax.kind === 'separate' ? '분리과세 예상 세액' : '과세 방식', amount: tax.kind === 'separate' ? formatKRW(tax.tax) : '종합과세 대상' },
    ],
    note: `${taxNote}. ${note}`,
    tables: [{
      title: '주거용 계약별 수입', columns: ['건물·호실', '임차인', '개월', '월세', '관리비', '입금 합계', '보증금'], amounts: [3, 4, 5, 6],
      rows: report.rows.map((row) => [formatBuildingRoom(row.building.name, row.unit.room_number), row.contract.tenant_name, `${row.months}개월`,
        formatKRW(row.rent), formatKRW(row.fee), formatKRW(row.received), formatKRW(row.deposit)]),
    }],
  } : null;

  async function download() {
    if (!report) return;
    setBusy(true);
    try {
      const issuer = reportIssuer(session?.user);
      const summary: SheetData = [
        [heading(`${year}년 주택 임대소득 신고 참고 자료`)],
        ['작성 계정', issuer], ['건물 범위', buildingName], ['작성일', today], ['계산 조건', conditions], ['간주임대료 이자율(%)', rateValue], [],
        ['구분', '금액(원)'].map(heading),
        ['월세 수입 (청구 기준)', won(report.totals.rent)],
        ['관리비 수입 (청구 기준)', won(report.totals.fee)],
        ['한 해 입금 합계', won(report.totals.received)],
        ['주택 간주임대료', won(deemed)],
        ['총수입금액 (계산 기준)', won(income)],
        ...(tax.kind === 'separate' ? [
          ['필요경비', won(Math.floor(income * tax.expenseRate))],
          ['기본공제', won(tax.deduction)],
          ['과세표준', won(tax.base)],
          ['분리과세 예상 세액 (14%)', won(tax.tax)],
          ['지방소득세 예상', won(tax.localTax)],
        ] : [['과세 방식', '종합과세 대상 (2천만 원 초과)']]),
        [],
        [note],
      ];
      const detail: SheetData = [
        ['건물', '호실', '임차인', '임대 개월', '임대 일수', '월세', '관리비', '청구 합계', '입금 합계', '보증금'].map(heading),
        ...report.rows.map((row) => [row.building.name, row.unit.room_number, row.contract.tenant_name, row.months, row.days,
          won(row.rent), won(row.fee), won(row.charged), won(row.received), won(row.deposit)]),
      ];
      const safe = issuer.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').slice(0, 80).trim();
      await writeXlsxFile([
        { sheet: '요약', data: summary, columns: [{ width: 34 }, { width: 22 }] },
        { sheet: '계약별 수입', data: detail, stickyRowsCount: 1, columns: [18, 10, 14, 10, 10, 14, 14, 14, 14, 16].map((width) => ({ width })) },
      ]).toFile(`${safe}_${year}_주택임대소득자료.xlsx`);
    } finally {
      setBusy(false);
    }
  }

  const check = (label: string, value: boolean, onChange: (value: boolean) => void, hint: string) => (
    <label className="flex items-start gap-2 text-sm text-gray-800" title={hint}>
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-blue-600" checked={value} onChange={(event) => onChange(event.target.checked)} />
      <span><span className="font-medium">{label}</span><span className="block text-xs text-gray-500">{hint}</span></span>
    </label>
  );

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-28">
            <Field label="귀속 연도">
              <Select value={String(year)} onChange={(event) => setYear(Number(event.target.value))}>
                {Array.from({ length: 6 }, (_, index) => Number(today.slice(0, 4)) - index).map((value) => <option key={value} value={value}>{value}년</option>)}
              </Select>
            </Field>
          </div>
          <div className="w-40">
            <Field label="간주임대료 이자율">
              <Input inputMode="decimal" suffix="%" value={rate} onChange={(event) => setRate(event.target.value.replace(/[^0-9.]/g, ''))}
                hint="국세청 고시 정기예금이자율. 2025년 귀속분부터 3.1%" />
            </Field>
          </div>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button type="button" variant="secondary" disabled={!report || busy} onClick={() => void download()}><Download size={16} aria-hidden="true" /> 엑셀 내려받기</Button>
            <PrintReportButton report={printable} />
          </div>
        </div>
        <div className="grid gap-3 border-t border-gray-100 pt-3 sm:grid-cols-3">
          {check('관리비도 수입에 포함', includeFee, setIncludeFee, '전기·수도 같은 공공요금을 대신 받아 내는 금액은 빼고, 관리 용역 대가는 수입에 넣습니다')}
          {check('등록 임대주택', registered, setRegistered, '지자체·세무서에 임대사업자로 등록했으면 필요경비 60%, 기본공제 400만 원')}
          {check('주택 3채 이상 (소형 제외)', threeHouses, setThreeHouses, `보증금 합계 ${formatKRW(HOUSING_DEPOSIT_THRESHOLD)} 초과분에 간주임대료를 계산합니다`)}
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!error && !report && <p role="status" className="text-sm text-gray-500">불러오는 중…</p>}
      {report && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="주택 임대소득 요약">
            {([
              ['월세 수입', report.totals.rent, 'mint', `관리비 ${formatKRW(report.totals.fee)}`],
              ['주택 간주임대료', deemed, 'teal', threeHouses ? `보증금 합계 ${formatKRW(report.totals.deposit)}` : '주택 2채 이하는 0원'],
              ['총수입금액', income, 'indigo', income > SEPARATE_TAX_LIMIT ? '2천만 원 초과' : '2천만 원 이하'],
              [tax.kind === 'separate' ? '분리과세 예상 세액' : '과세 방식', tax.kind === 'separate' ? tax.tax : null, 'violet',
                tax.kind === 'separate' ? `지방소득세 ${formatKRW(tax.localTax)} 별도` : '종합과세 대상'],
            ] as const).map(([label, value, tone, extra]) => (
              <div key={label} data-tone={tone} className="tinted-card rounded-2xl p-4 shadow-sm">
                <p className="text-sm text-gray-600">{label}</p>
                <p className="mt-1 text-xl font-bold text-gray-900">{value === null ? '세무사 확인' : formatKRW(value)}</p>
                <p className="text-xs text-gray-600">{extra}</p>
              </div>
            ))}
          </section>
          <p className="rounded-xl bg-blue-50 px-4 py-3 text-sm text-blue-950">{taxNote}</p>
          <p className="text-xs text-gray-500">{note}</p>
          <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="income-rows-title">
            <h2 id="income-rows-title" className="font-bold text-gray-900">주거용 계약 {report.rows.length}건 · 한 해 입금 {formatKRW(report.totals.received)}</h2>
            {report.rows.length === 0 ? <p className="text-sm text-gray-600">이 해에 주거용(면세) 계약이 없습니다. 상가·사무실 계약은 부가세·분기 탭에서 봅니다.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead><tr className="border-b text-left text-gray-600">{['건물·호실', '임차인', '개월', '월세', '관리비', '입금 합계', '보증금'].map((label) => <th key={label} className="py-2 pr-3 font-medium">{label}</th>)}</tr></thead>
                  <tbody>
                    {report.rows.map((row) => (
                      <tr key={row.contract.id} className="border-b border-gray-100">
                        <td className="py-2 pr-3">{formatBuildingRoom(row.building.name, row.unit.room_number)}</td>
                        <td className="py-2 pr-3">{row.contract.tenant_name}</td>
                        <td className="py-2 pr-3 tabular-nums">{row.months}개월</td>
                        <td className="py-2 pr-3 tabular-nums">{formatKRW(row.rent)}</td>
                        <td className="py-2 pr-3 tabular-nums">{formatKRW(row.fee)}</td>
                        <td className="py-2 pr-3 tabular-nums">{formatKRW(row.received)}</td>
                        <td className="py-2 pr-3 tabular-nums">{formatKRW(row.deposit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
