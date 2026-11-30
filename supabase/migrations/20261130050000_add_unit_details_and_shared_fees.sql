BEGIN;

-- Optional unit details. exclusive_area is the basis for area-based fee allocation.
ALTER TABLE public.units
  ADD COLUMN exclusive_area numeric(10, 2) CHECK (exclusive_area IS NULL OR exclusive_area BETWEEN 0 AND 100000),
  ADD COLUMN rooms smallint CHECK (rooms IS NULL OR rooms BETWEEN 0 AND 50),
  ADD COLUMN bathrooms smallint CHECK (bathrooms IS NULL OR bathrooms BETWEEN 0 AND 20),
  ADD COLUMN usage text NOT NULL DEFAULT '' CHECK (usage IN ('', 'residential', 'commercial', 'office', 'other'));

COMMENT ON COLUMN public.units.exclusive_area IS '전용면적 (㎡)';

-- Fee lines may also be split equally between all units or by exclusive area.
CREATE OR REPLACE FUNCTION public.fee_item_valid(i jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN jsonb_typeof(i) = 'object' AND jsonb_typeof(i -> 'label') = 'string' AND jsonb_typeof(i -> 'amount') = 'number'
    AND (NOT i ? 'kind' OR i ->> 'kind' IN ('fixed', 'equal', 'area', 'metered', 'manual'))
    AND (NOT i ? 'unit' OR jsonb_typeof(i -> 'unit') = 'string')
    AND (NOT i ? 'template_id' OR jsonb_typeof(i -> 'template_id') = 'string')
    AND NOT EXISTS (
      SELECT 1 FROM unnest(ARRAY['previous_reading', 'current_reading', 'usage', 'building_total_amount', 'building_total_usage',
        'area', 'total_area', 'share_count']) k
      WHERE i ? k AND jsonb_typeof(i -> k) <> 'number'
    )
  THEN char_length(btrim(i ->> 'label')) BETWEEN 1 AND 30
    AND (i ->> 'amount')::numeric = trunc((i ->> 'amount')::numeric)
    AND (i ->> 'amount')::numeric BETWEEN 0 AND 100000000
    AND char_length(COALESCE(i ->> 'unit', '')) <= 10
    AND char_length(COALESCE(i ->> 'template_id', '')) <= 64
    AND NOT EXISTS (
      SELECT 1 FROM unnest(ARRAY['previous_reading', 'current_reading', 'usage', 'building_total_amount', 'building_total_usage',
        'area', 'total_area', 'share_count']) k
      WHERE i ? k AND (i ->> k)::numeric NOT BETWEEN 0 AND 1000000000
    )
  ELSE false END;
$$;

CREATE OR REPLACE FUNCTION public.fee_item_clean(i jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'label', btrim(i ->> 'label'),
    'amount', (i ->> 'amount')::bigint,
    'kind', i ->> 'kind',
    'template_id', i ->> 'template_id',
    'unit', NULLIF(btrim(COALESCE(i ->> 'unit', '')), ''),
    'previous_reading', (i ->> 'previous_reading')::numeric,
    'current_reading', (i ->> 'current_reading')::numeric,
    'usage', (i ->> 'usage')::numeric,
    'building_total_amount', (i ->> 'building_total_amount')::bigint,
    'building_total_usage', (i ->> 'building_total_usage')::numeric,
    'area', (i ->> 'area')::numeric,
    'total_area', (i ->> 'total_area')::numeric,
    'share_count', (i ->> 'share_count')::integer
  ));
$$;

COMMIT;
