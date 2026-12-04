import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Camera, CheckCircle2, Gauge, ImageIcon, Network, Trash2 } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/forms';
import { fetchOwnerPlanUsage } from '@/lib/accountPlan';
import { FEE_KIND_LABELS } from '@/lib/feeNotices';
import {
  deleteMeterReading, fetchMeterSheet, meterPhotoUrl, parseMeterValue, saveMeterReading,
  type MeterItem, type MeterSheet, type MeterUnit,
} from '@/lib/meterReadings';
import { useTeamAccess } from '@/lib/teamAccess';
import { statusText } from '@/lib/statusTones';
import type { Building } from '@/lib/types';

const number = (value: number | null | undefined) => (value === null || value === undefined ? '' : value.toLocaleString('ko-KR', { maximumFractionDigits: 2 }));
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '');
const monthOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

/** 휴대폰 검침 (엔터프라이즈): 호실을 돌며 검침값을 입력하면 바로 저장되고, 관리비 고지서 일괄 발행에 자동으로 채워진다. */
export function MeterReadingPage({ buildings, backAction, onEditFeeItems }: { buildings: Building[]; backAction: ReactNode; onEditFeeItems?: (buildingId: string) => void }) {
  const { can } = useTeamAccess();
  const [enterprise, setEnterprise] = useState<boolean | null>(null);
  const [buildingId, setBuildingId] = useState(buildings[0]?.id ?? '');
  const [month, setMonth] = useState(monthOf(new Date()));
  const [itemId, setItemId] = useState('');
  const [sheet, setSheet] = useState<MeterSheet | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetchOwnerPlanUsage().then((plan) => { if (active) setEnterprise(plan.plan === 'enterprise'); }).catch(() => { if (active) setEnterprise(true); });
    return () => { active = false; };
  }, []);

  const load = useCallback(async () => {
    if (!buildingId) return;
    setError('');
    setSheet(null);
    try {
      const next = await fetchMeterSheet(buildingId, month);
      setSheet(next);
      setItemId((current) => (next.items.some((item) => item.id === current) ? current : next.items[0]?.id ?? ''));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '검침표를 불러오지 못했습니다.');
    }
  }, [buildingId, month]);
  useEffect(() => { if (enterprise) void load(); }, [enterprise, load]);

  const item = sheet?.items.find((entry) => entry.id === itemId);
  const done = sheet && item ? sheet.units.filter((unit) => unit.readings[item.id]?.current != null).length : 0;

  function updateUnit(unitId: string, patch: Partial<MeterUnit['readings'][string]>) {
    setSheet((current) => current && ({
      ...current,
      units: current.units.map((unit) => unit.id !== unitId ? unit : {
        ...unit, readings: { ...unit.readings, [itemId]: { ...unit.readings[itemId], ...patch } },
      }),
    }));
  }

  return (
    <div className="space-y-4">
      {backAction}
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><Gauge className="h-6 w-6" aria-hidden="true" /> 휴대폰 검침</h1>
        <p className="mt-1 text-sm text-gray-600">호실을 돌며 계량기 숫자를 입력하면 바로 저장됩니다. 계량기 사진도 함께 남길 수 있고, 저장한 값은 관리비 고지서 일괄 발행에 자동으로 채워집니다.</p>
      </div>

      {enterprise === null && <p role="status" className="text-sm text-gray-500">요금제 정보를 확인하는 중…</p>}
      {enterprise === false && (
        <section data-tone="violet" className="tinted-card flex flex-wrap items-start gap-3 rounded-2xl p-4 shadow-sm">
          <span className="tint-icon grid size-10 shrink-0 place-items-center rounded-xl"><Network size={19} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="font-bold text-gray-900">휴대폰 검침 <span className="ml-1 rounded-md bg-violet-700 px-1.5 py-0.5 align-middle text-xs font-bold text-white">엔터프라이즈</span></h2>
            <p className="mt-1 break-keep text-sm text-gray-600">호실별 전기·수도·가스 검침값과 계량기 사진을 휴대폰으로 바로 저장하고, 고지서 금액 계산에 자동으로 반영하는 엔터프라이즈 요금제 기능입니다. 지금은 관리비 고지서 화면에서 검침값을 직접 입력할 수 있습니다.</p>
          </div>
          <a href="/pricing#plan-enterprise" className="inline-flex min-h-10 items-center rounded-lg bg-violet-700 px-4 text-sm font-bold text-white hover:bg-violet-800">도입 문의하기</a>
        </section>
      )}

      {enterprise && <>
        <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-2">
          <Field label="건물">
            <Select value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
              {buildings.length === 0 && <option value="">등록된 건물이 없습니다</option>}
              {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
            </Select>
          </Field>
          <Field label="검침 월">
            <Input type="month" value={month} onChange={(event) => event.target.value && setMonth(event.target.value)} />
          </Field>
          {sheet && sheet.items.length > 1 && (
            <div role="group" aria-label="검침 항목" className="flex flex-wrap gap-1.5 sm:col-span-2">
              {sheet.items.map((entry) => (
                <Button key={entry.id} type="button" variant={entry.id === itemId ? 'primary' : 'secondary'} aria-pressed={entry.id === itemId}
                  onClick={() => setItemId(entry.id)}>{entry.label}{entry.unit && ` (${entry.unit})`}</Button>
              ))}
            </div>
          )}
        </div>

        {error && <p role="alert" className="text-sm text-red-700">{error} <button type="button" className="underline" onClick={() => void load()}>다시 시도</button></p>}
        {!error && !sheet && buildingId && <p role="status" className="text-sm text-gray-500">검침표를 불러오는 중…</p>}
        {sheet && sheet.items.length === 0 && (() => {
          const feeItems = buildings.find((building) => building.id === buildingId)?.fee_items ?? [];
          return (
            <div className="space-y-2 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">
              <p>검침은 관리비 항목표에서 배분 방식이 <strong>사용량 배분</strong>인 항목(전기·수도·가스 등)만 입력할 수 있습니다.</p>
              {feeItems.length > 0 ? <>
                <p>이 건물의 항목은 모두 다른 방식이라 검침할 항목이 없습니다.</p>
                <ul className="flex flex-wrap gap-1.5">
                  {feeItems.map((entry) => (
                    <li key={entry.id} className="rounded-full bg-white px-2.5 py-1 text-xs ring-1 ring-amber-200">
                      <b>{entry.label}</b> · {FEE_KIND_LABELS[entry.kind]}
                    </li>
                  ))}
                </ul>
                <p>호실마다 계량기가 있는 항목(예: 자가전기료)은 항목표 편집에서 배분 방식을 <strong>사용량 배분</strong>으로 바꾸고 단위(kWh·㎥)를 적어 주세요. 계량기가 없는 공용 요금은 지금처럼 면적·균등 배분이 맞습니다.</p>
              </> : <p>이 건물에는 아직 관리비 항목표가 없습니다. 항목표에서 사용량 배분 항목을 먼저 추가해 주세요.</p>}
              {onEditFeeItems && <Button type="button" variant="secondary" onClick={() => onEditFeeItems(buildingId)}>관리비 항목표 편집하러 가기</Button>}
            </div>
          );
        })()}
        {sheet && item && (
          <section aria-labelledby="meter-list-title" className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 id="meter-list-title" className="font-bold text-gray-900">{item.label} 검침{item.unit && ` (${item.unit})`}</h2>
              <p role="status" className="text-sm font-semibold text-gray-700">{done} / {sheet.units.length}호실 완료</p>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
              <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${sheet.units.length ? (done / sheet.units.length) * 100 : 0}%` }} />
            </div>
            <ul className="space-y-2">
              {sheet.units.map((unit, index) => (
                <MeterRow key={`${unit.id}-${item.id}-${month}`} unit={unit} item={item} month={month} index={index}
                  canEdit={can('payments')} onSaved={(patch) => updateUnit(unit.id, patch)} />
              ))}
            </ul>
          </section>
        )}
      </>}
    </div>
  );
}

function MeterRow({ unit, item, month, index, canEdit, onSaved }: {
  unit: MeterUnit; item: MeterItem; month: string; index: number; canEdit: boolean;
  onSaved: (patch: Partial<MeterUnit['readings'][string]>) => void;
}) {
  const reading = unit.readings[item.id] ?? { current: null, read_at: null, has_photo: false, previous: null, previous_month: null };
  const [value, setValue] = useState(number(reading.current).replace(/,/g, ''));
  const [state, setState] = useState<{ kind: 'idle' | 'saving' | 'saved' | 'error'; text?: string }>({ kind: reading.current == null ? 'idle' : 'saved' });
  const camera = useRef<HTMLInputElement>(null);
  const parsed = parseMeterValue(value);
  const usage = parsed !== null && reading.previous !== null ? Math.round((parsed - reading.previous) * 100) / 100 : null;

  async function save(photo?: File) {
    if (!canEdit) return;
    if (parsed === null) {
      if (value.trim() || photo) setState({ kind: 'error', text: '검침값을 숫자로 입력해 주세요 (소수점 둘째 자리까지).' });
      return;
    }
    if (!photo && parsed === reading.current) return;
    setState({ kind: 'saving' });
    try {
      const saved = await saveMeterReading({ unitId: unit.id, itemId: item.id, month, reading: parsed, photo });
      onSaved(saved);
      setState({ kind: 'saved' });
    } catch (saveError) {
      setState({ kind: 'error', text: saveError instanceof Error ? saveError.message : '저장하지 못했습니다.' });
    }
  }

  async function remove() {
    if (!confirm(`${unit.room_number}호 ${item.label} 검침값을 지울까요?`)) return;
    try {
      await deleteMeterReading(unit.id, item.id, month);
      setValue('');
      onSaved({ current: null, read_at: null, has_photo: false });
      setState({ kind: 'idle' });
    } catch (removeError) {
      setState({ kind: 'error', text: removeError instanceof Error ? removeError.message : '지우지 못했습니다.' });
    }
  }

  async function openPhoto() {
    const popup = window.open('', '_blank');
    try {
      const url = await meterPhotoUrl(unit.id, item.id, month);
      if (popup) popup.location.href = url; else window.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (photoError) {
      popup?.close();
      setState({ kind: 'error', text: photoError instanceof Error ? photoError.message : '사진을 열지 못했습니다.' });
    }
  }

  const inputId = `meter-${index}`;
  return (
    <li className={`rounded-2xl border bg-white p-3 shadow-sm ${reading.current != null ? 'border-emerald-200' : 'border-gray-200'}`}>
      <div className="flex items-start justify-between gap-2">
        <label htmlFor={inputId} className="min-w-0">
          <span className="block text-lg font-extrabold text-gray-900">{unit.room_number}호</span>
          <span className="block truncate text-xs text-gray-500">{unit.tenant_name ?? <span className={statusText('vacant')}>공실</span>}{reading.previous !== null && ` · 지난 검침 ${number(reading.previous)}${item.unit} (${reading.previous_month})`}</span>
        </label>
        {state.kind === 'saved' && reading.read_at && (
          <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-emerald-700"><CheckCircle2 size={14} aria-hidden="true" /> {time(reading.read_at)} 저장</span>
        )}
        {state.kind === 'saving' && <span className="shrink-0 text-xs text-gray-500">저장 중…</span>}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <input id={inputId} inputMode="decimal" enterKeyHint="next" autoComplete="off" disabled={!canEdit || state.kind === 'saving'}
          className="h-12 min-w-0 flex-1 rounded-xl border border-gray-300 px-3 text-right text-xl font-bold tabular-nums focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-gray-50"
          placeholder="검침값" value={value} onChange={(event) => { setValue(event.target.value); if (state.kind === 'error') setState({ kind: 'idle' }); }}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            const next = document.getElementById(`meter-${index + 1}`);
            if (next) next.focus(); else event.currentTarget.blur();
          }} />
        <span className="w-10 shrink-0 text-sm text-gray-500">{item.unit}</span>
        {canEdit && <>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden"
            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void save(file); }} />
          <Button type="button" variant="secondary" className="!h-12 !px-3" aria-label={`${unit.room_number}호 계량기 사진 찍기`} disabled={state.kind === 'saving'}
            onClick={() => (parsed === null ? setState({ kind: 'error', text: '검침값을 먼저 입력한 뒤 사진을 찍어 주세요.' }) : camera.current?.click())}>
            <Camera size={18} aria-hidden="true" />
          </Button>
        </>}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {usage !== null && (usage < 0
          ? <span className="font-semibold text-red-700">지난 검침보다 {number(-usage)} 작습니다. 숫자를 다시 확인하세요 (계량기 교체라면 그대로 저장).</span>
          : <span className="text-gray-600">사용량 <strong className="text-gray-900">{number(usage)}{item.unit}</strong></span>)}
        {reading.has_photo && <button type="button" className="inline-flex items-center gap-1 font-semibold text-blue-700 underline" onClick={() => void openPhoto()}><ImageIcon size={13} aria-hidden="true" /> 사진 보기</button>}
        {canEdit && reading.current != null && <button type="button" className="inline-flex items-center gap-1 text-gray-500 hover:text-red-700" onClick={() => void remove()}><Trash2 size={13} aria-hidden="true" /> 지우기</button>}
        {state.kind === 'error' && <span role="alert" className="font-semibold text-red-700">{state.text}</span>}
      </div>
    </li>
  );
}
