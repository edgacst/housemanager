import { useState } from 'react';
import { Building2, ChevronRight, DoorOpen, Plus, Trash2 } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { BuildingStaff } from '@/components/BuildingStaff';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { buildingTypeLabel, BUILDING_TYPES, type Building, type BuildingType, type Unit } from '@/lib/types';
import { supabase } from '@/lib/supabase';
import { formatKRW } from '@/lib/format';
import { contractPhase, contractTermsAt } from '@/lib/contracts';
import type { Contract } from '@/lib/types';

interface BuildingsPageProps {
  buildings: Building[];
  units: Unit[];
  contracts: Contract[];
  today: string;
  reload: () => Promise<void>;
}

export function BuildingsPage({ buildings, units, contracts, today, reload }: BuildingsPageProps) {
  const [buildingModal, setBuildingModal] = useState<Building | 'new' | 'created' | null>(null);
  const [unitModal, setUnitModal] = useState<'new' | 'created' | null>(null);
  const [viewBuilding, setViewBuilding] = useState<Building | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const activeContractByUnit = new Map<string, Contract>();
  contracts
    .filter((c) => contractPhase(c, today) === 'current')
    .forEach((c) => {
      const { monthly_rent, maintenance_fee } = contractTermsAt(c, today);
      activeContractByUnit.set(c.unit_id, { ...c, monthly_rent, maintenance_fee });
    });

  async function deleteBuilding(id: string) {
    if (!confirm('이 건물의 호실·계약과 연결된 납부·정산·수리 내역 및 계약서 파일이 모두 삭제됩니다. 계속할까요?')) return;
    setBusy(true);
    setDeleteError(null);
    const { data, error } = await supabase.from('buildings').delete().eq('id', id).select('id').maybeSingle();
    setBusy(false);
    if (!data) {
      setDeleteError(error?.code === '23503'
        ? '이 건물에 연결된 지출 기록이 있어 삭제할 수 없습니다.'
        : error?.message ?? '삭제할 건물을 찾을 수 없습니다.');
      return;
    }
    setViewBuilding(null);
    await reload();
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <h1 className="text-2xl font-bold text-gray-900">건물 관리</h1>
        <Button onClick={() => setBuildingModal('new')} className="!px-3 !py-2">
          <Plus className="h-4 w-4" />
          건물 등록
        </Button>
      </div>

      {buildings.length === 0 ? (
        <div data-tone="blue" className="tinted-card rounded-2xl p-10 text-center shadow-sm">
          <Building2 className="mx-auto h-10 w-10 text-gray-300" />
          <p className="mt-3 text-sm text-gray-500">등록된 건물이 없습니다.</p>
          <p className="text-xs text-gray-400">먼저 건물을 등록하고 호실을 추가하세요.</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {buildings.map((b) => {
            const buildingUnits = units.filter((u) => u.building_id === b.id);
            const occupied = buildingUnits.filter((u) => activeContractByUnit.has(u.id)).length;
            return (
              <button
                key={b.id}
                onClick={() => { setDeleteError(null); setViewBuilding(b); }}
                data-tone="blue"
                className="tinted-card rounded-2xl p-4 text-left shadow-sm transition hover:shadow-md focus-visible:outline-blue-600"
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="tint-icon flex h-10 w-10 items-center justify-center rounded-xl">
                      <Building2 className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="font-bold text-gray-900">{b.name}</p>
                      <p className="text-xs text-gray-600">{buildingTypeLabel(b.building_type)}</p>
                    </div>
                  </div>
                  <ChevronRight className="tint-accent h-5 w-5" />
                </div>
                {b.address && <p className="mt-2 truncate text-xs text-gray-500">{b.address}</p>}
                <div className="mt-3 flex gap-2">
                  <span className="rounded-full bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-600">
                    호실 {buildingUnits.length}
                  </span>
                  <span className="rounded-full bg-green-50 px-2.5 py-1 text-xs font-medium text-green-700">
                    임대중 {occupied}
                  </span>
                  <span className="rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-500">
                    공실 {buildingUnits.length - occupied}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* 건물 상세 보기 */}
      <Modal
        open={!!viewBuilding && !unitModal}
        title={viewBuilding?.name ?? ''}
        onClose={() => setViewBuilding(null)}
      >
        {viewBuilding && (
          <BuildingDetail
            building={viewBuilding}
            units={units.filter((u) => u.building_id === viewBuilding.id)}
            activeContractByUnit={activeContractByUnit}
            onAddUnit={() => setUnitModal('new')}
            onEdit={() => {
              setBuildingModal(viewBuilding);
              setViewBuilding(null);
            }}
            onDelete={() => deleteBuilding(viewBuilding.id)}
            busy={busy}
            deleteError={deleteError}
          />
        )}
      </Modal>

      {/* 건물 등록/수정 */}
      {buildingModal === 'created' ? (
        <AddAnotherModal item="건물" onContinue={() => setBuildingModal('new')} onClose={() => setBuildingModal(null)} />
      ) : buildingModal && (
        <BuildingForm
          existing={buildingModal === 'new' ? null : buildingModal}
          onClose={() => setBuildingModal(null)}
          onSaved={async () => {
            setBuildingModal(buildingModal === 'new' ? 'created' : null);
            await reload();
          }}
        />
      )}

      {/* 호실 등록 */}
      {viewBuilding && unitModal === 'created' && (
        <AddAnotherModal item="호실" onContinue={() => setUnitModal('new')} onClose={() => setUnitModal(null)} />
      )}
      {viewBuilding && unitModal === 'new' && (
        <UnitForm
          building={viewBuilding}
          existingUnitIds={new Set(units.map((u) => `${u.building_id}:${u.room_number}`))}
          onClose={() => setUnitModal(null)}
          onSaved={async () => {
            setUnitModal('created');
            await reload();
          }}
        />
      )}
    </div>
  );
}

function AddAnotherModal({ item, onContinue, onClose }: { item: '건물' | '호실'; onContinue: () => void; onClose: () => void }) {
  return (
    <Modal open title={`${item} 등록 완료`} onClose={onClose}>
      <p className="text-sm text-gray-700">{item}을 더 추가할까요?</p>
      <div className="mt-5 flex gap-2">
        <Button variant="ghost" className="flex-1" onClick={onClose}>아니오</Button>
        <Button className="flex-1" autoFocus onClick={onContinue}>예</Button>
      </div>
    </Modal>
  );
}

function BuildingDetail({
  building,
  units,
  activeContractByUnit,
  onAddUnit,
  onEdit,
  onDelete,
  busy,
  deleteError,
}: {
  building: Building;
  units: Unit[];
  activeContractByUnit: Map<string, Contract>;
  onAddUnit: () => void;
  onEdit: () => void;
  onDelete: () => void;
  busy: boolean;
  deleteError: string | null;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-gray-50 p-4 text-sm">
        <p className="text-gray-600">{buildingTypeLabel(building.building_type)}</p>
        {building.address && <p className="mt-1 text-gray-600">{building.address}</p>}
        {building.memo && <p className="mt-1 text-gray-400">{building.memo}</p>}
      </div>

      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-gray-900">호실 목록 ({units.length})</h3>
        <Button variant="secondary" onClick={onAddUnit} className="!px-3 !py-1.5 !text-xs">
          <Plus className="h-3.5 w-3.5" />
          호실 추가
        </Button>
      </div>

      {units.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-400">등록된 호실이 없습니다</p>
      ) : (
        <ul className="space-y-2">
          {units.map((u) => {
            const contract = activeContractByUnit.get(u.id);
            return (
              <li key={u.id} className="flex items-center gap-3 rounded-xl border border-gray-100 p-3">
                <DoorOpen className={`h-5 w-5 ${contract ? 'text-green-500' : 'text-gray-300'}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-gray-900">{u.room_number}호</p>
                  <p className="text-xs text-gray-400">
                    {contract
                      ? `${contract.tenant_name} · 월 ${formatKRW(contract.monthly_rent + contract.maintenance_fee)}`
                      : u.floor != null
                        ? `${u.floor}층`
                        : '공실'}
                  </p>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${contract ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-500'}`}>
                  {contract ? '임대중' : '공실'}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {deleteError && <p role="alert" className="text-sm text-red-600">{deleteError}</p>}
      <BuildingStaff key={building.id} buildingId={building.id} />
      <div className="flex gap-2 border-t border-gray-100 pt-4">
        <Button variant="ghost" onClick={onEdit} className="flex-1">
          건물 정보 수정
        </Button>
        <Button variant="danger" onClick={onDelete} disabled={busy}>
          <Trash2 className="h-4 w-4" />
          삭제
        </Button>
      </div>
    </div>
  );
}

function BuildingForm({
  existing,
  onClose,
  onSaved,
}: {
  existing: Building | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(existing?.name ?? '');
  const [address, setAddress] = useState(existing?.address ?? '');
  const [type, setType] = useState<BuildingType>(existing?.building_type ?? 'oneroom');
  const [memo, setMemo] = useState(existing?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (!name.trim()) {
      setError('건물명을 입력해 주세요.');
      return;
    }
    setBusy(true);
    setError(null);
    const values = { name: name.trim(), address: address.trim(), building_type: type, memo: memo.trim() };
    const { error: err } = existing
      ? await supabase.from('buildings').update(values).eq('id', existing.id)
      : await supabase.from('buildings').insert(values);
    setBusy(false);
    if (err) {
      setError(err.message);
      return;
    }
    await onSaved();
  }

  return (
    <Modal open title={existing ? '건물 정보 수정' : '건물 등록'} onClose={() => { if (!busy) onClose(); }}>
      <div className="space-y-4">
        <Field label="건물명" required>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 역삼 자이빌딩" />
        </Field>
        <Field label="주소">
          <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="예: 서울 강남구 역삼로 123" />
        </Field>
        <Field label="건물 유형">
          <Select value={type} onChange={(e) => setType(e.target.value as BuildingType)}>
            {BUILDING_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="메모">
          <Textarea rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="관리 관련 참고사항" />
        </Field>
        {error && <p className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-600">{error}</p>}
        <div className="flex gap-2 pt-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={busy}>
            취소
          </Button>
          <Button className="flex-1" onClick={handleSave} disabled={busy}>
            {busy ? '저장 중...' : '저장'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function UnitForm({
  building,
  existingUnitIds,
  onClose,
  onSaved,
}: {
  building: Building;
  existingUnitIds: Set<string>;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [roomNumber, setRoomNumber] = useState('');
  const [floor, setFloor] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (!roomNumber.trim()) {
      setError('호수를 입력해 주세요.');
      return;
    }
    if (existingUnitIds.has(`${building.id}:${roomNumber.trim()}`)) {
      setError('이미 존재하는 호수입니다.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.from('units').insert({
      building_id: building.id,
      room_number: roomNumber.trim(),
      floor: floor ? parseInt(floor, 10) : null,
      memo: '',
    });
    setBusy(false);
    if (err) {
      setError(err.code === '23505' ? '이미 존재하는 호수입니다.' : err.message);
      return;
    }
    await onSaved();
  }

  return (
    <Modal open title={`호실 추가 · ${building.name}`} onClose={() => { if (!busy) onClose(); }}>
      <div className="space-y-4">
        <Field label="호수" required>
          <Input autoFocus value={roomNumber} onChange={(e) => setRoomNumber(e.target.value)} placeholder="예: 101" />
        </Field>
        <Field label="층수">
          <Input
            type="number"
            value={floor}
            onChange={(e) => setFloor(e.target.value)}
            placeholder="예: 3"
            suffix="층"
          />
        </Field>
        {error && <p className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-600">{error}</p>}
        <div className="flex gap-2 pt-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={busy}>
            취소
          </Button>
          <Button className="flex-1" onClick={handleSave} disabled={busy}>
            {busy ? '저장 중...' : '저장'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
