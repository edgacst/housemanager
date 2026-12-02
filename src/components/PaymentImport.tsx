import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Upload } from 'lucide-react';
import writeXlsxFile from 'write-excel-file/browser';
import { Button, Field, Input, Select } from '@/components/forms';
import { formatBuildingRoom, formatDate, formatKRW, todayISO } from '@/lib/format';
import {
  PAYMENT_FIELDS, autoMapWith, buildPaymentRows, checkPayments, findHeaderRow, monthColumns, readImportFile,
  type CellValue, type CheckedPayment, type PaymentFieldKey, type SheetRows,
} from '@/lib/importExcel';
import { importPayments, type PaymentImportCheck, type PaymentImportResult } from '@/lib/importPortfolio';
import { PresetTools } from '@/components/PresetTools';
import type { Building, Contract, Unit } from '@/lib/types';

const cellText = (value: CellValue) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? ''));
type Filter = 'all' | 'error' | 'warning';

/** 2차: 과거 수납 내역(월별 입금 기록) 가져오기. 계약이 먼저 등록되어 있어야 한다. */
export function PaymentImport({ buildings, units, contracts, onDone }: {
  buildings: Building[]; units: Unit[]; contracts: Contract[]; onDone: () => Promise<void>;
}) {
  const today = todayISO();
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<SheetRows[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [headerIndex, setHeaderIndex] = useState(0);
  const [mapping, setMapping] = useState<(PaymentFieldKey | '')[]>([]);
  const [defaultBuilding, setDefaultBuilding] = useState('');
  const [wideYear, setWideYear] = useState(String(Number(today.slice(0, 4))));
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [server, setServer] = useState<{ key: string; check: PaymentImportCheck } | null>(null);
  const [result, setResult] = useState<PaymentImportResult | null>(null);

  const rows = useMemo(() => sheets[sheetIndex]?.rows ?? [], [sheets, sheetIndex]);
  const headers = useMemo(() => rows[headerIndex] ?? [], [rows, headerIndex]);
  const year = Number(wideYear) >= 2000 && Number(wideYear) <= 2100 ? Number(wideYear) : null;
  const wideColumns = useMemo(() => (year ? monthColumns(headers, year) : []), [headers, year]);
  const wide = wideColumns.length >= 2;

  function choose(list: SheetRows[], index: number) {
    const header = findHeaderRow(list[index]?.rows ?? [], PAYMENT_FIELDS);
    setSheetIndex(index);
    setHeaderIndex(header);
    setMapping(autoMapWith(list[index]?.rows[header] ?? [], PAYMENT_FIELDS));
    setResult(null);
  }

  async function pick(file: File) {
    setError('');
    setResult(null);
    setBusy(true);
    try {
      const list = await readImportFile(file);
      if (!list.some((sheet) => sheet.rows.length > 1)) throw new Error('파일에서 읽을 내용이 없습니다.');
      setFileName(file.name);
      setSheets(list);
      choose(list, Math.max(0, list.findIndex((sheet) => sheet.rows.length > 1)));
    } catch (readError) { setError(readError instanceof Error ? readError.message : '파일을 읽지 못했습니다.'); }
    finally { setBusy(false); }
  }

  const local: CheckedPayment[] = useMemo(() => {
    if (!rows.length) return [];
    // 월별 열 양식이면 월 열은 짝짓기에서 뺀다.
    const used = wide ? mapping.map((key, column) => (wideColumns.some((item) => item.column === column) ? '' : key)) : mapping;
    return checkPayments(buildPaymentRows(rows, headerIndex, used, { defaultBuilding, wideYear: wide ? year : null }), { buildings, units, contracts }, today);
  }, [rows, headerIndex, mapping, defaultBuilding, wide, wideColumns, year, buildings, units, contracts, today]);

  const candidates = local.filter((row) => !row.errors.length);
  const payload = candidates.map((row) => ({ contract_id: row.contractId as string, month: row.data.month as string, amount: row.data.amount as number, paid_at: row.data.paid_at as string, memo: row.data.memo }));
  const payloadKey = JSON.stringify(payload);

  // 화면 검사를 통과한 줄은 서버에서도 미리 넣어 보고(바로 되돌림) 청구액 초과 같은 문제를 찾는다.
  useEffect(() => {
    if (!payload.length) { setServer(null); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      importPayments(payload, '', true, candidates.map((row) => row.line))
        .then((check) => { if (active) setServer({ key: payloadKey, check: check as PaymentImportCheck }); })
        .catch((checkError) => { if (active) setError(checkError instanceof Error ? checkError.message : '서버 검사를 하지 못했습니다.'); });
    }, 400);
    return () => { active = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payloadKey]);

  const serverReady = server?.key === payloadKey;
  const checked: CheckedPayment[] = useMemo(() => {
    if (!serverReady || !server) return local;
    const serverErrors = new Map(server.check.errors.map((item) => [item.index - 1, item.message]));
    let index = -1;
    return local.map((row) => {
      if (row.errors.length) return row;
      index += 1;
      const message = serverErrors.get(index);
      return message ? { ...row, errors: [message] } : row;
    });
  }, [local, server, serverReady]);

  const good = checked.filter((row) => !row.errors.length);
  const counts = { all: checked.length, error: checked.length - good.length, warning: good.filter((row) => row.warnings.length).length };
  const total = good.reduce((sum, row) => sum + (row.data.amount ?? 0), 0);
  const mapped = new Set(mapping.filter(Boolean));
  const missing = [
    !mapped.has('building') && !defaultBuilding.trim() ? '건물 이름' : '', !mapped.has('room') ? '호실' : '',
    !wide && !mapped.has('amount') ? '입금액' : '', !wide && !mapped.has('month') && !mapped.has('paid_at') ? '납부 월 또는 입금일' : '',
  ].filter(Boolean);
  const shown = checked.filter((row) => filter === 'all' || (filter === 'error' ? row.errors.length : !row.errors.length && row.warnings.length)).slice(0, 300);
  const contractById = new Map(contracts.map((contract) => [contract.id, contract]));

  async function runImport() {
    if (!good.length || !serverReady) return;
    if (!confirm(`입금 ${good.length}건 (${formatKRW(total)})을 가져올까요?${counts.error ? ` 오류가 있는 ${counts.error}건은 빼고 가져옵니다.` : ''}`)) return;
    setBusy(true);
    setError('');
    try {
      const rowsToSend = good.map((row) => ({ contract_id: row.contractId as string, month: row.data.month as string, amount: row.data.amount as number, paid_at: row.data.paid_at as string, memo: row.data.memo }));
      setResult(await importPayments(rowsToSend, `${fileName} · 수납 내역`.slice(0, 120), false, good.map((row) => row.line)) as PaymentImportResult);
      setServer(null);
      setSheets([]);
      setFileName('');
      await onDone();
    } catch (importError) { setError(importError instanceof Error ? importError.message : '가져오지 못했습니다.'); }
    finally { setBusy(false); }
  }

  async function downloadTemplate() {
    const head = ['건물명', '호수', '임차인', '납부월', '입금일', '입금액', '메모'].map((value) => ({ value, fontWeight: 'bold' as const, backgroundColor: '#EAF1FA' }));
    await writeXlsxFile([head,
      ['가온빌딩', '101', '김하나', '2026-10', '2026-10-05', 550000, '계좌이체'],
      ['가온빌딩', '101', '김하나', '2026-11', '2026-11-04', 300000, '나눠서 입금 (1차)'],
      ['가온빌딩', '101', '김하나', '2026-11', '2026-11-20', 250000, '나눠서 입금 (2차)'],
    ], { columns: [14, 8, 12, 10, 12, 12, 22].map((width) => ({ width })) }).toFile('하우스매니저_수납내역_양식.xlsx');
  }

  return (
    <div className="space-y-5">
      <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="pay-step1">
        <h2 id="pay-step1" className="font-bold text-gray-900">1. 파일 올리기</h2>
        <p className="text-sm text-gray-600">계약이 먼저 등록되어 있어야 합니다. <strong>한 줄에 입금 한 건</strong>(납부 월·입금일·입금액)인 표와, <strong>한 줄에 세입자 하나 · 열마다 1월·2월…</strong> 금액이 있는 장부를 모두 읽습니다.</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 ${busy ? 'pointer-events-none opacity-60' : ''}`}>
            <Upload size={17} aria-hidden="true" /> 수납 엑셀·CSV 고르기
            <input type="file" accept=".xlsx,.csv" className="sr-only" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void pick(file); }} />
          </label>
          <Button type="button" variant="ghost" onClick={() => void downloadTemplate()}><Download size={16} aria-hidden="true" /> 수납 양식 내려받기</Button>
          {fileName && <span className="text-sm text-gray-700">{fileName}</span>}
        </div>
        {sheets.length > 1 && (
          <div className="w-60"><Field label="시트"><Select value={String(sheetIndex)} onChange={(event) => choose(sheets, Number(event.target.value))}>
            {sheets.map((sheet, index) => <option key={sheet.name} value={index}>{sheet.name} ({Math.max(sheet.rows.length - 1, 0)}줄)</option>)}
          </Select></Field></div>
        )}
      </section>

      {rows.length > 0 && (
        <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="pay-step2">
          <h2 id="pay-step2" className="font-bold text-gray-900">2. 열 짝짓기</h2>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-40"><Field label="제목 줄"><Select value={String(headerIndex)} onChange={(event) => { const index = Number(event.target.value); setHeaderIndex(index); setMapping(autoMapWith(rows[index] ?? [], PAYMENT_FIELDS)); }}>
              {rows.slice(0, 15).map((_, index) => <option key={index} value={index}>{index + 1}번째 줄</option>)}
            </Select></Field></div>
            <div className="w-36"><Field label="월 열의 연도"><Input inputMode="numeric" maxLength={4} value={wideYear} onChange={(event) => setWideYear(event.target.value.replace(/[^0-9]/g, ''))}
              hint="열 제목이 '1월'처럼 연도 없이 적혀 있을 때 씁니다" /></Field></div>
            {!mapped.has('building') && <div className="w-56"><Field label="모든 줄의 건물 이름"><Input value={defaultBuilding} maxLength={100} placeholder="예: 가온빌딩" onChange={(event) => setDefaultBuilding(event.target.value)} /></Field></div>}
          </div>
          {wide && <p className="rounded-lg bg-blue-50 p-2 text-sm text-blue-900">월별 열 양식으로 읽었습니다: {wideColumns[0].month.replace('-', '년 ')}월 ~ {wideColumns[wideColumns.length - 1].month.replace('-', '년 ')}월 ({wideColumns.length}개 열). 칸마다 금액이 있는 달을 입금 한 건으로 넣고, 입금일은 계약의 납부일로 넣습니다.</p>}
          <PresetTools kind="payments" headers={headers} mapping={mapping} onApply={setMapping} />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead><tr className="border-b text-left text-gray-600"><th className="py-2 pr-3 font-medium">엑셀 열</th><th className="py-2 pr-3 font-medium">예시 값</th><th className="py-2 pr-3 font-medium">항목</th></tr></thead>
              <tbody>
                {headers.map((header, column) => {
                  const monthColumn = wide && wideColumns.some((item) => item.column === column);
                  return (
                    <tr key={column} className="border-b border-gray-100">
                      <td className="py-2 pr-3 font-semibold text-gray-900">{cellText(header) || `(${column + 1}번째 열)`}</td>
                      <td className="max-w-[16rem] truncate py-2 pr-3 text-gray-500">{rows.slice(headerIndex + 1, headerIndex + 4).map((row) => cellText(row[column] ?? null)).filter(Boolean).join(' · ')}</td>
                      <td className="py-2 pr-3">
                        {monthColumn ? <span className="rounded-lg bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-800">입금액 ({wideColumns.find((item) => item.column === column)?.month})</span> : (
                          <select aria-label={`${cellText(header)} 열의 항목`} value={mapping[column] ?? ''}
                            className={`w-44 rounded-lg border px-2 py-1.5 text-sm ${mapping[column] ? 'border-blue-300 bg-blue-50 font-semibold text-blue-900' : 'border-gray-300 text-gray-500'}`}
                            onChange={(event) => { const key = event.target.value as PaymentFieldKey | ''; setMapping((current) => current.map((value, index) => (index === column ? key : value === key && key ? '' : value))); }}>
                            <option value="">가져오지 않음</option>
                            {PAYMENT_FIELDS.map((field) => <option key={field.key} value={field.key}>{field.label}</option>)}
                          </select>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {missing.length > 0 && <p role="alert" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{missing.join(', ')} 열을 골라 주세요.</p>}
        </section>
      )}

      {rows.length > 0 && missing.length === 0 && (
        <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="pay-step3">
          <h2 id="pay-step3" className="font-bold text-gray-900">3. 미리보기와 검사</h2>
          <div className="grid gap-2 sm:grid-cols-3">
            {[['가져올 입금', `${good.length}건`, 'text-gray-900'], ['오류 (빼고 가져옴)', `${counts.error}건`, counts.error ? 'text-red-700' : 'text-gray-900'], ['입금 합계', formatKRW(total), 'text-gray-900']].map(([label, value, tone]) => (
              <div key={label} className="rounded-xl bg-gray-50 p-3"><p className="text-xs text-gray-500">{label}</p><p className={`text-lg font-bold ${tone}`}>{value}</p></div>
            ))}
          </div>
          {!serverReady && candidates.length > 0 && <p role="status" className="text-sm text-gray-500">서버에서 청구 금액과 맞는지 검사하는 중…</p>}
          <div role="group" aria-label="미리보기 거르기" className="flex flex-wrap gap-1.5">
            {([['all', `전체 ${counts.all}`], ['error', `오류 ${counts.error}`], ['warning', `확인 필요 ${counts.warning}`]] as const).map(([value, label]) => (
              <Button key={value} type="button" variant={filter === value ? 'primary' : 'ghost'} aria-pressed={filter === value} className="border !px-3 !py-1.5 text-sm" onClick={() => setFilter(value)}>{label}</Button>
            ))}
          </div>
          <div className="max-h-[28rem] overflow-auto rounded-xl border border-gray-100">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="sticky top-0 bg-gray-50"><tr className="text-left text-gray-600">{['줄', '건물·호실', '계약', '납부 월', '입금일', '입금액', '상태'].map((label) => <th key={label} className="px-2 py-2 font-medium">{label}</th>)}</tr></thead>
              <tbody>
                {shown.map((row, index) => (
                  <tr key={`${row.line}-${index}`} className={`border-t border-gray-100 ${row.errors.length ? 'bg-red-50/60' : ''}`}>
                    <td className="px-2 py-1.5 tabular-nums text-gray-500">{row.line}</td>
                    <td className="px-2 py-1.5">{formatBuildingRoom(row.data.building, row.data.room)}</td>
                    <td className="px-2 py-1.5">{row.contractId ? contractById.get(row.contractId)?.tenant_name : <span className="text-gray-400">{row.data.tenant_name || '-'}</span>}</td>
                    <td className="px-2 py-1.5 tabular-nums">{row.data.month ?? '?'}</td>
                    <td className="px-2 py-1.5 tabular-nums">{row.data.paid_at ? formatDate(row.data.paid_at) : '?'}</td>
                    <td className="px-2 py-1.5 tabular-nums">{row.data.amount ? formatKRW(row.data.amount) : '?'}</td>
                    <td className="px-2 py-1.5 text-xs">
                      {row.errors.map((message) => <p key={message} className="font-semibold text-red-700">❌ {message}</p>)}
                      {!row.errors.length && row.warnings.map((message) => <p key={message} className="text-amber-800">⚠️ {message}</p>)}
                      {!row.errors.length && !row.warnings.length && <span className="text-emerald-700">✅ 정상</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={busy || !good.length || !serverReady} onClick={() => void runImport()}>{busy ? '가져오는 중…' : `입금 ${good.length}건 가져오기`}</Button>
            <p className="text-xs text-gray-500">입금은 직접 기록할 때와 똑같이 처리되어 완납·일부 납부와 미납 목록, 정산에 바로 반영됩니다. 24시간 안에는 되돌릴 수 있습니다.</p>
          </div>
        </section>
      )}

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {result && (
        <section role="status" className="flex flex-wrap items-center gap-3 rounded-2xl bg-emerald-50 p-4 text-emerald-900 shadow-sm">
          <CheckCircle2 size={22} aria-hidden="true" />
          <p className="flex-1 text-sm"><strong>가져왔습니다.</strong> 입금 {result.receipts}건 · 합계 {formatKRW(result.total)}</p>
        </section>
      )}
    </div>
  );
}
