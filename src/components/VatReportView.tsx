import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import writeXlsxFile, { type Cell, type SheetData } from 'write-excel-file/browser';
import { Button, Field, Input, Select } from '@/components/forms';
import { PrintReportButton, type PrintableReport } from '@/components/PrintReport';
import { useAuth } from '@/lib/auth';
import { formatBuildingRoom, formatDate, formatKRW } from '@/lib/format';
import { reportIssuer } from '@/lib/reporting';
import {
  DEFAULT_DEEMED_RENT_RATE, VAT_PERIODS, fetchVatPeriodData, vatReport, type VatPeriod, type VatReport,
} from '@/lib/vatReport';
import type { RenterData } from '@/lib/useRenterData';

const won = (value: number): Cell => ({ value, format: '#,##0' });
const heading = (value: string): Cell => ({ value, fontWeight: 'bold', backgroundColor: '#EAF1FA', textColor: '#172C45' });

function defaultPeriod(today: string): { year: number; period: VatPeriod } {
  // 지난 분기를 기본으로 보여 준다(신고는 보통 기간이 끝난 뒤에 하므로).
  const month = Number(today.slice(5, 7));
  const year = Number(today.slice(0, 4));
  const quarter = Math.ceil(month / 3) - 1;
  return quarter === 0 ? { year: year - 1, period: 'q4' } : { year, period: `q${quarter}` as VatPeriod };
}

/** 부가세·분기 자료: 과세(상가·사무실) 계약의 공급가액·세액·간주임대료와 면세(주거) 수입을 기간별로 모은다. */
export function VatReportView({ buildings, units, contracts, today, buildingId }: RenterData & { today: string; buildingId: string }) {
  const { session } = useAuth();
  const initial = defaultPeriod(today);
  const [year, setYear] = useState(initial.year);
  const [period, setPeriod] = useState<VatPeriod>(initial.period);
  const [rate, setRate] = useState(String(DEFAULT_DEEMED_RENT_RATE));
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchVatPeriodData>> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError('');
    fetchVatPeriodData(year, period, controller.signal).then(setData).catch((loadError) => {
      if (!controller.signal.aborted) setError(loadError instanceof Error ? '신고 기간의 납부 기록을 불러오지 못했습니다.' : '');
    });
    return () => controller.abort();
  }, [year, period]);

  const rateValue = Math.min(20, Math.max(0, Number(rate) || 0));
  const report: VatReport | null = data ? vatReport({ year, period, contracts, units, buildings, payments: data.payments, receipts: data.receipts, buildingId, rate: rateValue }) : null;
  const buildingName = buildingId ? buildings.find((building) => building.id === buildingId)?.name ?? '선택한 건물' : '전체 건물';
  const periodLabel = `${year}년 ${VAT_PERIODS[period].label}`;

  const printable: PrintableReport | null = report ? {
    title: '부가가치세 신고 참고 자료', period: periodLabel, building: buildingName, date: formatDate(today),
    summary: [
      { label: '과세 임대료 공급가액', amount: formatKRW(report.taxable.supply) },
      { label: '과세 임대료 세액', amount: formatKRW(report.taxable.vat) },
      { label: '간주임대료', amount: formatKRW(report.taxable.deemedRent) },
      { label: '간주임대료 세액', amount: formatKRW(report.taxable.deemedVat) },
      { label: '면세(주거) 임대 수입', amount: formatKRW(report.exempt.charged) },
    ],
    note: `임대료는 약정 납부일(청구 월) 기준 금액이며, 과세 계약의 금액은 부가세 포함으로 보고 공급가액(÷1.1)과 세액을 나눴습니다. 간주임대료는 보증금 × 일수 × ${rateValue}% ÷ ${year % 4 === 0 ? 366 : 365}일로 계산했습니다. 세금계산서 발행 여부와 실제 신고 금액은 세무사와 확인하세요.`,
    tables: [
      {
        title: '과세 계약 (상가·사무실)', columns: ['건물·호실', '임차인', '청구 합계', '공급가액', '세액', '보증금', '간주임대료', '간주 세액'], amounts: [2, 3, 4, 5, 6, 7],
        rows: report.taxableRows.map((row) => [formatBuildingRoom(row.building.name, row.unit.room_number), row.contract.tenant_name,
          formatKRW(row.charged), formatKRW(row.supply), formatKRW(row.vat), formatKRW(row.deposit), formatKRW(row.deemedRent), formatKRW(row.deemedVat)]),
      },
      {
        title: '면세 계약 (주거용)', columns: ['건물·호실', '임차인', '청구 합계', '기간 중 입금'], amounts: [2, 3],
        rows: report.exemptRows.map((row) => [formatBuildingRoom(row.building.name, row.unit.room_number), row.contract.tenant_name, formatKRW(row.charged), formatKRW(row.received)]),
      },
    ],
  } : null;

  async function download() {
    if (!report) return;
    setBusy(true);
    try {
      const issuer = reportIssuer(session?.user);
      const summary: SheetData = [
        [heading(`${periodLabel} 부가가치세 신고 참고 자료`)],
        ['작성 계정', issuer], ['건물 범위', buildingName], ['작성일', today], ['간주임대료 이자율(%)', rateValue], [],
        ['구분', '금액(원)'].map(heading),
        ['과세 임대료 청구 합계(부가세 포함)', won(report.taxable.charged)],
        ['과세 임대료 공급가액', won(report.taxable.supply)],
        ['과세 임대료 세액', won(report.taxable.vat)],
        ['간주임대료(공급가액)', won(report.taxable.deemedRent)],
        ['간주임대료 세액', won(report.taxable.deemedVat)],
        ['과세 계약 기간 중 입금', won(report.taxable.received)],
        ['면세(주거) 임대 수입 청구 합계', won(report.exempt.charged)],
        ['면세 계약 기간 중 입금', won(report.exempt.received)],
        [],
        ['임대료는 약정 납부일(청구 월) 기준이며 과세 계약 금액은 부가세 포함으로 보고 ÷1.1로 나눴습니다. 실제 신고 금액은 세무사와 확인하세요.'],
      ];
      const taxable: SheetData = [
        ['건물', '호실', '임차인', '사업자 메모', '청구 합계', '공급가액', '세액', '보증금', '임대 일수', '간주임대료', '간주 세액'].map(heading),
        ...report.taxableRows.map((row) => [row.building.name, row.unit.room_number, row.contract.tenant_name, row.contract.memo.slice(0, 60),
          won(row.charged), won(row.supply), won(row.vat), won(row.deposit), row.days, won(row.deemedRent), won(row.deemedVat)]),
      ];
      const exempt: SheetData = [
        ['건물', '호실', '임차인', '청구 합계', '기간 중 입금'].map(heading),
        ...report.exemptRows.map((row) => [row.building.name, row.unit.room_number, row.contract.tenant_name, won(row.charged), won(row.received)]),
      ];
      const safe = issuer.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').slice(0, 80).trim();
      await writeXlsxFile([
        { sheet: '요약', data: summary, columns: [{ width: 40 }, { width: 20 }] },
        { sheet: '과세(상가)', data: taxable, stickyRowsCount: 1, columns: [18, 10, 14, 24, 14, 14, 12, 14, 10, 14, 12].map((width) => ({ width })) },
        { sheet: '면세(주거)', data: exempt, stickyRowsCount: 1, columns: [18, 10, 14, 14, 14].map((width) => ({ width })) },
      ]).toFile(`${safe}_${year}_${period}_부가세자료.xlsx`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4 shadow-sm">
        <div className="w-28">
          <Field label="연도">
            <Select value={String(year)} onChange={(event) => setYear(Number(event.target.value))}>
              {Array.from({ length: 6 }, (_, index) => Number(today.slice(0, 4)) - index).map((value) => <option key={value} value={value}>{value}년</option>)}
            </Select>
          </Field>
        </div>
        <div className="w-44">
          <Field label="신고 기간">
            <Select value={period} onChange={(event) => setPeriod(event.target.value as VatPeriod)}>
              {(Object.keys(VAT_PERIODS) as VatPeriod[]).map((value) => <option key={value} value={value}>{VAT_PERIODS[value].label}</option>)}
            </Select>
          </Field>
        </div>
        <div className="w-40">
          <Field label="간주임대료 이자율">
            <Input inputMode="decimal" suffix="%" value={rate} onChange={(event) => setRate(event.target.value.replace(/[^0-9.]/g, ''))}
              hint="국세청이 고시하는 정기예금이자율입니다. 2025년 귀속분부터 3.1%이며 해마다 바뀔 수 있으니 신고 전에 확인하세요" />
          </Field>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={!report || busy} onClick={() => void download()}><Download size={16} aria-hidden="true" /> 엑셀 내려받기</Button>
          <PrintReportButton report={printable} />
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!error && !report && <p role="status" className="text-sm text-gray-500">불러오는 중…</p>}
      {report && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="부가세 요약">
            {[
              ['과세 임대료 공급가액', report.taxable.supply, 'indigo'], ['과세 임대료 세액', report.taxable.vat, 'violet'],
              ['간주임대료 (세액)', report.taxable.deemedRent, 'teal', report.taxable.deemedVat], ['면세(주거) 임대 수입', report.exempt.charged, 'mint'],
            ].map(([label, value, tone, extra]) => (
              <div key={String(label)} data-tone={String(tone)} className="tinted-card rounded-2xl p-4 shadow-sm">
                <p className="text-sm text-gray-600">{label}</p>
                <p className="mt-1 text-xl font-bold text-gray-900">{formatKRW(Number(value))}</p>
                {extra !== undefined && <p className="text-xs text-gray-600">세액 {formatKRW(Number(extra))}</p>}
              </div>
            ))}
          </section>
          <p className="text-xs text-gray-500">
            약정 납부일(청구 월) 기준입니다. 과세 계약의 월세·관리비는 부가세 포함 금액으로 보고 공급가액(÷1.1)과 세액으로 나눴고, 간주임대료는 보증금 × 임대 일수 × 이자율 ÷ 365(윤년 366)로 계산했습니다.
            계약을 과세로 표시하려면 계약 수정에서 <strong>부가세: 과세</strong>를 고르세요. 신고용 참고 자료이니 실제 신고 금액은 세무사와 확인하세요.
          </p>
          <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="vat-taxable-title">
            <h2 id="vat-taxable-title" className="font-bold text-gray-900">과세 계약 (상가·사무실) {report.taxableRows.length}건</h2>
            {report.taxableRows.length === 0 ? <p className="text-sm text-gray-600">이 기간에 과세로 표시된 계약이 없습니다.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead><tr className="border-b text-left text-gray-600">{['건물·호실', '임차인', '청구 합계', '공급가액', '세액', '간주임대료', '간주 세액'].map((label) => <th key={label} className="py-2 pr-3 font-medium">{label}</th>)}</tr></thead>
                  <tbody>
                    {report.taxableRows.map((row) => (
                      <tr key={row.contract.id} className="border-b border-gray-100">
                        <td className="py-2 pr-3">{formatBuildingRoom(row.building.name, row.unit.room_number)}</td>
                        <td className="py-2 pr-3">{row.contract.tenant_name}</td>
                        <td className="py-2 pr-3 tabular-nums">{formatKRW(row.charged)}</td>
                        <td className="py-2 pr-3 tabular-nums">{formatKRW(row.supply)}</td>
                        <td className="py-2 pr-3 tabular-nums">{formatKRW(row.vat)}</td>
                        <td className="py-2 pr-3 tabular-nums">{formatKRW(row.deemedRent)}</td>
                        <td className="py-2 pr-3 tabular-nums">{formatKRW(row.deemedVat)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="vat-exempt-title">
            <h2 id="vat-exempt-title" className="font-bold text-gray-900">면세 계약 (주거용) {report.exemptRows.length}건 · 청구 {formatKRW(report.exempt.charged)} · 입금 {formatKRW(report.exempt.received)}</h2>
            <p className="text-xs text-gray-500">주택 임대 수입은 부가세가 없습니다. 사업장 현황 신고·종합소득세 참고용 합계입니다. 호실별 내역은 엑셀에 있습니다.</p>
          </section>
        </>
      )}
    </div>
  );
}
