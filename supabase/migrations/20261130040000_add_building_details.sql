BEGIN;

-- Optional building register details (건축물대장 기본 항목).
ALTER TABLE public.buildings
  ADD COLUMN land_area numeric(12, 2) CHECK (land_area IS NULL OR land_area BETWEEN 0 AND 10000000),
  ADD COLUMN total_floor_area numeric(12, 2) CHECK (total_floor_area IS NULL OR total_floor_area BETWEEN 0 AND 10000000),
  ADD COLUMN structure text NOT NULL DEFAULT ''
    CHECK (structure IN ('', 'reinforced_concrete', 'steel_reinforced_concrete', 'steel', 'light_steel', 'masonry', 'wood', 'other')),
  ADD COLUMN floors_above smallint CHECK (floors_above IS NULL OR floors_above BETWEEN 1 AND 200),
  ADD COLUMN floors_below smallint CHECK (floors_below IS NULL OR floors_below BETWEEN 0 AND 30),
  ADD COLUMN approved_on date CHECK (approved_on IS NULL OR approved_on >= '1900-01-01'),
  ADD COLUMN parking_spaces integer CHECK (parking_spaces IS NULL OR parking_spaces BETWEEN 0 AND 100000),
  ADD COLUMN has_elevator boolean NOT NULL DEFAULT false,
  ADD COLUMN business_number text NOT NULL DEFAULT '' CHECK (business_number = '' OR business_number ~ '^[0-9]{3}-[0-9]{2}-[0-9]{5}$');

COMMENT ON COLUMN public.buildings.land_area IS '대지면적 (㎡)';
COMMENT ON COLUMN public.buildings.total_floor_area IS '연면적 (㎡)';
COMMENT ON COLUMN public.buildings.approved_on IS '사용승인일 (준공일)';
COMMENT ON COLUMN public.buildings.business_number IS '이 건물을 운영하는 사업자등록번호 (000-00-00000)';

COMMIT;
