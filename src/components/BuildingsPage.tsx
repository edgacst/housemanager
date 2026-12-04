import { useState } from 'react';
import { Building2, ChevronRight, DoorOpen, MapPin, Plus, Trash2 } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { buildingTypeLabel, BUILDING_TYPES, type Building, type BuildingType, type Unit } from '@/lib/types';
import { supabase } from '@/lib/supabase';
import { formatDate, formatKRW, todayISO } from '@/lib/format';
import { BUILDING_STRUCTURES, UNIT_USAGES, isOwnerUse, formatArea, isValidBusinessNumber, normalizeBusinessNumber, parseArea, parseCount, structureLabel, toPyeong, unitSummary } from '@/lib/buildings';
import { contractPhase, contractTermsAt } from '@/lib/contracts';
import { useTeamAccess } from '@/lib/teamAccess';
import { useFreePlan } from '@/lib/planAccess';
import { statusBadge, statusText } from '@/lib/statusTones';
import { ContractLink } from '@/components/ContractLink';
import { AssetEditor } from '@/components/AssetEditor';
import { BuildingAssetCard } from '@/components/BuildingAssetCard';
import { MapLinks } from '@/components/MapLinks';
import { naverMapUrl } from '@/lib/mapLinks';
import type { Contract } from '@/lib/types';

interface BuildingsPageProps {
  buildings: Building[];
  units: Unit[];
  contracts: Contract[];
  today: string;
  reload: () => Promise<void>;
}

export function BuildingsPage({ buildings, units, contracts, today, reload }: BuildingsPageProps) {
  const access = useTeamAccess();
  const [buildingModal, setBuildingModal] = useState<Building | 'new' | 'created' | null>(null);
  const [unitModal, setUnitModal] = useState<'new' | 'created' | Unit | null>(null);
  const [viewBuilding, setViewBuilding] = useState<Building | null>(null);
  // 방금 등록한 건물: 등록 완료 창에서 바로 호실을 추가할 수 있게 기억한다
  const [createdBuilding, setCreatedBuilding] = useState<Building | null>(null);
  const [assetBuilding, setAssetBuilding] = useState<Building | null>(null);
  const [assetRevision, setAssetRevision] = useState(0);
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
        {access.canCreateBuildings && <Button onClick={() => setBuildingModal('new')} className="!px-3 !py-2">
          <Plus className="h-4 w-4" />
          건물 등록
        </Button>}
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
            const ownerUse = buildingUnits.filter(isOwnerUse).length;
            const occupied = buildingUnits.filter((u) => !isOwnerUse(u) && activeContractByUnit.has(u.id)).length;
            return (
              <div key={b.id} className="relative">
              <button
                onClick={() => { setDeleteError(null); setViewBuilding(b); }}
                data-tone="blue"
                className="tinted-card w-full rounded-2xl px-4 py-3 text-left shadow-sm transition hover:shadow-md focus-visible:outline-blue-600"
              >
                <div className="flex items-start justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="tint-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
                      <Building2 className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-bold text-gray-900">{b.name}</p>
                      <p className="truncate text-xs text-gray-600">
                        {buildingTypeLabel(b.building_type)}
                        {b.address && <span className="text-gray-500"> · {b.address}</span>}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="tint-accent h-5 w-5 shrink-0" />
                </div>
                {buildingUnits.length === 0 ? (
                  <p className="mt-2.5 inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                    호실 미등록 · 눌러서 호실을 추가하세요
                  </p>
                ) : <div className="mt-2.5 flex gap-2">
                  <span className="rounded-full bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-600">
                    호실 {buildingUnits.length}
                  </span>
                  <span className={statusBadge('active')}>
                    임대 중 {occupied}
                  </span>
                  <span className={statusBadge('vacant')}>
                    공실 {buildingUnits.length - ownerUse - occupied}
                  </span>
                  {ownerUse > 0 && <span className={statusBadge('owner_use')}>자가 {ownerUse}</span>}
                </div>}
              </button>
              {b.address?.trim() && (
                // 카드 버튼 안에 링크를 넣을 수 없어 카드 오른쪽 아래에 겹쳐 둔다
                <a href={naverMapUrl(b.address)} target="_blank" rel="noopener noreferrer"
                  className="absolute bottom-3 right-4 inline-flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-1 text-xs font-semibold text-gray-700 shadow-sm ring-1 ring-gray-200 transition hover:text-blue-700 hover:ring-blue-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
                  <MapPin aria-hidden="true" className="h-3.5 w-3.5 text-green-600" /> 지도<span className="sr-only">에서 {b.name} 위치 보기 (새 탭)</span>
                </a>
              )}
              </div>
            );
          })}
        </div>
      )}

      {/* 건물 상세 보기 */}
      <Modal
        open={!!viewBuilding && !unitModal && !assetBuilding}
        title={viewBuilding?.name ?? ''}
        onClose={() => setViewBuilding(null)}
      >
        {viewBuilding && (
          <BuildingDetail
            building={viewBuilding}
            units={units.filter((u) => u.building_id === viewBuilding.id)}
            activeContractByUnit={activeContractByUnit}
            contracts={contracts}
            today={today}
            assetRevision={assetRevision}
            onEditAssets={() => setAssetBuilding(viewBuilding)}
            onAddUnit={() => setUnitModal('new')}
            onEditUnit={(unit) => setUnitModal(unit)}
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

      {assetBuilding && <AssetEditor building={assetBuilding} onClose={() => setAssetBuilding(null)} onSaved={() => setAssetRevision((value) => value + 1)} />}

      {/* 건물 등록/수정 */}
      {buildingModal === 'created' ? (
        <AddAnotherModal item="건물" onContinue={() => setBuildingModal('new')} onClose={() => setBuildingModal(null)}
          note="건물만 등록하면 호실이 0개라 공실·임대 현황이 나오지 않습니다. 호실을 추가하면 공실로 표시되고, 계약을 등록하면 임대 중으로 바뀝니다."
          primary={createdBuilding ? { label: '이 건물에 호실 추가', onClick: () => { setViewBuilding(createdBuilding); setUnitModal('new'); setBuildingModal(null); } } : undefined} />
      ) : buildingModal && (
        <BuildingForm
          existing={buildingModal === 'new' ? null : buildingModal}
          onClose={() => setBuildingModal(null)}
          onSaved={async (saved) => {
            setCreatedBuilding(saved ?? null);
            setBuildingModal(buildingModal === 'new' ? 'created' : null);
            await reload();
          }}
        />
      )}

      {/* 호실 등록 */}
      {viewBuilding && unitModal === 'created' && (
        <AddAnotherModal item="호실" onContinue={() => setUnitModal('new')} onClose={() => setUnitModal(null)} />
      )}
      {viewBuilding && unitModal && unitModal !== 'created' && (
        <UnitForm
          key={unitModal === 'new' ? 'new' : unitModal.id}
          building={viewBuilding}
          existing={unitModal === 'new' ? null : unitModal}
          existingUnitIds={new Set(units.map((u) => `${u.building_id}:${u.room_number}`))}
          onClose={() => setUnitModal(null)}
          onSaved={async () => {
            setUnitModal(unitModal === 'new' ? 'created' : null);
            await reload();
          }}
        />
      )}
    </div>
  );
}

function AddAnotherModal({ item, onContinue, onClose, note, primary }: {
  item: '건물' | '호실'; onContinue: () => void; onClose: () => void; note?: string; primary?: { label: string; onClick: () => void };
}) {
  return (
    <Modal open title={`${item} 등록 완료`} onClose={onClose}>
      {note && <p className="mb-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">{note}</p>}
      {primary && <Button className="mb-3 w-full" autoFocus onClick={primary.onClick}><Plus className="h-4 w-4" /> {primary.label}</Button>}
      <p className="text-sm text-gray-700">{item}을 더 추가할까요?</p>
      <div className="mt-5 flex gap-2">
        <Button variant="ghost" className="flex-1" onClick={onClose}>아니오</Button>
        <Button variant={primary ? 'secondary' : 'primary'} className="flex-1" autoFocus={!primary} onClick={onContinue}>예</Button>
      </div>
    </Modal>
  );
}

function BuildingDetail({
  building,
  units,
  activeContractByUnit,
  contracts,
  today,
  assetRevision,
  onEditAssets,
  onAddUnit,
  onEditUnit,
  onEdit,
  onDelete,
  busy,
  deleteError,
}: {
  building: Building;
  units: Unit[];
  activeContractByUnit: Map<string, Contract>;
  contracts: Contract[];
  today: string;
  assetRevision: number;
  onEditAssets: () => void;
  onAddUnit: () => void;
  onEditUnit: (unit: Unit) => void;
  onEdit: () => void;
  onDelete: () => void;
  busy: boolean;
  deleteError: string | null;
}) {
  const { can, isOwner } = useTeamAccess();
  const free = useFreePlan();
  const canManage = can('manage');
  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-gray-50 p-4 text-sm">
        <p className="text-gray-600">{buildingTypeLabel(building.building_type)}</p>
        {building.address && <><p className="mt-1 text-gray-600">{building.address}</p><MapLinks address={building.address} /></>}
        {building.memo && <p className="mt-1 text-gray-400">{building.memo}</p>}
        <BuildingDetails building={building} />
      </div>

      {isOwner && !free && <BuildingAssetCard building={building} units={units} contracts={contracts} today={today} revision={assetRevision} onEdit={onEditAssets} />}

      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-gray-900">호실 목록 ({units.length})</h3>
        {canManage && <Button variant="secondary" onClick={onAddUnit} className="!px-3 !py-1.5 !text-xs">
          <Plus className="h-3.5 w-3.5" />
          호실 추가
        </Button>}
      </div>

      {units.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-500">등록된 호실이 없습니다. <strong>호실 추가</strong>를 누르면 공실로 표시되고, 계약을 등록하면 임대 중으로 바뀝니다.</p>
      ) : (
        <ul className="space-y-2">
          {units.map((u) => {
            const contract = activeContractByUnit.get(u.id);
            const own = isOwnerUse(u);
            const state = contract ? 'active' : own ? 'owner_use' : 'vacant';
            return (
              <li key={u.id} className="flex items-center gap-3 rounded-xl border border-gray-100 p-3">
                <ContractLink contractId={contract?.id} label={`${u.room_number}호 ${contract?.tenant_name ?? ''} 계약 상세 보기`} className="-m-1.5 flex min-w-0 flex-1 items-center gap-3 p-1.5">
                <DoorOpen className={`h-5 w-5 shrink-0 ${statusText(state)}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-gray-900">{u.room_number}호</p>
                  <p className="text-xs text-gray-400">
                    {contract
                      ? `${contract.tenant_name} · 월 ${formatKRW(contract.monthly_rent + contract.maintenance_fee)}`
                      : own ? '자가 사용 · 임대하지 않음' : '공실'}
                  </p>
                  {unitSummary(u) && <p className="text-xs text-gray-500">{unitSummary(u)}</p>}
                </div>
                <span className={statusBadge(state)}>
                  {contract ? '임대 중' : own ? '자가 사용' : '공실'}
                </span>
                </ContractLink>
                {canManage && <Button variant="ghost" className="!px-2.5 !py-1 !text-xs" aria-label={`${u.room_number}호 정보 수정`} onClick={() => onEditUnit(u)}>
                  수정
                </Button>}
              </li>
            );
          })}
        </ul>
      )}

      {deleteError && <p role="alert" className="text-sm text-red-600">{deleteError}</p>}
      {canManage && <div className="flex gap-2 border-t border-gray-100 pt-4">
        <Button variant="ghost" onClick={onEdit} className="flex-1">
          건물 정보 수정
        </Button>
        {isOwner && <Button variant="danger" onClick={onDelete} disabled={busy}>
          <Trash2 className="h-4 w-4" />
          삭제
        </Button>}
      </div>}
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
  onSaved: (saved?: Building) => Promise<void>;
}) {
  const [name, setName] = useState(existing?.name ?? '');
  const [address, setAddress] = useState(existing?.address ?? '');
  const [type, setType] = useState<BuildingType>(existing?.building_type ?? 'oneroom');
  const [memo, setMemo] = useState(existing?.memo ?? '');
  const text = (value: number | null | undefined) => value === null || value === undefined ? '' : String(value);
  const [landArea, setLandArea] = useState(text(existing?.land_area));
  const [floorArea, setFloorArea] = useState(text(existing?.total_floor_area));
  const [structure, setStructure] = useState<Building['structure']>(existing?.structure ?? '');
  const [floorsAbove, setFloorsAbove] = useState(text(existing?.floors_above));
  const [floorsBelow, setFloorsBelow] = useState(text(existing?.floors_below));
  const [approvedOn, setApprovedOn] = useState(existing?.approved_on ?? '');
  const [parking, setParking] = useState(text(existing?.parking_spaces));
  const [elevator, setElevator] = useState(existing?.has_elevator ?? false);
  const [businessNumber, setBusinessNumber] = useState(existing?.business_number ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (!name.trim()) {
      setError('건물명을 입력해 주세요.');
      return;
    }
    const land = parseArea(landArea);
    const floor = parseArea(floorArea);
    const above = parseCount(floorsAbove, 1, 200);
    const below = parseCount(floorsBelow, 0, 30);
    const spaces = parseCount(parking, 0, 100_000);
    const business = normalizeBusinessNumber(businessNumber);
    const invalid = land === undefined ? '대지면적은 ㎡ 단위 숫자로 입력해 주세요. (소수 둘째 자리까지)'
      : floor === undefined ? '연면적은 ㎡ 단위 숫자로 입력해 주세요. (소수 둘째 자리까지)'
      : above === undefined ? '지상 층수는 1~200 사이의 숫자로 입력해 주세요.'
      : below === undefined ? '지하 층수는 0~30 사이의 숫자로 입력해 주세요.'
      : spaces === undefined ? '주차 대수는 0 이상의 숫자로 입력해 주세요.'
      : business === null ? '사업자등록번호는 숫자 10자리로 입력해 주세요.'
      : business && !isValidBusinessNumber(business) ? '사업자등록번호가 올바르지 않습니다. 번호를 다시 확인해 주세요.'
      : approvedOn && (approvedOn < '1900-01-01' || approvedOn > todayISO()) ? '사용승인일은 오늘 이전 날짜로 입력해 주세요.'
      : null;
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setError(null);
    const values = {
      name: name.trim(), address: address.trim(), building_type: type, memo: memo.trim(),
      land_area: land, total_floor_area: floor, structure: structure ?? '', floors_above: above, floors_below: below,
      approved_on: approvedOn || null, parking_spaces: spaces, has_elevator: elevator, business_number: business ?? '',
    };
    const { data: saved, error: err } = existing
      ? await supabase.from('buildings').update(values).eq('id', existing.id).select().single()
      : await supabase.from('buildings').insert(values).select().single();
    setBusy(false);
    if (err) {
      setError(err.message);
      return;
    }
    await onSaved((saved as Building | null) ?? undefined);
  }

  return (
    <Modal open title={existing ? '건물 정보 수정' : '건물 등록'} onClose={() => { if (!busy) onClose(); }}>
      <div className="space-y-4">
        <Field label="건물명" required>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 역삼 자이빌딩"
            hint="목록과 고지서에 표시할 건물 이름을 입력하세요 (예: 행복빌라, 뉴스타프라자)" />
        </Field>
        <Field label="주소">
          <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="예: 서울 강남구 역삼로 123"
            hint="도로명 주소를 입력하세요. 계약서와 보고서에 표시됩니다" />
        </Field>
        <Field label="건물 유형">
          <Select value={type} onChange={(e) => setType(e.target.value as BuildingType)}
            hint="건물 유형을 고르세요. 여러 용도가 섞여 있으면 주된 용도를 고릅니다">
            {BUILDING_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </Select>
        </Field>
        <fieldset className="space-y-3 rounded-xl border border-gray-100 p-3">
          <legend className="px-1 text-sm font-semibold text-gray-800">건물 상세 정보 (선택)</legend>
          <div className="grid grid-cols-2 gap-3">
            <Field label="대지면적">
              <Input inputMode="decimal" suffix="㎡" value={landArea} onChange={(e) => setLandArea(e.target.value)} placeholder="0"
                hint="건축물대장의 대지면적을 ㎡ 단위로 입력하세요 (예: 330.5)" />
              {parseArea(landArea) ? <span className="mt-1 block text-xs text-gray-500">약 {toPyeong(parseArea(landArea) as number)}평</span> : null}
            </Field>
            <Field label="연면적">
              <Input inputMode="decimal" suffix="㎡" value={floorArea} onChange={(e) => setFloorArea(e.target.value)} placeholder="0"
                hint="각 층 바닥면적을 모두 더한 연면적을 ㎡ 단위로 입력하세요 (건축물대장 참고)" />
              {parseArea(floorArea) ? <span className="mt-1 block text-xs text-gray-500">약 {toPyeong(parseArea(floorArea) as number)}평</span> : null}
            </Field>
            <Field label="건물 구조">
              <Select value={structure ?? ''} onChange={(e) => setStructure(e.target.value as Building['structure'])}
                hint="건축물대장의 주구조를 고르세요 (예: 철근콘크리트조)">
                <option value="">선택 안 함</option>
                {BUILDING_STRUCTURES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </Select>
            </Field>
            <Field label="사용승인일 (준공일)">
              <Input type="date" value={approvedOn} max={todayISO()} onChange={(e) => setApprovedOn(e.target.value)}
                hint="건축물대장의 사용승인일을 고르세요. 건물 연식 계산에 씁니다" />
            </Field>
            <Field label="지상 층수">
              <Input inputMode="numeric" suffix="층" value={floorsAbove} onChange={(e) => setFloorsAbove(e.target.value)} placeholder="예: 5"
                hint="지상 층수를 숫자로 입력하세요 (옥탑 제외)" />
            </Field>
            <Field label="지하 층수">
              <Input inputMode="numeric" suffix="층" value={floorsBelow} onChange={(e) => setFloorsBelow(e.target.value)} placeholder="0"
                hint="지하 층수를 숫자로 입력하세요. 없으면 0 또는 비워 두세요" />
            </Field>
            <Field label="주차 대수">
              <Input inputMode="numeric" suffix="대" value={parking} onChange={(e) => setParking(e.target.value)} placeholder="0"
                hint="세입자가 쓸 수 있는 주차 대수를 입력하세요. 주차 불가면 0" />
            </Field>
            <div className="flex items-end pb-2.5">
              <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
                <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={elevator} onChange={(e) => setElevator(e.target.checked)} />
                승강기 있음
              </label>
            </div>
          </div>
          <Field label="사업자등록번호">
            <Input inputMode="numeric" value={businessNumber} maxLength={12} placeholder="000-00-00000"
              onChange={(e) => setBusinessNumber(e.target.value)}
              onBlur={() => { const normalized = normalizeBusinessNumber(businessNumber); if (normalized) setBusinessNumber(normalized); }}
              hint="이 건물의 임대 수입을 신고하는 사업자의 등록번호 10자리를 입력하세요. 개인·법인 사업자가 건물마다 다르면 각각 입력합니다" />
          </Field>
        </fieldset>
        <Field label="메모">
          <Textarea rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="관리 관련 참고사항"
            hint="관리인 연락처, 비밀번호 보관 위치 등 관리에 필요한 메모를 자유롭게 입력하세요" />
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
  existing,
  existingUnitIds,
  onClose,
  onSaved,
}: {
  building: Building;
  existing?: Unit | null;
  existingUnitIds: Set<string>;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const text = (value: number | null | undefined) => value === null || value === undefined ? '' : String(value);
  const [roomNumber, setRoomNumber] = useState(existing?.room_number ?? '');
  const [floor, setFloor] = useState(text(existing?.floor));
  const [area, setArea] = useState(text(existing?.exclusive_area));
  const [rooms, setRooms] = useState(text(existing?.rooms));
  const [bathrooms, setBathrooms] = useState(text(existing?.bathrooms));
  const [usage, setUsage] = useState<Unit['usage']>(existing?.usage ?? '');
  const [ownerUse, setOwnerUse] = useState(existing?.status === 'owner_use');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (!roomNumber.trim()) {
      setError('호수를 입력해 주세요.');
      return;
    }
    if (roomNumber.trim() !== existing?.room_number && existingUnitIds.has(`${building.id}:${roomNumber.trim()}`)) {
      setError('이미 존재하는 호수입니다.');
      return;
    }
    const floorValue = floor.trim() ? Number(floor) : null;
    const areaValue = parseArea(area);
    const roomsValue = parseCount(rooms, 0, 50);
    const bathroomsValue = parseCount(bathrooms, 0, 20);
    const invalid = floorValue !== null && (!Number.isInteger(floorValue) || floorValue < -30 || floorValue > 200) ? '층수는 -30~200 사이의 정수로 입력해 주세요. 지하는 -1처럼 입력합니다.'
      : areaValue === undefined ? '전용면적은 ㎡ 단위 숫자로 입력해 주세요. (소수 둘째 자리까지)'
      : areaValue !== null && areaValue > 100_000 ? '전용면적이 너무 큽니다. ㎡ 단위인지 확인해 주세요.'
      : roomsValue === undefined ? '방 수는 0~50 사이의 숫자로 입력해 주세요.'
      : bathroomsValue === undefined ? '화장실 수는 0~20 사이의 숫자로 입력해 주세요.'
      : null;
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setError(null);
    const values = {
      room_number: roomNumber.trim(), floor: floorValue, exclusive_area: areaValue,
      rooms: roomsValue, bathrooms: bathroomsValue, usage: usage ?? '',
      status: ownerUse ? 'owner_use' : existing?.status === 'owner_use' || !existing?.status ? 'vacant' : existing.status,
    };
    const { error: err } = existing
      ? await supabase.from('units').update(values).eq('id', existing.id)
      : await supabase.from('units').insert({ ...values, building_id: building.id, memo: '' });
    setBusy(false);
    if (err) {
      setError(err.code === '23505' ? '이미 존재하는 호수입니다.' : err.code === '23514' ? '호실 정보를 확인해 주세요.' : err.message);
      return;
    }
    await onSaved();
  }

  return (
    <Modal open title={`${existing ? '호실 정보 수정' : '호실 추가'} · ${building.name}`} onClose={() => { if (!busy) onClose(); }}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="호수" required>
            <Input autoFocus value={roomNumber} onChange={(e) => setRoomNumber(e.target.value)} placeholder="예: 101"
              hint="호실 번호를 입력하세요 (예: 101, B01, 상가1)" />
          </Field>
          <Field label="층수">
            <Input type="number" value={floor} onChange={(e) => setFloor(e.target.value)} placeholder="예: 3" suffix="층"
              hint="호실이 있는 층을 입력하세요. 지하는 -1처럼 입력합니다" />
          </Field>
        </div>
        <Field label="전용면적">
          <Input inputMode="decimal" suffix="㎡" value={area} onChange={(e) => setArea(e.target.value)} placeholder="예: 33.5"
            hint="계약서나 건축물대장의 전용면적을 ㎡ 단위로 입력하세요. 관리비 면적 배분에 씁니다" />
          {parseArea(area) ? <span className="mt-1 block text-xs text-gray-500">약 {toPyeong(parseArea(area) as number)}평</span> : null}
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="방 수">
            <Input inputMode="numeric" suffix="개" value={rooms} onChange={(e) => setRooms(e.target.value)} placeholder="0"
              hint="침실 수를 입력하세요. 원룸은 1, 상가·사무실은 0" />
          </Field>
          <Field label="화장실 수">
            <Input inputMode="numeric" suffix="개" value={bathrooms} onChange={(e) => setBathrooms(e.target.value)} placeholder="0"
              hint="호실 안 화장실 수를 입력하세요. 공용 화장실만 쓰면 0" />
          </Field>
          <Field label="용도">
            <Select value={usage ?? ''} onChange={(e) => setUsage(e.target.value as Unit['usage'])}
              hint="주거·상가·사무실 중 고르세요. 상가와 사무실은 부가가치세 처리가 주거와 다릅니다">
              <option value="">선택 안 함</option>
              {UNIT_USAGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </Select>
          </Field>
        </div>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-stone-200 bg-stone-50 p-3">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-stone-600" checked={ownerUse} onChange={(e) => setOwnerUse(e.target.checked)} />
          <span className="text-sm">
            <span className="font-semibold text-gray-900">자가 사용 (임대하지 않는 호실)</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-gray-600">건물주가 살거나 관리사무소처럼 세를 놓지 않는 호실입니다. 공실·임대율 계산과 청구, 공실 홍보에서 빠집니다. 세를 놓게 되면 체크를 끄고 계약을 등록하세요.</span>
          </span>
        </label>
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

function BuildingDetails({ building }: { building: Building }) {
  const age = building.approved_on ? Number(todayISO().slice(0, 4)) - Number(building.approved_on.slice(0, 4)) : null;
  const floors = [building.floors_above ? `지상 ${building.floors_above}층` : '', building.floors_below ? `지하 ${building.floors_below}층` : '']
    .filter(Boolean).join(' / ');
  const rows: [string, string][] = [
    ['대지면적', formatArea(building.land_area)],
    ['연면적', formatArea(building.total_floor_area)],
    ['구조', structureLabel(building.structure)],
    ['층수', floors],
    ['사용승인일', building.approved_on ? `${formatDate(building.approved_on)}${age !== null && age >= 0 ? ` (${age}년차)` : ''}` : ''],
    ['주차', building.parking_spaces === null || building.parking_spaces === undefined ? '' : building.parking_spaces === 0 ? '주차 불가' : `${building.parking_spaces}대`],
    ['승강기', building.has_elevator ? '있음' : ''],
    ['사업자등록번호', building.business_number ?? ''],
  ];
  const filled = rows.filter(([, value]) => value);
  if (!filled.length) return null;
  return (
    <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 border-t border-gray-200 pt-3 text-xs sm:grid-cols-2">
      {filled.map(([label, value]) => (
        <div key={label} className="flex gap-2"><dt className="w-24 shrink-0 text-gray-500">{label}</dt><dd className="text-gray-800">{value}</dd></div>
      ))}
    </dl>
  );
}
