import { useState, type FormEvent } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { expenseCategoryLabels, expenseSummary, parseExpenseAmount } from '@/lib/expenses';
import { formatBuildingRoom, formatDate, formatKRW } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import type { Building, Expense, ExpenseCategory, Unit } from '@/lib/types';
import { useTeamAccess } from '@/lib/teamAccess';
import { ExpenseFiles } from '@/components/Attachments';
import { EXPENSE_FILE_LIMIT, checkFiles, expenseFiles } from '@/lib/attachments';

interface ExpensesSectionProps {
  month: string;
  today: string;
  buildingId: string;
  buildings: Building[];
  units: Unit[];
  receivedTotal?: number | null;
  category?: ExpenseCategory;
  expenses: Expense[] | null | undefined;
  reloadExpenses: () => void;
}

export function ExpensesSection({ month, today, buildingId, buildings, units, receivedTotal = null, category, expenses, reloadExpenses }: ExpensesSectionProps) {
  const [target, setTarget] = useState<Expense | 'new' | null>(null);
  const [message, setMessage] = useState('');
  const canWrite = useTeamAccess().can('expenses');

  const visibleExpenses = category ? expenses?.filter((expense) => expense.category === category) : expenses;
  const { rows, total } = expenseSummary(visibleExpenses ?? [], buildingId);
  const net = receivedTotal === null ? null : receivedTotal - total;
  const buildingNames = new Map(buildings.map((building) => [building.id, building.name]));
  const roomNumbers = new Map(units.map((unit) => [unit.id, unit.room_number]));

  function onChanged(text: string) {
    setTarget(null);
    setMessage(text);
    reloadExpenses();
  }

  return (
    <section data-tone={category === 'repair' ? 'orange' : 'pink'} className="tinted-card overflow-hidden rounded-2xl shadow-sm" aria-labelledby="expenses-title">
      <div className="tint-divider flex flex-wrap items-center justify-between gap-3 border-b px-4 py-4">
        <div>
          <h2 id="expenses-title" className="font-bold text-gray-900">{category ? `월별 ${expenseCategoryLabels[category]}` : '월별 지출'}</h2>
          <p className="mt-1 text-xs text-gray-500">실제 지출일 기준</p>
        </div>
        {canWrite && <Button
          variant="secondary"
          className="!px-3 !py-2 text-sm"
          onClick={() => { setMessage(''); setTarget('new'); }}
          disabled={!expenses || buildings.length === 0}
        >
          <Plus className="h-4 w-4" />지출 등록
        </Button>}
      </div>

      {message && <p role="status" className="px-4 pt-3 text-sm text-green-700">{message}</p>}

      {expenses === undefined ? (
        <p role="status" className="p-6 text-center text-sm text-gray-500">지출을 불러오는 중입니다.</p>
      ) : expenses === null ? (
        <div className="p-6 text-center">
          <p role="alert" className="text-sm text-red-700">지출 내역을 불러오지 못했습니다.</p>
          <Button className="mt-2 text-sm" variant="secondary" onClick={reloadExpenses}>지출 다시 시도</Button>
        </div>
      ) : (
        <>
          <dl className="grid gap-3 bg-white/55 px-4 py-3 sm:grid-cols-2">
            <div>
              <dt className="text-sm font-medium text-gray-700">지출 합계 <span className="text-xs text-gray-500">· {rows.length}건</span></dt>
              <dd className="mt-0.5 text-lg font-bold text-gray-900">{formatKRW(total)}</dd>
            </div>
            {net !== null && (
              <div>
                <dt className="text-sm font-medium text-gray-700">순수익 <span className="text-xs text-gray-500">· 실제 수납액 − 지출</span></dt>
                <dd className={`mt-0.5 text-lg font-bold ${net < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{formatKRW(net)}</dd>
              </div>
            )}
          </dl>
          {rows.length === 0 ? (
            <p className="p-6 text-center text-sm text-gray-500">
              {buildings.length === 0 ? '건물을 먼저 등록한 뒤 지출을 추가할 수 있습니다.' : '선택한 월과 건물의 지출 기록이 없습니다.'}
            </p>
          ) : (
            <ul className="divide-y divide-slate-200/70">
              {rows.map((expense) => (
                <li key={expense.id} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900">{expenseCategoryLabels[expense.category]}</p>
                    <p className="mt-0.5 break-words text-xs text-gray-600">
                      {formatDate(expense.expense_date)} · {formatBuildingRoom(buildingNames.get(expense.building_id), roomNumbers.get(expense.unit_id ?? ''))}
                    </p>
                    {expense.memo && <p className="mt-1 break-words text-sm text-gray-700">{expense.memo}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-sm font-semibold tabular-nums">{formatKRW(expense.amount)}</span>
                    {canWrite && <Button
                      variant="ghost"
                      className="!p-2"
                      aria-label={`${expenseCategoryLabels[expense.category]} ${formatDate(expense.expense_date)} 수정`}
                      onClick={() => { setMessage(''); setTarget(expense); }}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {target && (
        <ExpenseForm
          existing={target === 'new' ? null : target}
          initialBuildingId={buildingId || buildings[0]?.id || ''}
          initialDate={month === today.slice(0, 7) ? today : ''}
          today={today}
          buildings={buildings}
          units={units}
          onClose={() => setTarget(null)}
          onChanged={onChanged}
        />
      )}
    </section>
  );
}

interface ExpenseFormProps {
  existing: Expense | null;
  initialBuildingId: string;
  initialDate: string;
  today: string;
  buildings: Building[];
  units: Unit[];
  onClose: () => void;
  onChanged: (message: string) => void;
}

function ExpenseForm({ existing, initialBuildingId, initialDate, today, buildings, units, onClose, onChanged }: ExpenseFormProps) {
  const [date, setDate] = useState(existing?.expense_date ?? initialDate);
  const [buildingId, setBuildingId] = useState(existing?.building_id ?? initialBuildingId);
  const [unitId, setUnitId] = useState(existing?.unit_id ?? '');
  const [category, setCategory] = useState<ExpenseCategory>(existing?.category ?? 'repair');
  const [amount, setAmount] = useState(existing ? String(existing.amount) : '');
  const [memo, setMemo] = useState(existing?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const buildingUnits = units.filter((unit) => unit.building_id === buildingId);

  const [pendingFiles, setPendingFiles] = useState<File[]>([]);

  async function saveExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const value = parseExpenseAmount(amount);
    if (value === null) {
      setError('지출 금액을 1원 이상, 1조 원 미만의 정수로 입력해 주세요.');
      return;
    }
    if (!date || date > today || !buildings.some((building) => building.id === buildingId)) {
      setError('건물과 오늘 또는 이전의 지출일을 선택해 주세요.');
      return;
    }
    if (unitId && !buildingUnits.some((unit) => unit.id === unitId)) {
      setError('선택한 건물의 호실을 다시 선택해 주세요.');
      return;
    }
    const fileProblem = existing ? '' : checkFiles(pendingFiles, EXPENSE_FILE_LIMIT);
    if (fileProblem) {
      setError(fileProblem);
      return;
    }
    setBusy(true);
    setError('');
    const values = { building_id: buildingId, unit_id: unitId || null, expense_date: date, category, amount: value, memo: memo.trim() };
    const query = existing ? supabase.from('expenses').update(values).eq('id', existing.id) : supabase.from('expenses').insert(values);
    const { data } = await query.select('id').maybeSingle();
    if (!data) {
      setBusy(false);
      setError('지출을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      return;
    }
    let fileNote = '';
    for (const file of existing ? [] : pendingFiles) {
      try { await expenseFiles.upload(data.id, file); }
      catch { fileNote = ' 증빙 파일 일부를 올리지 못했습니다. 지출을 다시 열어 추가해 주세요.'; break; }
    }
    setBusy(false);
    onChanged(`${date.slice(0, 7).replace('-', '년 ')}월 지출을 저장했습니다.${fileNote}`);
  }

  async function deleteExpense() {
    if (!existing || busy || !window.confirm('이 지출 기록을 삭제할까요?')) return;
    setBusy(true);
    setError('');
    const { data } = await supabase.from('expenses').delete().eq('id', existing.id).select('id').maybeSingle();
    setBusy(false);
    if (!data) {
      setError('지출을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      return;
    }
    onChanged('지출 기록을 삭제했습니다.');
  }

  return (
    <Modal open title={existing ? '지출 수정' : '지출 등록'} onClose={() => { if (!busy) onClose(); }}>
      <form className="space-y-4" onSubmit={saveExpense}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="건물" required>
            <Select name="building_id" required value={buildingId} hint="지출이 생긴 건물을 고르세요" onChange={(event) => {
              setBuildingId(event.target.value);
              setUnitId('');
            }}>
              {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
            </Select>
          </Field>
          <Field label="호실">
            <Select name="unit_id" value={unitId} onChange={(event) => setUnitId(event.target.value)} hint="특정 호실의 수리비면 호실을 고르세요. 건물 공용 지출이면 비워 둡니다">
              <option value="">건물 공용 / 호실 미지정</option>
              {buildingUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.room_number}</option>)}
            </Select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="지출일" required>
            <Input type="date" required max={today} value={date} onChange={(event) => setDate(event.target.value)} hint="실제로 돈을 낸 날을 고르세요. 정산 보고서에 이 날짜로 집계됩니다" />
          </Field>
          <Field label="분류" required>
            <Select required value={category} onChange={(event) => setCategory(event.target.value as ExpenseCategory)} hint="수리비, 관리비용, 세금 등 지출 종류를 고르세요. 연간 보고서에서 분류별로 합산됩니다">
              {Object.entries(expenseCategoryLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="지출 금액" required>
          <Input required suffix="원" inputMode="numeric" maxLength={15} value={amount} hint="실제로 지출한 금액을 원 단위로 입력하세요"
            onChange={(event) => setAmount(event.target.value)} placeholder="예: 120,000" />
        </Field>
        <Field label="메모">
          <Textarea rows={2} maxLength={500} value={memo} onChange={(event) => setMemo(event.target.value)} placeholder="예: 201호 보일러 수리" hint="지출 내용이나 거래처를 적으세요. 증빙을 찾을 때 도움이 됩니다" />
        </Field>
        {existing ? <ExpenseFiles expenseId={existing.id} canWrite /> : (
          <Field label={`증빙 파일 (선택 · ${EXPENSE_FILE_LIMIT.label})`}>
            <Input type="file" multiple accept={EXPENSE_FILE_LIMIT.accept} disabled={busy}
              hint="영수증, 세금계산서, 견적서 사진이나 PDF를 함께 올려 두면 세금 신고 때 찾기 쉽습니다"
              onChange={(event) => { setError(''); setPendingFiles(Array.from(event.target.files ?? [])); }} />
          </Field>
        )}
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          {existing && <Button variant="danger" type="button" className="mr-auto" disabled={busy} onClick={deleteExpense}>삭제</Button>}
          <Button variant="ghost" type="button" disabled={busy} onClick={onClose}>취소</Button>
          <Button type="submit" disabled={busy}>{busy ? '처리 중...' : '저장'}</Button>
        </div>
      </form>
    </Modal>
  );
}
