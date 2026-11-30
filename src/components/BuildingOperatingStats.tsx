import { formatDate, formatKRW } from '@/lib/format';
import type { buildingOperatingStats } from '@/lib/buildingOperatingStats';

function percent(numerator: number, denominator: number) {
  return denominator > 0 ? `${(100 * numerator / denominator).toFixed(1)}%` : '—';
}

export function BuildingOperatingStats({ rows, year, today }: {
  rows: ReturnType<typeof buildingOperatingStats>;
  year: number;
  today: string;
}) {
  return (
    <section aria-labelledby="building-stats-title" className="space-y-2.5 border-t border-gray-100 pt-4">
      <h3 id="building-stats-title" className="font-semibold text-gray-900">건물별 운영 비교</h3>
      <p className="text-xs text-gray-600">
        공실률은 {formatDate(today)} 기준, 연체율은 이번 달 기준입니다. 수납과 지출은 {year}년 실제 거래일을 기준으로 집계합니다.
      </p>
      {rows.length === 0 ? <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">등록된 건물이 없습니다.</p> : (
        <div className="overflow-x-auto">
          <table className="min-w-[40rem] w-full text-right text-sm tabular-nums">
            <thead className="border-b border-gray-200 bg-gray-50 text-xs text-gray-700">
              <tr>
                {['건물', '공실률', '연체율', '실제 수납', '지출', '순수익', '수납 대비 순수익'].map((label, index) => (
                  <th key={label} scope="col" className={`px-3 py-2.5 ${index === 0 ? 'text-left' : 'whitespace-nowrap'}`}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row" className="px-3 py-2.5 text-left font-medium text-gray-900">
                    <span className="block">{row.name}</span>
                    {row.address && <span className="block text-xs font-normal text-gray-500">{row.address}</span>}
                  </th>
                  <td className="whitespace-nowrap px-3 py-2.5">{percent(row.vacant, row.units)}{row.units > 0 && <span className="block text-xs text-gray-500">{row.vacant}/{row.units}실</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2.5">{percent(row.overdue, row.due)}{row.due > 0 && <span className="block text-xs text-gray-500">{row.overdue}/{row.due}건</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2.5">{formatKRW(row.income)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5">{formatKRW(row.expense)}</td>
                  <td className={`whitespace-nowrap px-3 py-2.5 font-semibold ${row.net < 0 ? 'text-red-700' : 'text-gray-900'}`}>{formatKRW(row.net)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5">{percent(row.net, row.income)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
