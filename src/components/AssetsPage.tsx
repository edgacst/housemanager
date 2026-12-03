import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, FileSpreadsheet, Info, Landmark } from 'lucide-react';
import { AssetEditor } from '@/components/AssetEditor';
import { PrintReportButton, type PrintableReport } from '@/components/PrintReport';
import { Button } from '@/components/forms';
import { useAuth } from '@/lib/auth';
import { reportIssuer } from '@/lib/reporting';
import { formatDate, formatKRW } from '@/lib/format';
import {
  fetchAssetRecords, fetchYearFlows, formatRate, formatWonShort, portfolioTotals, summarizeBuilding, yearlyValues,
  type AssetRecords, type BuildingAssetSummary, type YearFlows,
} from '@/lib/assets';
import type { Building, Contract, Unit } from '@/lib/types';

interface AssetsPageProps {
  buildings: Building[];
  units: Unit[];
  contracts: Contract[];
  today: string;
  backAction: ReactNode;
}

export function AssetsPage({ buildings, units, contracts, today, backAction }: AssetsPageProps) {
  const { session } = useAuth();
  const [records, setRecords] = useState<AssetRecords | null>();
  const [flows, setFlows] = useState<YearFlows | null>();
  const [editing, setEditing] = useState<Building | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    fetchAssetRecords().then(setRecords, () => { setRecords(null); setError('자산 정보를 불러오지 못했습니다.'); });
    fetchYearFlows(units, contracts, today).then(setFlows, () => setFlows(null));
  }, [units, contracts, today]);
  useEffect(load, [load]);

  const rows = useMemo(() => records ? buildings.map((building) => summarizeBuilding(building, records, contracts, units, flows ?? null, today)) : [],
    [records, flows, buildings, contracts, units, today]);
  const totals = useMemo(() => portfolioTotals(rows), [rows]);
  const years = useMemo(() => records ? yearlyValues(buildings, records, today) : [], [records, buildings, today]);
  // 인쇄·엑셀은 자산 정보를 넣은 건물만 (넣지 않은 건물은 보증금만 있어 순자산이 마이너스로 보인다)
  const filled = useMemo(() => rows.filter((row) => row.hasAssetInfo), [rows]);
  const report = useMemo(() => records && filled.length ? assetReport(filled, totals, today, flows?.from) : null, [records, filled, totals, today, flows]);

  async function saveWorkbook() {
    const { saveAssetWorkbook } = await import('@/lib/assetWorkbook');
    await saveAssetWorkbook(filled, totals, years, reportIssuer(session?.user), today);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><Landmark aria-hidden="true" className="h-6 w-6 text-teal-700" /> 자산 현황</h1>
          <p className="mt-1 text-sm text-gray-600">건물 가치, 대출, 보증금으로 계산한 순자산과 수익률입니다. 대표 계정만 볼 수 있습니다.</p>
        </div>
        {backAction}
      </div>

      {error ? (
        <div role="alert" className="rounded-2xl bg-white p-6 text-center text-sm text-red-700 shadow-sm">{error} <Button variant="secondary" className="ml-2" onClick={load}>다시 시도</Button></div>
      ) : records === undefined ? (
        <p role="status" className="rounded-2xl bg-white p-8 text-center text-sm text-gray-600 shadow-sm">자산 정보를 불러오는 중입니다.</p>
      ) : buildings.length === 0 ? (
        <p className="rounded-2xl bg-white p-8 text-center text-sm text-gray-600 shadow-sm">먼저 건물을 등록해 주세요.</p>
      ) : <>
        {totals.withInfo === 0 && (
          <div data-tone="teal" className="tinted-card rounded-2xl p-4 text-sm text-gray-800 shadow-sm">
            아직 입력한 자산 정보가 없습니다. 아래 표에서 건물을 눌러 <strong>매입가, 시세, 대출</strong>을 입력하면 순자산과 수익률을 계산합니다.
          </div>
        )}

        {totals.withInfo > 0 && totals.withInfo < rows.length && (
          <p className="text-sm text-gray-600">합계는 자산 정보를 입력한 <strong>{totals.withInfo}개 건물</strong> 기준입니다. 나머지 {rows.length - totals.withInfo}개 건물은 아래 표에서 눌러 입력할 수 있습니다.</p>
        )}
        <section aria-label="자산 요약" className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-4">
          <Tile tone="teal" label="순자산" value={formatWonShort(totals.netAssets)} note="자산가치 − 대출 − 보증금" strong />
          <Tile tone="blue" label="자산가치" value={formatWonShort(totals.value)} note="최근 시세 (없으면 취득원가)" />
          <Tile tone="orange" label="대출 잔액" value={formatWonShort(totals.loanBalance)} note={`연 이자 약 ${formatWonShort(totals.annualInterest)}`} />
          <Tile tone="violet" label="임대보증금" value={formatWonShort(totals.deposits)} note="입주 중 계약 합계" />
          <Tile tone="slate" label="취득원가" value={formatWonShort(totals.cost)} note="매입가 + 세금·수수료·기타" />
          <Tile tone="slate" label="실투자금" value={totals.cost ? formatWonShort(totals.invested) : '—'} note="취득원가 − 대출 − 보증금" />
          <Tile tone="mint" label="시세 차익" value={totals.gain === null ? '—' : formatWonShort(totals.gain)} note="시세를 입력한 건물만" />
          <Tile tone="gold" label="연 수익률" value={formatRate(totals.yieldRate)} note="최근 12개월 순수익 ÷ 실투자금" />
        </section>

        <section aria-labelledby="asset-flows" data-tone="sky" className="tinted-card rounded-2xl p-4 shadow-sm">
          <h2 id="asset-flows" className="text-sm font-bold text-gray-900">최근 12개월 수익{flows && <span className="ml-1.5 text-xs font-normal text-gray-500">{formatDate(flows.from)} ~ {formatDate(today)}</span>}</h2>
          {flows === undefined ? <p role="status" className="mt-2 text-sm text-gray-600">계산 중…</p> : flows === null ? <p role="alert" className="mt-2 text-sm text-red-700">수입·지출을 불러오지 못했습니다.</p> : (
            <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <Flow label="임대 수입 (실제 입금)" value={totals.income} />
              <Flow label="지출" value={-totals.expense} />
              <Flow label="대출 이자 (추정)" value={-totals.annualInterest} />
              <Flow label="순수익" value={totals.netIncome} strong />
            </dl>
          )}
        </section>

        <YearlyChart years={years} today={today} />

        <section aria-labelledby="asset-table" className="overflow-hidden rounded-2xl bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
            <h2 id="asset-table" className="font-bold text-gray-900">건물별 자산</h2>
            <div className="flex flex-wrap gap-2">
              <PrintReportButton report={report} label="인쇄 / PDF" />
              <Button type="button" variant="secondary" disabled={!filled.length} onClick={() => void saveWorkbook()}><FileSpreadsheet aria-hidden="true" size={17} /> 엑셀</Button>
            </div>
          </div>
          <ul className="divide-y divide-gray-100">
            {rows.map((row) => (
              <li key={row.building.id}>
                <button type="button" onClick={() => setEditing(row.building)}
                  className="group w-full px-4 py-3 text-left transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block font-semibold text-gray-900">{row.building.name}</span>
                      <span className="block text-xs text-gray-500">{row.acquiredOn ? `취득 ${formatDate(row.acquiredOn)}` : row.hasAssetInfo ? '취득일 미입력' : '자산 정보 미입력 · 눌러서 입력'}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 text-right">
                      <span>
                        <span className="block text-[11px] text-gray-500">순자산</span>
                        <span className="block font-bold tabular-nums text-gray-900">{row.hasAssetInfo ? formatWonShort(row.netAssets) : '—'}</span>
                      </span>
                      <ChevronRight aria-hidden="true" className="h-4 w-4 text-gray-400 group-hover:translate-x-0.5" />
                    </span>
                  </span>
                  {row.hasAssetInfo && (
                    <span className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1 text-xs sm:grid-cols-6">
                      <Cell label={row.valueIsCost ? '가치(취득원가)' : '시세'} value={formatWonShort(row.value)} />
                      <Cell label="대출" value={formatWonShort(row.loanBalance)} />
                      <Cell label="보증금" value={formatWonShort(row.deposits)} />
                      <Cell label="연 순수익" value={flows ? formatWonShort(row.netIncome) : '—'} />
                      <Cell label="수익률" value={formatRate(row.yieldRate)} />
                      <Cell label="시세 차익" value={row.gain === null ? '—' : formatWonShort(row.gain)} />
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>

        <details className="rounded-2xl bg-white p-4 text-sm text-gray-700 shadow-sm">
          <summary className="flex cursor-pointer items-center gap-1.5 font-semibold text-gray-900"><Info aria-hidden="true" className="h-4 w-4 text-gray-500" /> 계산 방법</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-gray-600">
            <li><strong>자산가치</strong>: 건물마다 가장 최근 시세. 시세를 넣지 않은 건물은 취득원가로 봅니다.</li>
            <li><strong>순자산</strong> = 자산가치 − 대출 남은 원금 − 입주 중 계약의 보증금 합계 (보증금은 돌려줘야 할 돈이라 빚으로 봅니다).</li>
            <li><strong>실투자금</strong> = 취득원가 − 대출 − 보증금. 실제로 내 돈이 들어간 금액입니다.</li>
            <li><strong>연 수익률</strong> = 최근 12개월 (실제 입금 − 지출 − 대출 이자 추정) ÷ 실투자금. 대출 이자는 남은 원금 × 연 금리로 추정합니다. 대출 이자를 지출에도 기록했다면 두 번 빠지니 한쪽만 쓰세요.</li>
            <li>세금(재산세·종합소득세)은 계산에 넣지 않은 세전 수치입니다. 참고용이며 세무 신고에는 세무사와 확인하세요.</li>
          </ul>
        </details>
      </>}

      {editing && <AssetEditor building={editing} onClose={() => setEditing(null)} onSaved={load} />}
    </div>
  );
}

function Tile({ label, value, note, tone, strong }: { label: string; value: string; note: string; tone: string; strong?: boolean }) {
  return (
    <div data-tone={tone} className="tinted-card min-w-0 rounded-2xl p-3 shadow-sm sm:p-4">
      <p className="text-xs font-medium text-gray-600">{label}</p>
      <p className={`mt-0.5 break-all font-bold tabular-nums tracking-tight text-gray-900 ${strong ? 'text-2xl' : 'text-xl'}`}>{value}</p>
      <p className="mt-1 text-[11px] leading-snug text-gray-500">{note}</p>
    </div>
  );
}

function Flow({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className="rounded-xl bg-white/70 px-3 py-2">
      <dt className="text-xs text-gray-600">{label}</dt>
      <dd className={`tabular-nums ${strong ? 'text-lg font-bold' : 'font-semibold'} ${value < 0 ? 'text-gray-700' : 'text-gray-900'}`}>{formatWonShort(value)}</dd>
    </div>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return <span className="min-w-0"><span className="block text-gray-500">{label}</span><span className="block font-semibold tabular-nums text-gray-800">{value}</span></span>;
}

/** 연도별 자산가치 막대 그래프 (한 가지 값만 보여 주므로 범례 없이 제목이 이름을 대신한다) */
function YearlyChart({ years, today }: { years: { year: number; value: number; cost: number }[]; today: string }) {
  const [hover, setHover] = useState<number | null>(null);
  // 화면 너비만큼 그려 글자가 휴대폰에서도 실제 크기로 보이게 한다.
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(640);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => setBoxWidth(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(box);
    return () => observer.disconnect();
  }, [years.length]);
  if (years.length === 0) return null;
  const max = Math.max(...years.map((row) => row.value), 1);
  const width = boxWidth;
  const height = 240;
  const pad = { top: 22, right: 16, bottom: 30, left: 64 };
  const plotH = height - pad.top - pad.bottom;
  const slot = (width - pad.left - pad.right) / years.length;
  const barW = Math.min(40, slot * 0.5);
  const labelStep = Math.max(1, Math.ceil(36 / slot));
  const ticks = [0.5, 1].map((ratio) => ({ y: pad.top + plotH * (1 - ratio), label: formatWonShort(max * ratio) }));
  const active = hover === null ? null : years[hover];
  return (
    <section aria-labelledby="asset-yearly" className="rounded-2xl bg-white p-4 shadow-sm">
      <h2 id="asset-yearly" className="font-bold text-gray-900">연도별 자산가치</h2>
      <p className="text-xs text-gray-500">그해 말 기준 최근 시세의 합계 (올해는 {formatDate(today)} 기준). 시세 기록이 없는 해는 취득원가로 봅니다.</p>
      <div ref={boxRef} className="relative mt-3">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={`연도별 자산가치: ${years.map((row) => `${row.year}년 ${formatWonShort(row.value)}`).join(', ')}`}
          onMouseLeave={() => setHover(null)}>
          {ticks.map((tick) => (
            <g key={tick.y}>
              <line x1={pad.left} x2={width - pad.right} y1={tick.y} y2={tick.y} stroke="#e5e7eb" strokeWidth={1} />
              <text x={pad.left - 8} y={tick.y + 4} textAnchor="end" fontSize={12} fill="#6b7280">{tick.label}</text>
            </g>
          ))}
          <line x1={pad.left} x2={width - pad.right} y1={pad.top + plotH} y2={pad.top + plotH} stroke="#9ca3af" strokeWidth={1} />
          {years.map((row, index) => {
            const h = Math.max((row.value / max) * plotH, row.value > 0 ? 2 : 0);
            const x = pad.left + slot * index + (slot - barW) / 2;
            const y = pad.top + plotH - h;
            const r = Math.min(4, h / 2, barW / 2);
            return (
              <g key={row.year} onMouseEnter={() => setHover(index)} onFocus={() => setHover(index)} onBlur={() => setHover(null)} tabIndex={0}
                aria-label={`${row.year}년 ${formatWonShort(row.value)}`}>
                <rect x={pad.left + slot * index} y={pad.top} width={slot} height={plotH} fill="transparent" />
                <path d={`M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${y + h} Z`}
                  fill={hover === index ? '#0f766e' : '#14b8a6'} />
                {(index % labelStep === 0 || index === years.length - 1) && <text x={x + barW / 2} y={height - 10} textAnchor="middle" fontSize={12} fill="#4b5563">{String(row.year).slice(2)}년</text>}
                {index === years.length - 1 && <text x={x + barW / 2} y={y - 5} textAnchor="middle" fontSize={12} fontWeight={700} fill="#111827">{formatWonShort(row.value)}</text>}
              </g>
            );
          })}
        </svg>
        {active && hover !== null && (
          <div role="status" className="pointer-events-none absolute top-0 rounded-lg bg-gray-900 px-2.5 py-1.5 text-xs text-white shadow-lg"
            style={{ left: `clamp(0px, calc(${((hover + 0.5) / years.length) * 100}% - 70px), calc(100% - 140px))` }}>
            <p className="font-semibold">{active.year}년</p>
            <p>자산가치 {formatWonShort(active.value)}</p>
            <p className="text-gray-300">취득원가 {formatWonShort(active.cost)}</p>
          </div>
        )}
      </div>
      <details className="mt-2 text-xs text-gray-600">
        <summary className="cursor-pointer text-blue-700">표로 보기</summary>
        <table className="mt-2 w-full text-left">
          <thead><tr className="text-gray-500"><th className="py-1 font-medium">연도</th><th className="py-1 text-right font-medium">자산가치</th><th className="py-1 text-right font-medium">취득원가</th></tr></thead>
          <tbody>{years.map((row) => <tr key={row.year} className="border-t border-gray-100"><td className="py-1">{row.year}년</td><td className="py-1 text-right tabular-nums">{formatKRW(row.value)}</td><td className="py-1 text-right tabular-nums">{formatKRW(row.cost)}</td></tr>)}</tbody>
        </table>
      </details>
    </section>
  );
}

function assetReport(rows: BuildingAssetSummary[], totals: ReturnType<typeof portfolioTotals>, today: string, from?: string): PrintableReport {
  return {
    title: '자산 현황 보고서',
    period: `${formatDate(today)} 기준${from ? ` (수익: ${formatDate(from)} ~ ${formatDate(today)})` : ''}`,
    building: '전체 건물',
    date: today,
    summary: [
      { label: '자산가치', amount: formatKRW(totals.value) },
      { label: '대출 잔액', amount: formatKRW(totals.loanBalance) },
      { label: '임대보증금', amount: formatKRW(totals.deposits) },
      { label: '순자산', amount: formatKRW(totals.netAssets) },
      { label: '최근 12개월 순수익', amount: formatKRW(totals.netIncome) },
      { label: '연 수익률', amount: formatRate(totals.yieldRate) },
    ],
    note: '자산가치는 최근 시세(없으면 취득원가), 순자산 = 자산가치 − 대출 − 보증금, 수익률 = 최근 12개월(입금 − 지출 − 추정 대출이자) ÷ 실투자금. 세전 참고 수치입니다.',
    tables: [{
      title: '건물별 자산',
      columns: ['건물', '취득원가', '자산가치', '대출', '보증금', '순자산', '연 순수익', '수익률'],
      rows: rows.map((row) => [row.building.name, formatKRW(row.cost), formatKRW(row.value), formatKRW(row.loanBalance), formatKRW(row.deposits),
        formatKRW(row.netAssets), formatKRW(row.netIncome), formatRate(row.yieldRate)]),
      amounts: [1, 2, 3, 4, 5, 6, 7],
    }],
  };
}
