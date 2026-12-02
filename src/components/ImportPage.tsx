import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, RotateCcw, Upload } from 'lucide-react';
import writeXlsxFile, { type SheetData } from 'write-excel-file/browser';
import { Button, Field, Input, Select } from '@/components/forms';
import { formatDate, formatKRW, todayISO } from '@/lib/format';
import {
  IMPORT_FIELDS, applyPreset, autoMap, buildRows, checkRows, findHeaderRow, loadPresets, readImportFile, savePreset, toServerRow,
  type CellValue, type CheckedRow, type ColumnMapping, type FieldKey, type ImportPreset, type SheetRows,
} from '@/lib/importExcel';
import { fetchImportBatches, importPortfolio, undoImport, type ImportBatch, type ImportResult } from '@/lib/importPortfolio';
import { useTeamAccess } from '@/lib/teamAccess';
import { PaymentImport } from '@/components/PaymentImport';
import type { Building, Contract, Unit } from '@/lib/types';

const cellText = (value: CellValue) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? ''));
type Filter = 'all' | 'error' | 'warning';

/** 엑셀로 가져오기: 다른 서비스에서 내려받은 엑셀·CSV의 건물·호실·계약을 한 번에 옮긴다. */
export function ImportPage({ buildings, units, contracts, reload, backAction }: {
  buildings: Building[]; units: Unit[]; contracts: Contract[]; reload: () => Promise<void> | void; backAction: ReactNode;
}) {
  const { canCompanyWide } = useTeamAccess();
  const canPortfolio = canCompanyWide('manage');
  const canPayments = canCompanyWide('payments');
  const [mode, setMode] = useState<'portfolio' | 'payments'>(canPortfolio ? 'portfolio' : 'payments');
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<SheetRows[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [headerIndex, setHeaderIndex] = useState(0);
  const [mapping, setMapping] = useState<ColumnMapping>([]);
  const [defaultBuilding, setDefaultBuilding] = useState('');
  const [presets, setPresets] = useState<ImportPreset[]>(() => loadPresets());
  const [presetName, setPresetName] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [batches, setBatches] = useState<ImportBatch[]>([]);

  const loadBatches = useCallback(async () => { try { setBatches(await fetchImportBatches()); } catch { /* 목록은 없어도 된다 */ } }, []);
  useEffect(() => { void loadBatches(); }, [loadBatches]);

  const rows = useMemo(() => sheets[sheetIndex]?.rows ?? [], [sheets, sheetIndex]);
  const headers = rows[headerIndex] ?? [];

  function choose(sheetList: SheetRows[], index: number) {
    const header = findHeaderRow(sheetList[index]?.rows ?? []);
    setSheetIndex(index);
    setHeaderIndex(header);
    setMapping(autoMap(sheetList[index]?.rows[header] ?? []));
    setResult(null);
  }

  async function pick(file: File) {
    setError('');
    setResult(null);
    setBusy(true);
    try {
      const list = await readImportFile(file);
      if (!list.some((sheet) => sheet.rows.length > 1)) throw new Error('파일에서 읽을 내용이 없습니다. 제목 줄과 자료가 있는지 확인해 주세요.');
      setFileName(file.name);
      setSheets(list);
      choose(list, Math.max(0, list.findIndex((sheet) => sheet.rows.length > 1)));
    } catch (readError) {
      setError(readError instanceof Error ? readError.message : '파일을 읽지 못했습니다.');
    } finally { setBusy(false); }
  }

  const checked: CheckedRow[] = useMemo(() => {
    if (!rows.length || !mapping.length) return [];
    return checkRows(buildRows(rows, headerIndex, mapping, { defaultBuilding }), headerIndex, { buildings, units, contracts });
  }, [rows, headerIndex, mapping, defaultBuilding, buildings, units, contracts]);

  const good = checked.filter((row) => !row.errors.length);
  const counts = { all: checked.length, error: checked.length - good.length, warning: good.filter((row) => row.warnings.length).length };
  const existingNames = new Set(buildings.map((building) => building.name.trim().toLowerCase()));
  const newBuildings = [...new Set(good.map((row) => row.data.building).filter((name) => !existingNames.has(name.toLowerCase())))];
  const contractCount = good.filter((row) => row.data.tenant_name).length;
  const mapped = new Set(mapping.filter(Boolean));
  const missing = [!mapped.has('building') && !defaultBuilding.trim() ? '건물 이름' : '', !mapped.has('room') ? '호실' : ''].filter(Boolean);
  const shown = checked.filter((row) => filter === 'all' || (filter === 'error' ? row.errors.length : !row.errors.length && row.warnings.length)).slice(0, 300);

  async function runImport() {
    if (!good.length) return;
    if (!confirm(`${good.length}줄을 가져올까요?${counts.error ? ` 오류가 있는 ${counts.error}줄은 빼고 가져옵니다.` : ''}`)) return;
    setBusy(true);
    setError('');
    try {
      const label = `${fileName} · ${sheets[sheetIndex]?.name ?? ''}`.slice(0, 120);
      setResult(await importPortfolio(good.map((row) => toServerRow(row.data)), label, good.map((row) => row.line)));
      await Promise.all([reload(), loadBatches()]);
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : '가져오지 못했습니다.');
    } finally { setBusy(false); }
  }

  async function undo(batch: ImportBatch) {
    if (!confirm(batch.kind === 'payments' ? '이 가져오기로 넣은 입금 기록을 모두 지울까요? 납부 상태도 다시 계산됩니다.' : '이 가져오기로 만든 건물·호실·계약을 모두 지울까요? 그 뒤에 직접 추가한 기록이 있는 호실과 건물은 남겨 둡니다.')) return;
    setBusy(true);
    setError('');
    try {
      const done = await undoImport(batch.id) as { contracts: number; units: number; buildings: number; receipts?: number };
      alert(batch.kind === 'payments' ? `되돌렸습니다. 입금 기록 ${done.receipts ?? 0}건을 지웠습니다.` : `되돌렸습니다. 계약 ${done.contracts}건, 호실 ${done.units}개, 건물 ${done.buildings}동을 지웠습니다.`);
      setResult(null);
      await Promise.all([reload(), loadBatches()]);
    } catch (undoError) { setError(undoError instanceof Error ? undoError.message : '되돌리지 못했습니다.'); }
    finally { setBusy(false); }
  }

  async function downloadTemplate() {
    const header: SheetData = [IMPORT_FIELDS.map((field) => ({ value: field.label, fontWeight: 'bold' as const, backgroundColor: '#EAF1FA' }))];
    const examples: SheetData = [
      ['가온빌딩', '서울 마포구 월드컵로 12', '다세대', '101', 1, 33.5, 2, 1, '주거', '김하나', '010-1111-2222', 'hana@example.com', 10000000, 500000, 50000, '2025-03-01', '2027-02-28', 5, '면세', ''],
      ['가온빌딩', '서울 마포구 월드컵로 12', '다세대', '102', 1, 33.5, 2, 1, '주거', '', '', '', '', '', '', '', '', '', '', '공실 (세입자 칸을 비우면 호실만 등록)'],
      ['누리상가', '서울 마포구 성미산로 5', '상가', '1층 101', 1, 66, '', 1, '상가', '(주)맛있는카페', '010-3333-4444', '', 30000000, 1500000, 100000, '2024-07-01', '2026-06-30', 10, '과세', '부가세 별도'],
    ];
    await writeXlsxFile([...header, ...examples], { columns: IMPORT_FIELDS.map((field) => ({ width: field.key === 'address' ? 26 : field.key === 'memo' ? 30 : 13 })) })
      .toFile('하우스매니저_가져오기_양식.xlsx');
  }

  if (!canPortfolio && !canPayments) {
    return <div className="space-y-5">{backAction}<p className="rounded-2xl bg-white p-5 text-sm text-gray-600 shadow-sm">엑셀 가져오기는 대표나 모든 건물을 맡은 관리자·수납 담당만 할 수 있습니다.</p></div>;
  }

  return (
    <div className="space-y-5">
      {backAction}
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><FileSpreadsheet className="h-6 w-6" aria-hidden="true" /> 엑셀로 가져오기</h1>
        <p className="mt-1 text-sm text-gray-600">
          다른 임대관리 서비스나 엑셀로 관리하던 건물·호실·계약을 한 번에 옮깁니다. 양식이 달라도 괜찮습니다. 열 이름을 보고 자동으로 짝짓고, 들어가기 전에 미리 보여 드립니다.
          파일은 이 브라우저에서만 읽고, 확인한 자료만 저장합니다.
        </p>
      </div>

      <div role="tablist" aria-label="가져올 자료" className="flex flex-wrap gap-1.5 rounded-xl bg-gray-100 p-1">
        {([['portfolio', '1. 건물·호실·계약', canPortfolio], ['payments', '2. 수납 내역 (입금 기록)', canPayments]] as const).map(([value, label, allowed]) => allowed && (
          <button key={value} type="button" role="tab" aria-selected={mode === value} onClick={() => { setMode(value); setError(''); }}
            className={`rounded-lg px-4 py-2 text-sm font-bold ${mode === value ? 'bg-white text-blue-700 shadow' : 'text-gray-600 hover:text-gray-900'}`}>{label}</button>
        ))}
      </div>
      {mode === 'payments' ? <PaymentImport buildings={buildings} units={units} contracts={contracts} onDone={async () => { await Promise.all([reload(), loadBatches()]); }} /> : <>
      <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="import-step1">
        <h2 id="import-step1" className="font-bold text-gray-900">1. 파일 올리기</h2>
        <div className="flex flex-wrap items-center gap-3">
          <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 ${busy ? 'pointer-events-none opacity-60' : ''}`}>
            <Upload size={17} aria-hidden="true" /> 엑셀·CSV 파일 고르기
            <input type="file" accept=".xlsx,.csv" className="sr-only" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void pick(file); }} />
          </label>
          <Button type="button" variant="ghost" onClick={() => void downloadTemplate()}><Download size={16} aria-hidden="true" /> 우리 양식 내려받기</Button>
          {fileName && <span className="text-sm text-gray-700">{fileName}</span>}
        </div>
        <p className="text-xs text-gray-500">한 줄에 호실 하나(계약 하나)가 있는 표면 됩니다. 예전 형식(.xls)은 엑셀에서 .xlsx로 저장한 뒤 올려 주세요.</p>
        {sheets.length > 1 && (
          <div className="w-60">
            <Field label="시트"><Select value={String(sheetIndex)} onChange={(event) => choose(sheets, Number(event.target.value))}>
              {sheets.map((sheet, index) => <option key={sheet.name} value={index}>{sheet.name} ({Math.max(sheet.rows.length - 1, 0)}줄)</option>)}
            </Select></Field>
          </div>
        )}
      </section>

      {rows.length > 0 && (
        <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="import-step2">
          <h2 id="import-step2" className="font-bold text-gray-900">2. 열 짝짓기</h2>
          <p className="text-sm text-gray-600">엑셀의 열마다 하우스매니저의 어떤 항목인지 확인하세요. 자동으로 맞춘 것이 틀렸으면 바꾸고, 필요 없는 열은 "가져오지 않음"으로 두세요.</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-40">
              <Field label="제목 줄"><Select value={String(headerIndex)} onChange={(event) => { const index = Number(event.target.value); setHeaderIndex(index); setMapping(autoMap(rows[index] ?? [])); }}>
                {rows.slice(0, 15).map((row, index) => <option key={index} value={index}>{index + 1}번째 줄{index === findHeaderRow(rows) ? ' (자동)' : ''}</option>)}
              </Select></Field>
            </div>
            {presets.length > 0 && (
              <div className="w-56">
                <Field label="저장한 짝짓기 적용"><Select value="" onChange={(event) => { const preset = presets.find((item) => item.name === event.target.value); if (preset) setMapping(applyPreset(preset, headers)); }}>
                  <option value="">고르세요</option>
                  {presets.map((preset) => <option key={preset.name} value={preset.name}>{preset.name}</option>)}
                </Select></Field>
              </div>
            )}
            {!mapped.has('building') && (
              <div className="w-60">
                <Field label="모든 줄의 건물 이름" required><Input value={defaultBuilding} maxLength={100} placeholder="예: 가온빌딩" onChange={(event) => setDefaultBuilding(event.target.value)}
                  hint="파일에 건물 열이 없을 때 모든 줄을 이 건물로 넣습니다" /></Field>
              </div>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead><tr className="border-b text-left text-gray-600"><th className="py-2 pr-3 font-medium">엑셀 열</th><th className="py-2 pr-3 font-medium">예시 값</th><th className="py-2 pr-3 font-medium">하우스매니저 항목</th></tr></thead>
              <tbody>
                {headers.map((header, column) => (
                  <tr key={column} className="border-b border-gray-100">
                    <td className="py-2 pr-3 font-semibold text-gray-900">{cellText(header) || `(${column + 1}번째 열)`}</td>
                    <td className="max-w-[16rem] truncate py-2 pr-3 text-gray-500">{rows.slice(headerIndex + 1, headerIndex + 4).map((row) => cellText(row[column] ?? null)).filter(Boolean).join(' · ')}</td>
                    <td className="py-2 pr-3">
                      <select aria-label={`${cellText(header)} 열의 항목`} value={mapping[column] ?? ''}
                        className={`w-48 rounded-lg border px-2 py-1.5 text-sm ${mapping[column] ? 'border-blue-300 bg-blue-50 font-semibold text-blue-900' : 'border-gray-300 text-gray-500'}`}
                        onChange={(event) => {
                          const key = event.target.value as FieldKey | '';
                          setMapping((current) => current.map((value, index) => (index === column ? key : value === key && key ? '' : value)));
                        }}>
                        <option value="">가져오지 않음</option>
                        {(['건물·호실', '계약'] as const).map((group) => (
                          <optgroup key={group} label={group}>{IMPORT_FIELDS.filter((field) => field.group === group).map((field) => <option key={field.key} value={field.key}>{field.label}</option>)}</optgroup>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-56"><Field label="이 짝짓기 저장"><Input value={presetName} maxLength={30} placeholder="예: 홈버튼 양식" onChange={(event) => setPresetName(event.target.value)}
              hint="다음에 같은 양식을 올릴 때 바로 적용합니다 (이 브라우저에 저장)" /></Field></div>
            <Button type="button" variant="secondary" disabled={!presetName.trim()} onClick={() => { setPresets(savePreset(presetName.trim(), headers, mapping)); setPresetName(''); }}>저장</Button>
          </div>
          {missing.length > 0 && <p role="alert" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{missing.join('과 ')} 열을 골라 주세요. (건물 열이 없으면 위에 건물 이름을 적으세요)</p>}
        </section>
      )}

      {rows.length > 0 && missing.length === 0 && (
        <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="import-step3">
          <h2 id="import-step3" className="font-bold text-gray-900">3. 미리보기와 검사</h2>
          <div className="grid gap-2 sm:grid-cols-4">
            {[
              ['가져올 줄', `${good.length}줄`, 'text-gray-900'],
              ['오류 (빼고 가져옴)', `${counts.error}줄`, counts.error ? 'text-red-700' : 'text-gray-900'],
              ['새로 만들 건물', `${newBuildings.length}동`, 'text-gray-900'],
              ['등록할 계약', `${contractCount}건`, 'text-gray-900'],
            ].map(([label, value, tone]) => (
              <div key={label} className="rounded-xl bg-gray-50 p-3"><p className="text-xs text-gray-500">{label}</p><p className={`text-lg font-bold ${tone}`}>{value}</p></div>
            ))}
          </div>
          {newBuildings.length > 0 && <p className="text-xs text-gray-600">새 건물: {newBuildings.slice(0, 10).join(', ')}{newBuildings.length > 10 ? ` 외 ${newBuildings.length - 10}동` : ''} · 이름이 같은 건물이 이미 있으면 그 건물에 넣습니다.</p>}
          <div role="group" aria-label="미리보기 거르기" className="flex flex-wrap gap-1.5">
            {([['all', `전체 ${counts.all}`], ['error', `오류 ${counts.error}`], ['warning', `확인 필요 ${counts.warning}`]] as const).map(([value, label]) => (
              <Button key={value} type="button" variant={filter === value ? 'primary' : 'ghost'} aria-pressed={filter === value} className="border !px-3 !py-1.5 text-sm" onClick={() => setFilter(value)}>{label}</Button>
            ))}
          </div>
          <div className="max-h-[28rem] overflow-auto rounded-xl border border-gray-100">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="sticky top-0 bg-gray-50"><tr className="text-left text-gray-600">{['줄', '건물', '호실', '세입자', '보증금 / 월세', '계약 기간', '상태'].map((label) => <th key={label} className="px-2 py-2 font-medium">{label}</th>)}</tr></thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.line} className={`border-t border-gray-100 ${row.errors.length ? 'bg-red-50/60' : ''}`}>
                    <td className="px-2 py-1.5 tabular-nums text-gray-500">{row.line}</td>
                    <td className="px-2 py-1.5">{row.data.building}</td>
                    <td className="px-2 py-1.5">{row.data.room}{row.data.floor !== null ? <span className="text-xs text-gray-400"> · {row.data.floor}층</span> : null}</td>
                    <td className="px-2 py-1.5">{row.data.tenant_name || <span className="text-gray-400">공실</span>}</td>
                    <td className="px-2 py-1.5 tabular-nums">{row.data.tenant_name ? `${formatKRW(row.data.deposit ?? 0)} / ${formatKRW(row.data.monthly_rent ?? 0)}` : ''}</td>
                    <td className="px-2 py-1.5 tabular-nums">{row.data.start_date ? `${formatDate(row.data.start_date)} ~ ${row.data.end_date ? formatDate(row.data.end_date) : '?'}` : ''}</td>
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
          {checked.length > 300 && <p className="text-xs text-gray-500">미리보기는 300줄까지 보여 줍니다. 가져오기는 모든 줄을 처리합니다.</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={busy || !good.length} onClick={() => void runImport()}>{busy ? '가져오는 중…' : `${good.length}줄 가져오기`}</Button>
            <p className="text-xs text-gray-500">한 줄이라도 문제가 생기면 아무것도 들어가지 않습니다. 가져온 뒤 24시간 안에는 되돌릴 수 있습니다.</p>
          </div>
        </section>
      )}

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      </>}
      {result && mode === 'portfolio' && (
        <section role="status" className="flex flex-wrap items-center gap-3 rounded-2xl bg-emerald-50 p-4 text-emerald-900 shadow-sm">
          <CheckCircle2 size={22} aria-hidden="true" />
          <p className="flex-1 text-sm"><strong>가져왔습니다.</strong> 새 건물 {result.buildings}동 · 새 호실 {result.units}개 · 계약 {result.contracts}건{result.reused_buildings ? ` (기존 건물 ${result.reused_buildings}동에 추가)` : ''}</p>
        </section>
      )}

      {batches.length > 0 && (
        <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="import-history">
          <h2 id="import-history" className="font-bold text-gray-900">가져오기 기록</h2>
          <ul className="divide-y divide-gray-100 text-sm">
            {batches.map((batch) => (
              <li key={batch.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-gray-900">{batch.label || '엑셀 가져오기'}</span>
                  <span className="text-xs text-gray-500">{formatDate(todayISO(new Date(batch.created_at)))} · {batch.kind === 'payments'
                    ? `입금 ${batch.summary.receipts ?? 0}건 · ${formatKRW(batch.summary.total ?? 0)}`
                    : `건물 ${batch.summary.buildings ?? 0}동 · 호실 ${batch.summary.units ?? 0}개 · 계약 ${batch.summary.contracts ?? 0}건`}{batch.undone_at ? ' · 되돌림' : ''}</span>
                </span>
                {batch.can_undo && <Button type="button" variant="ghost" className="!px-3 !py-1.5 text-sm" disabled={busy} onClick={() => void undo(batch)}><RotateCcw size={15} aria-hidden="true" /> 되돌리기</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
