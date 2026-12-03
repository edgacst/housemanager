BEGIN;

-- Owner-use units (2026-12-03): a unit the owner lives in or otherwise does not rent out
-- (family, caretaker, management office). It is neither vacant nor rented: it is left out of
-- vacancy counts, vacancy listings and billing, and cannot get a lease until it is switched back.
-- Stored in the existing units.status column so owner backups and restores carry it unchanged.

ALTER TABLE public.units DROP CONSTRAINT units_status_check,
  ADD CONSTRAINT units_status_check CHECK (status IN ('vacant', 'occupied', 'owner_use'));

COMMENT ON COLUMN public.units.status IS
  'owner_use = not rented out (owner lives there, management office...). Otherwise a legacy field: occupancy comes from active contracts and their dates.';

-- No lease on an owner-use unit.
CREATE FUNCTION public.prevent_lease_on_owner_use_unit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status <> 'active' OR current_setting('housemanager.owner_backup_restore', true) = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.unit_id = OLD.unit_id AND OLD.status = 'active' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.units u WHERE u.id = NEW.unit_id AND u.status = 'owner_use') THEN
    RAISE EXCEPTION '자가 사용(임대 안 함)으로 표시한 호실입니다. 호실 정보 수정에서 자가 사용을 끈 뒤 계약을 등록해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_lease_on_owner_use_unit() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER contracts_not_on_owner_use_unit BEFORE INSERT OR UPDATE OF unit_id, status ON public.contracts
  FOR EACH ROW EXECUTE FUNCTION public.prevent_lease_on_owner_use_unit();

-- A unit with a current or upcoming lease cannot be marked owner-use.
CREATE FUNCTION public.prevent_owner_use_with_lease()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'owner_use' AND OLD.status IS DISTINCT FROM 'owner_use' AND EXISTS (
    SELECT 1 FROM public.contracts c WHERE c.unit_id = NEW.id AND c.status = 'active'
      AND c.end_date >= (now() AT TIME ZONE 'Asia/Seoul')::date
  ) THEN
    RAISE EXCEPTION '진행 중이거나 예정된 계약이 있는 호실은 자가 사용으로 바꿀 수 없습니다. 계약을 먼저 종료해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_owner_use_with_lease() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER units_owner_use_without_lease BEFORE UPDATE OF status ON public.units
  FOR EACH ROW EXECUTE FUNCTION public.prevent_owner_use_with_lease();

-- Vacancy listings: an owner-use unit is not vacant.
CREATE OR REPLACE FUNCTION public.owner_listings()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'unit_id', u.id, 'building_id', b.id, 'building_name', b.name, 'room_number', u.room_number, 'floor', u.floor,
    'exclusive_area', u.exclusive_area, 'rooms', u.rooms, 'bathrooms', u.bathrooms,
    'owner_use', u.status = 'owner_use',
    'vacant', u.status <> 'owner_use' AND NOT EXISTS (SELECT 1 FROM public.contracts c WHERE c.unit_id = u.id AND c.status = 'active'
      AND c.start_date <= (now() AT TIME ZONE 'Asia/Seoul')::date AND c.end_date >= (now() AT TIME ZONE 'Asia/Seoul')::date),
    'can_manage', public.building_access(b.id, 'manage'),
    'listing', CASE WHEN l.unit_id IS NULL THEN NULL ELSE jsonb_build_object(
      'public_id', l.public_id, 'title', l.title, 'deposit', l.deposit, 'monthly_rent', l.monthly_rent, 'maintenance_fee', l.maintenance_fee,
      'available_from', l.available_from, 'description', l.description, 'contact_phone', l.contact_phone,
      'show_full_address', l.show_full_address, 'status', l.status, 'updated_at', l.updated_at,
      'photos', COALESCE((SELECT jsonb_agg(p.id ORDER BY p.created_at) FROM public.listing_photos p WHERE p.unit_id = l.unit_id), '[]'::jsonb)) END
  ) ORDER BY b.name, u.room_number), '[]'::jsonb)
  FROM public.units u JOIN public.buildings b ON b.id = u.building_id
  LEFT JOIN public.unit_listings l ON l.unit_id = u.id
  WHERE public.building_access(b.id, 'view');
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
