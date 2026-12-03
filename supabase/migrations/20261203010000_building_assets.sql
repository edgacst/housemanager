BEGIN;

-- 2026-12-03: asset management per building.
--   building_assets      acquisition: date, purchase price and the costs that make up the acquisition cost
--   building_valuations  dated market values and yearly official (공시) prices, kept as history
--   building_loans       loans secured on the building: lender, principal, outstanding balance, rate, term
-- Asset figures are sensitive, so only the company owner (대표) can read or change them; team members cannot.
-- Deposits owed to tenants, rental income and expenses already exist and are combined in the app.

CREATE FUNCTION public.owns_building_assets(p_building uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_company_owner() AND NOT public.is_managed_tenant()
    AND EXISTS (SELECT 1 FROM public.buildings b WHERE b.id = p_building AND b.owner_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.owns_building_assets(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owns_building_assets(uuid) TO authenticated;

CREATE TABLE public.building_assets (
  building_id uuid PRIMARY KEY REFERENCES public.buildings(id) ON DELETE CASCADE,
  acquired_on date,
  purchase_price bigint NOT NULL DEFAULT 0 CHECK (purchase_price BETWEEN 0 AND 999999999999999),
  acquisition_tax bigint NOT NULL DEFAULT 0 CHECK (acquisition_tax BETWEEN 0 AND 999999999999999),
  brokerage_fee bigint NOT NULL DEFAULT 0 CHECK (brokerage_fee BETWEEN 0 AND 999999999999999),
  other_costs bigint NOT NULL DEFAULT 0 CHECK (other_costs BETWEEN 0 AND 999999999999999),
  memo text NOT NULL DEFAULT '' CHECK (char_length(memo) <= 500),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.building_valuations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL REFERENCES public.buildings(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('market', 'official')),
  valued_on date NOT NULL,
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 999999999999999),
  memo text NOT NULL DEFAULT '' CHECK (char_length(memo) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (building_id, kind, valued_on)
);
CREATE INDEX building_valuations_building ON public.building_valuations (building_id, kind, valued_on DESC);

CREATE TABLE public.building_loans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL REFERENCES public.buildings(id) ON DELETE CASCADE,
  lender text NOT NULL CHECK (char_length(btrim(lender)) BETWEEN 1 AND 60),
  principal bigint NOT NULL CHECK (principal BETWEEN 1 AND 999999999999999),
  balance bigint NOT NULL CHECK (balance BETWEEN 0 AND 999999999999999),
  annual_rate numeric(6, 3) NOT NULL CHECK (annual_rate >= 0 AND annual_rate <= 100),
  started_on date,
  matures_on date,
  memo text NOT NULL DEFAULT '' CHECK (char_length(memo) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (balance <= principal),
  CHECK (matures_on IS NULL OR started_on IS NULL OR matures_on >= started_on)
);
CREATE INDEX building_loans_building ON public.building_loans (building_id);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['building_assets', 'building_valuations', 'building_loans'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.owns_building_assets(building_id)) WITH CHECK (public.owns_building_assets(building_id))', t || '_owner', t);
  END LOOP;
END;
$$;

-- Owner backup: the ZIP now carries the asset records, and a restore fills in the missing ones.
CREATE OR REPLACE FUNCTION public.owner_backup_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  snapshot jsonb;
BEGIN
  IF NOT public.is_company_owner() THEN
    RAISE EXCEPTION '백업과 복원은 대표 계정만 할 수 있습니다.' USING ERRCODE = '42501';
  END IF;
  IF actor IS NULL OR public.is_managed_tenant() THEN
    RAISE EXCEPTION '임대인 계정으로 로그인해 주세요.' USING ERRCODE = '42501';
  END IF;

  WITH owned_buildings AS (
    SELECT b.* FROM public.buildings b WHERE b.owner_id = actor
  ), owned_units AS (
    SELECT u.* FROM public.units u JOIN owned_buildings b ON u.building_id = b.id WHERE u.owner_id = actor
  ), owned_contracts AS (
    SELECT c.* FROM public.contracts c JOIN owned_units u ON c.unit_id = u.id WHERE c.owner_id = actor
  ), owned_payments AS (
    SELECT p.* FROM public.payments p JOIN owned_contracts c ON p.contract_id = c.id WHERE p.owner_id = actor
  ), owned_files AS (
    SELECT f.id, f.contract_id, f.version, f.file_name, f.content_type, f.byte_size, f.created_at,
      f.shared_link_id IS NOT NULL AS shared_with_tenant
    FROM public.contract_files f JOIN owned_contracts c ON f.contract_id = c.id
    WHERE f.content IS NOT NULL
  )
  SELECT jsonb_build_object(
    'account_id', actor,
    'exported_at', statement_timestamp(),
    'buildings', COALESCE((SELECT jsonb_agg(to_jsonb(b) - 'owner_id' ORDER BY b.id) FROM owned_buildings b), '[]'::jsonb),
    'units', COALESCE((SELECT jsonb_agg(to_jsonb(u) - 'owner_id' ORDER BY u.id) FROM owned_units u), '[]'::jsonb),
    'contracts', COALESCE((SELECT jsonb_agg(to_jsonb(c) - 'owner_id' ORDER BY c.id) FROM owned_contracts c), '[]'::jsonb),
    'payments', COALESCE((SELECT jsonb_agg(to_jsonb(p) - 'owner_id' ORDER BY p.contract_id, p.period_ym) FROM owned_payments p), '[]'::jsonb),
    'payment_receipts', COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.payment_id, r.paid_at, r.id)
      FROM public.payment_receipts r JOIN owned_payments p ON r.payment_id = p.id), '[]'::jsonb),
    'expenses', COALESCE((SELECT jsonb_agg(to_jsonb(e) - 'owner_id' ORDER BY e.expense_date, e.id)
      FROM public.expenses e JOIN owned_buildings b ON e.building_id = b.id WHERE e.owner_id = actor), '[]'::jsonb),
    'contract_checklists', COALESCE((SELECT jsonb_agg(to_jsonb(k) ORDER BY k.contract_id, k.phase)
      FROM public.contract_checklists k JOIN owned_contracts c ON k.contract_id = c.id), '[]'::jsonb),
    'contract_deposit_settlements', COALESCE((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.contract_id)
      FROM public.contract_deposit_settlements d JOIN owned_contracts c ON d.contract_id = c.id), '[]'::jsonb),
    'tenant_repairs', COALESCE((SELECT jsonb_agg(to_jsonb(r) - 'tenant_id' ORDER BY r.contract_id, r.created_at, r.id)
      FROM public.tenant_repairs r JOIN owned_contracts c ON r.contract_id = c.id), '[]'::jsonb),
    'contract_files', COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.contract_id, f.version) FROM owned_files f), '[]'::jsonb),
    'fee_notices', COALESCE((SELECT jsonb_agg(to_jsonb(n) - 'owner_id' ORDER BY n.payment_id)
      FROM public.fee_notices n JOIN owned_payments p ON n.payment_id = p.id WHERE n.owner_id = actor), '[]'::jsonb),
    'building_assets', COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.building_id)
      FROM public.building_assets a JOIN owned_buildings b ON a.building_id = b.id), '[]'::jsonb),
    'building_valuations', COALESCE((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.building_id, v.kind, v.valued_on)
      FROM public.building_valuations v JOIN owned_buildings b ON v.building_id = b.id), '[]'::jsonb),
    'building_loans', COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.building_id, l.created_at)
      FROM public.building_loans l JOIN owned_buildings b ON l.building_id = b.id), '[]'::jsonb)
  ) INTO snapshot;
  RETURN snapshot;
END;
$function$;

-- Runs after the main restore: adds asset records the account does not have, for its own buildings only.
CREATE FUNCTION public.owner_restore_building_assets(p_backup jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  added integer := 0;
  n integer;
BEGIN
  IF actor IS NULL OR NOT public.is_company_owner() OR public.is_managed_tenant() THEN
    RAISE EXCEPTION '백업과 복원은 대표 계정만 할 수 있습니다.' USING ERRCODE = '42501';
  END IF;
  IF p_backup ->> 'account_id' IS DISTINCT FROM actor::text THEN
    RAISE EXCEPTION '이 계정에서 만든 백업 파일을 선택해 주세요.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.building_assets (building_id, acquired_on, purchase_price, acquisition_tax, brokerage_fee, other_costs, memo, updated_at)
  SELECT r.building_id, r.acquired_on, r.purchase_price, r.acquisition_tax, r.brokerage_fee, r.other_costs, r.memo, COALESCE(r.updated_at, now())
  FROM jsonb_populate_recordset(NULL::public.building_assets, COALESCE(p_backup -> 'building_assets', '[]'::jsonb)) r
  JOIN public.buildings b ON b.id = r.building_id AND b.owner_id = actor
  ON CONFLICT (building_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT; added := added + n;

  INSERT INTO public.building_valuations (id, building_id, kind, valued_on, amount, memo, created_at)
  SELECT r.id, r.building_id, r.kind, r.valued_on, r.amount, r.memo, COALESCE(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.building_valuations, COALESCE(p_backup -> 'building_valuations', '[]'::jsonb)) r
  JOIN public.buildings b ON b.id = r.building_id AND b.owner_id = actor
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT; added := added + n;

  INSERT INTO public.building_loans (id, building_id, lender, principal, balance, annual_rate, started_on, matures_on, memo, created_at)
  SELECT r.id, r.building_id, r.lender, r.principal, r.balance, r.annual_rate, r.started_on, r.matures_on, r.memo, COALESCE(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.building_loans, COALESCE(p_backup -> 'building_loans', '[]'::jsonb)) r
  JOIN public.buildings b ON b.id = r.building_id AND b.owner_id = actor
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT; added := added + n;

  RETURN added;
END;
$$;
REVOKE ALL ON FUNCTION public.owner_restore_building_assets(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_restore_building_assets(jsonb) TO authenticated;

COMMIT;
