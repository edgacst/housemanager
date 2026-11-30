BEGIN;

CREATE FUNCTION public.owner_backup_snapshot()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  snapshot jsonb;
BEGIN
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
    'contract_files', COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.contract_id, f.version) FROM owned_files f), '[]'::jsonb)
  ) INTO snapshot;
  RETURN snapshot;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_backup_snapshot() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.owner_backup_snapshot() TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
