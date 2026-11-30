import { useState, type ReactNode } from 'react';
import { ExpensesSection } from '@/components/ExpensesSection';
import { Field, Input, Select } from '@/components/forms';
import { useMonthlyExpenses } from '@/lib/useMonthlyExpenses';
import type { Building, Unit } from '@/lib/types';

interface ExpensesPageProps {
  today: string;
  buildings: Building[];
  units: Unit[];
  backAction: ReactNode;
  repairOnly?: boolean;
}

export function ExpensesPage({ today, buildings, units, backAction, repairOnly = false }: ExpensesPageProps) {
  const currentMonth = today.slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState('');
  const [buildingId, setBuildingId] = useState('');
  const month = selectedMonth || currentMonth;
  const { expenses, reloadExpenses } = useMonthlyExpenses(month);

  function changeMonth(value: string) {
    if (value && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value < '0001-01' || value > currentMonth)) return;
    setSelectedMonth(value === currentMonth ? '' : value);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h1 className="text-2xl font-bold text-gray-900">{repairOnly ? '수리비 지출' : '지출 내역'}</h1>
        {backAction}
      </div>
      <div data-tone={repairOnly ? 'orange' : 'pink'} className="tinted-card grid grid-cols-2 gap-3 rounded-2xl p-4 shadow-sm">
        <Field label="지출 월">
          <Input type="month" className="min-w-0" value={month} max={currentMonth} onChange={(event) => changeMonth(event.target.value)} />
        </Field>
        <Field label="건물">
          <Select className="![appearance:auto]" value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">전체 건물</option>
            {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
          </Select>
        </Field>
      </div>
      <ExpensesSection key={month} month={month} today={today} buildingId={buildingId} buildings={buildings} units={units}
        category={repairOnly ? 'repair' : undefined} expenses={expenses} reloadExpenses={reloadExpenses} />
    </div>
  );
}
