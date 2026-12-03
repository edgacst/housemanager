import writeXlsxFile, { type Cell, type SheetData } from 'write-excel-file/browser';
import type { BuildingAssetSummary, PortfolioTotals } from '@/lib/assets';

const heading = (value: string): Cell => ({ value, fontWeight: 'bold', backgroundColor: '#E6F4F1', textColor: '#134E48' });
const won = (value: number): Cell => ({ value, format: '#,##0' });
const percent = (value: number | null): Cell => (value === null ? null : { value: value / 100, format: '0.0%' });
const date = (value: string | null): Cell => value ? { value: new Date(`${value}T00:00:00Z`), type: Date, format: 'yyyy-mm-dd' } : null;

export async function saveAssetWorkbook(rows: BuildingAssetSummary[], totals: PortfolioTotals,
  years: { year: number; value: number; cost: number }[], issuer: string, today: string) {
  const summary: SheetData = [
    [heading('자산 현황')],
    ['작성 계정', issuer],
    ['기준일', date(today)],
    [],
    [heading('항목'), heading('금액(원)')],
    ['자산가치 (최근 시세, 없으면 취득원가)', won(totals.value)],
    ['취득원가', won(totals.cost)],
    ['대출 잔액', won(totals.loanBalance)],
    ['임대보증금', won(totals.deposits)],
    ['순자산', won(totals.netAssets)],
    ['실투자금', won(totals.invested)],
    ['최근 12개월 임대 수입', won(totals.income)],
    ['최근 12개월 지출', won(totals.expense)],
    ['연 대출 이자 (추정)', won(totals.annualInterest)],
    ['최근 12개월 순수익', won(totals.netIncome)],
    ['연 수익률', percent(totals.yieldRate)],
    [],
    ['세전 참고 수치입니다. 순자산 = 자산가치 − 대출 − 보증금, 수익률 = 순수익 ÷ 실투자금'],
  ];
  const detail: SheetData = [
    ['건물', '취득일', '취득원가', '최근 시세', '시세 기준일', '공시가격', '대출 잔액', '연 이자(추정)', '임대보증금', '순자산', '실투자금', '12개월 입금', '12개월 지출', '순수익', '수익률', '시세 차익'].map(heading),
    ...rows.map((row) => [
      row.building.name, date(row.acquiredOn), won(row.cost), row.market ? won(row.market.amount) : null, date(row.market?.valued_on ?? null),
      row.official ? won(row.official.amount) : null, won(row.loanBalance), won(row.annualInterest), won(row.deposits), won(row.netAssets),
      won(row.invested), won(row.income), won(row.expense), won(row.netIncome), percent(row.yieldRate), row.gain === null ? null : won(row.gain),
    ]),
  ];
  const trend: SheetData = [
    ['연도', '자산가치(원)', '취득원가(원)'].map(heading),
    ...years.map((row) => [row.year, won(row.value), won(row.cost)]),
  ];
  const filenameIssuer = issuer.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').slice(0, 100).trim();
  await writeXlsxFile([
    { sheet: '요약', data: summary, columns: [{ width: 40 }, { width: 22 }] },
    { sheet: '건물별', data: detail, stickyRowsCount: 1, columns: [24, 12, 16, 16, 12, 16, 16, 14, 16, 16, 16, 15, 15, 15, 9, 15].map((width) => ({ width })) },
    { sheet: '연도별', data: trend, stickyRowsCount: 1, columns: [10, 18, 18].map((width) => ({ width })) },
  ]).toFile(`${filenameIssuer}_${today}_자산현황.xlsx`);
}
