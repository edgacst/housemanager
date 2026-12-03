import { useEffect, useState } from 'react';
import { Landmark, Plus, Trash2 } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { Button, Field, Input, Select } from '@/components/forms';
import { supabase } from '@/lib/supabase';
import { formatDate, formatKRW } from '@/lib/format';
import {
  acquisitionCost, fetchAssetRecords, formatWonShort, valuationLabels,
  type AssetRecords, type BuildingLoan, type ValuationKind,
} from '@/lib/assets';
import type { Building } from '@/lib/types';

const digits = (value: string) => value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
const toAmount = (value: string) => Number(digits(value) || 0);
const withCommas = (value: string) => (digits(value) ? Number(digits(value)).toLocaleString('ko-KR') : '');

/** 큰 금액을 쉼표와 함께 입력하고, 아래에 억·만 단위로 읽어 준다. */
function MoneyInput({ value, onChange, placeholder = '0', label }: { value: string; onChange: (value: string) => void; placeholder?: string; label?: string }) {
  const amount = toAmount(value);
  return (
    <div>
      <Input inputMode="numeric" aria-label={label} value={withCommas(value)} placeholder={placeholder} suffix="원"
        onChange={(event) => onChange(digits(event.target.value).slice(0, 15))} />
      {amount >= 10_000 && <p className="mt-1 text-xs text-gray-500">{formatWonShort(amount)}</p>}
    </div>
  );
}

function errorText(error: unknown, fallback: string) {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  // DB 검사 조건에 걸리면 영어 원문 대신 알아볼 수 있는 안내를 보여 준다
  if (code === '23514') return message?.includes('building_loans') ? '대출 정보를 확인해 주세요. 만기일은 대출일 뒤여야 하고, 남은 원금은 대출 원금보다 클 수 없습니다.' : '입력한 값을 확인해 주세요.';
  if (code === '22008' || code === '22007') return '날짜를 확인해 주세요.';
  return error instanceof Error ? error.message : message ?? fallback;
}

/** 날짜 입력 확인: 비어 있거나 1900~2100년 안의 날짜만 받는다 (연도를 잘못 쳐 0027년 등이 되는 경우를 막는다) */
const dateMin = '1900-01-01';
const dateMax = '2100-12-31';
function badDate(value: string) {
  return value !== '' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < dateMin || value > dateMax);
}

export function AssetEditor({ building, onClose, onSaved }: { building: Building; onClose: () => void; onSaved: () => void }) {
  const [records, setRecords] = useState<AssetRecords | null>(null);
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // 취득 정보
  const [acquiredOn, setAcquiredOn] = useState('');
  const [price, setPrice] = useState('');
  const [tax, setTax] = useState('');
  const [brokerage, setBrokerage] = useState('');
  const [other, setOther] = useState('');
  const [memo, setMemo] = useState('');

  // 새 평가액
  const [valuationKind, setValuationKind] = useState<ValuationKind>('market');
  const [valuedOn, setValuedOn] = useState('');
  const [valuationAmount, setValuationAmount] = useState('');

  // 대출 (새로 추가하거나 수정 중인 것)
  const emptyLoan = { id: '', lender: '', principal: '', balance: '', rate: '', started: '', matures: '' };
  const [loan, setLoan] = useState(emptyLoan);

  async function load() {
    try {
      const data = await fetchAssetRecords(building.id);
      setRecords(data);
      const asset = data.assets[0];
      setAcquiredOn(asset?.acquired_on ?? '');
      setPrice(asset?.purchase_price ? String(asset.purchase_price) : '');
      setTax(asset?.acquisition_tax ? String(asset.acquisition_tax) : '');
      setBrokerage(asset?.brokerage_fee ? String(asset.brokerage_fee) : '');
      setOther(asset?.other_costs ? String(asset.other_costs) : '');
      setMemo(asset?.memo ?? '');
    } catch (cause) {
      setLoadError(errorText(cause, '자산 정보를 불러오지 못했습니다.'));
    }
  }

  useEffect(() => { void load(); }, [building.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(task: () => PromiseLike<{ error: unknown }>, done: string) {
    setBusy(true); setError(''); setMessage('');
    try {
      const { error: failure } = await task();
      if (failure) throw failure;
      setMessage(done);
      await load();
      onSaved();
      return true;
    } catch (cause) {
      setError(errorText(cause, '저장하지 못했습니다. 다시 시도해 주세요.'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const cost = toAmount(price) + toAmount(tax) + toAmount(brokerage) + toAmount(other);

  function saveAcquisition() {
    if (badDate(acquiredOn)) { setError('취득일의 연도를 확인해 주세요. (1900~2100년)'); return; }
    void run(() => supabase.from('building_assets').upsert({
      building_id: building.id, acquired_on: acquiredOn || null, purchase_price: toAmount(price), acquisition_tax: toAmount(tax),
      brokerage_fee: toAmount(brokerage), other_costs: toAmount(other), memo: memo.trim().slice(0, 500), updated_at: new Date().toISOString(),
    }), '취득 정보를 저장했습니다.');
  }

  async function addValuation() {
    if (!valuedOn || toAmount(valuationAmount) < 1) { setError('기준일과 금액을 입력해 주세요.'); return; }
    if (badDate(valuedOn)) { setError('기준일의 연도를 확인해 주세요. (1900~2100년)'); return; }
    const ok = await run(() => supabase.from('building_valuations').upsert({
      building_id: building.id, kind: valuationKind, valued_on: valuedOn, amount: toAmount(valuationAmount),
    }, { onConflict: 'building_id,kind,valued_on' }), `${valuationLabels[valuationKind]}를 기록했습니다.`);
    if (ok) { setValuedOn(''); setValuationAmount(''); }
  }

  function deleteValuation(id: string) {
    if (!confirm('이 기록을 지울까요?')) return;
    void run(() => supabase.from('building_valuations').delete().eq('id', id), '기록을 지웠습니다.');
  }

  function editLoan(row: BuildingLoan) {
    setLoan({ id: row.id, lender: row.lender, principal: String(row.principal), balance: String(row.balance), rate: String(row.annual_rate),
      started: row.started_on ?? '', matures: row.matures_on ?? '' });
  }

  async function saveLoan() {
    const principal = toAmount(loan.principal);
    const balance = loan.balance === '' ? principal : toAmount(loan.balance);
    const rate = Number(loan.rate.replace(',', '.'));
    if (!loan.lender.trim() || principal < 1) { setError('대출 기관과 대출 원금을 입력해 주세요.'); return; }
    if (balance > principal) { setError('남은 원금은 대출 원금보다 클 수 없습니다.'); return; }
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) { setError('금리는 0~100 사이 숫자로 입력해 주세요. (예: 4.2)'); return; }
    if (badDate(loan.started) || badDate(loan.matures)) { setError('대출일·만기일의 연도를 확인해 주세요. (1900~2100년)'); return; }
    if (loan.started && loan.matures && loan.matures < loan.started) { setError('만기일은 대출일보다 뒤여야 합니다.'); return; }
    const row = { building_id: building.id, lender: loan.lender.trim().slice(0, 60), principal, balance, annual_rate: rate,
      started_on: loan.started || null, matures_on: loan.matures || null };
    const ok = await run(() => loan.id ? supabase.from('building_loans').update(row).eq('id', loan.id) : supabase.from('building_loans').insert(row),
      loan.id ? '대출 정보를 고쳤습니다.' : '대출을 추가했습니다.');
    if (ok) setLoan(emptyLoan);
  }

  function deleteLoan(id: string) {
    if (!confirm('이 대출 기록을 지울까요?')) return;
    void run(() => supabase.from('building_loans').delete().eq('id', id), '대출 기록을 지웠습니다.');
    if (loan.id === id) setLoan(emptyLoan);
  }

  const valuations = records?.valuations ?? [];
  const loans = records?.loans ?? [];
  const savedCost = acquisitionCost(records?.assets[0]);

  return (
    <Modal open title={`${building.name} 자산 정보`} onClose={() => { if (!busy) onClose(); }}>
      {loadError ? <p role="alert" className="text-sm text-red-700">{loadError}</p> : !records ? (
        <p role="status" className="py-6 text-center text-sm text-gray-600">불러오는 중입니다.</p>
      ) : (
        <div className="space-y-6">
          <p className="flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
            <Landmark aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
            자산 정보는 대표 계정만 보고 고칠 수 있습니다. 팀원에게는 보이지 않습니다.
          </p>

          <section aria-labelledby="asset-acquisition" className="space-y-3">
            <h3 id="asset-acquisition" className="font-bold text-gray-900">취득 정보</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="취득일"><Input type="date" min={dateMin} max={dateMax} value={acquiredOn} onChange={(event) => setAcquiredOn(event.target.value)} /></Field>
              <Field label="매입가"><MoneyInput label="매입가" value={price} onChange={setPrice} /></Field>
              <Field label="취득세 등 세금"><MoneyInput label="취득세 등 세금" value={tax} onChange={setTax} /></Field>
              <Field label="중개수수료"><MoneyInput label="중개수수료" value={brokerage} onChange={setBrokerage} /></Field>
              <Field label="기타 비용 (법무비·수리 등)"><MoneyInput label="기타 비용" value={other} onChange={setOther} /></Field>
              <Field label="메모"><Input value={memo} maxLength={500} onChange={(event) => setMemo(event.target.value)} placeholder="예: 공동명의 50%" /></Field>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-blue-50 px-3 py-2.5 text-sm">
              <span className="text-blue-900">취득원가 <strong className="tabular-nums">{formatKRW(cost)}</strong>{cost >= 10_000 && ` (${formatWonShort(cost)})`}</span>
              <Button type="button" disabled={busy} onClick={saveAcquisition} className="!px-3 !py-2">취득 정보 저장</Button>
            </div>
          </section>

          <section aria-labelledby="asset-valuations" className="space-y-3">
            <h3 id="asset-valuations" className="font-bold text-gray-900">시세 · 공시가격 기록</h3>
            <p className="text-xs text-gray-600">시세가 바뀔 때마다 날짜와 함께 추가하세요. 가장 최근 시세로 순자산을 계산하고, 기록이 쌓이면 연도별 추이를 보여 줍니다. 시세를 넣지 않으면 취득원가로 계산합니다.</p>
            <div className="grid gap-2 sm:grid-cols-[7rem_1fr_1.3fr_auto] sm:items-start">
              <Select aria-label="구분" value={valuationKind} onChange={(event) => setValuationKind(event.target.value as ValuationKind)}>
                <option value="market">시세</option>
                <option value="official">공시가격</option>
              </Select>
              <Input type="date" min={dateMin} max={dateMax} aria-label="기준일" value={valuedOn} onChange={(event) => setValuedOn(event.target.value)} />
              <MoneyInput label="금액" value={valuationAmount} onChange={setValuationAmount} />
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void addValuation()} className="!px-3 !py-2.5"><Plus aria-hidden="true" className="h-4 w-4" /> 추가</Button>
            </div>
            {valuations.length === 0 ? <p className="text-sm text-gray-500">아직 기록이 없습니다.</p> : (
              <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
                {valuations.map((row) => (
                  <li key={row.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span><span className={`mr-2 rounded-full px-2 py-0.5 text-xs font-semibold ${row.kind === 'market' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{valuationLabels[row.kind]}</span>{formatDate(row.valued_on)}</span>
                    <span className="flex items-center gap-2">
                      <strong className="tabular-nums text-gray-900">{formatWonShort(row.amount)}</strong>
                      <button type="button" aria-label={`${formatDate(row.valued_on)} ${valuationLabels[row.kind]} 기록 지우기`} disabled={busy}
                        onClick={() => deleteValuation(row.id)} className="rounded-md p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="asset-loans" className="space-y-3">
            <h3 id="asset-loans" className="font-bold text-gray-900">대출</h3>
            {loans.length > 0 && (
              <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
                {loans.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900">{row.lender} · 연 {row.annual_rate}%</p>
                      <p className="text-xs text-gray-600">남은 원금 {formatWonShort(row.balance)} / 대출 {formatWonShort(row.principal)}{row.matures_on && ` · 만기 ${formatDate(row.matures_on)}`}</p>
                      <p className="text-xs text-gray-600">월 이자 약 {formatKRW(Math.round(row.balance * row.annual_rate / 100 / 12))}</p>
                    </div>
                    <span className="flex gap-1">
                      <Button type="button" variant="ghost" disabled={busy} className="!px-2.5 !py-1 text-xs" onClick={() => editLoan(row)}>수정</Button>
                      <button type="button" aria-label={`${row.lender} 대출 지우기`} disabled={busy} onClick={() => deleteLoan(row.id)}
                        className="rounded-md p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="space-y-3 rounded-xl border border-dashed border-gray-300 p-3">
              <p className="text-sm font-semibold text-gray-800">{loan.id ? '대출 정보 수정' : '대출 추가'}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="대출 기관"><Input value={loan.lender} maxLength={60} placeholder="예: 국민은행" onChange={(event) => setLoan({ ...loan, lender: event.target.value })} /></Field>
                <Field label="연 금리"><Input inputMode="decimal" value={loan.rate} placeholder="예: 4.2" suffix="%" onChange={(event) => setLoan({ ...loan, rate: event.target.value.replace(/[^\d.,]/g, '') })} /></Field>
                <Field label="대출 원금"><MoneyInput label="대출 원금" value={loan.principal} onChange={(value) => setLoan({ ...loan, principal: value })} /></Field>
                <Field label="남은 원금 (비우면 원금과 같음)"><MoneyInput label="남은 원금" value={loan.balance} onChange={(value) => setLoan({ ...loan, balance: value })} /></Field>
                <Field label="대출일"><Input type="date" min={dateMin} max={dateMax} value={loan.started} onChange={(event) => setLoan({ ...loan, started: event.target.value })} /></Field>
                <Field label="만기일"><Input type="date" min={dateMin} max={dateMax} value={loan.matures} onChange={(event) => setLoan({ ...loan, matures: event.target.value })} /></Field>
              </div>
              <div className="flex justify-end gap-2">
                {loan.id && <Button type="button" variant="ghost" disabled={busy} onClick={() => setLoan(emptyLoan)}>취소</Button>}
                <Button type="button" disabled={busy} onClick={() => void saveLoan()} className="!px-3 !py-2">{loan.id ? '수정 저장' : '대출 추가'}</Button>
              </div>
            </div>
          </section>

          {(message || error) && <p role={error ? 'alert' : 'status'} className={`text-sm ${error ? 'text-red-700' : 'text-green-700'}`}>{error || message}</p>}
          {savedCost === 0 && valuations.length === 0 && <p className="text-xs text-gray-500">취득 정보나 시세를 하나라도 넣으면 대시보드의 자산 현황에 나타납니다.</p>}
          <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={onClose}>닫기</Button>
        </div>
      )}
    </Modal>
  );
}
