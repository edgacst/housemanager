BEGIN;

-- Owner backups now carry fee notices and the building, unit and lease fields added on 2026-11-30.
CREATE OR REPLACE FUNCTION public.owner_backup_snapshot()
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
    'contract_files', COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.contract_id, f.version) FROM owned_files f), '[]'::jsonb),
    'fee_notices', COALESCE((SELECT jsonb_agg(to_jsonb(n) - 'owner_id' ORDER BY n.payment_id)
      FROM public.fee_notices n JOIN owned_payments p ON n.payment_id = p.id WHERE n.owner_id = actor), '[]'::jsonb)
  ) INTO snapshot;
  RETURN snapshot;
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_apply_backup_restore(p_restore uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET housemanager.owner_backup_restore = 'on' AS $$
DECLARE
  actor uuid := auth.uid();
  manifest jsonb;
  inserted integer := 0;
  affected integer;
  new_payments uuid[];
  deleted_receipt record;
BEGIN
  SELECT r.snapshot INTO manifest FROM public.owner_backup_restores r
    WHERE r.id = p_restore AND r.owner_id = actor AND NOT public.is_managed_tenant() AND r.expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '복원 요청을 다시 시작해 주세요.' USING ERRCODE = '42501'; END IF;

  IF (SELECT count(*) FROM public.owner_backup_restore_files f WHERE f.restore_id = p_restore)
    <> jsonb_array_length(manifest -> 'contract_files') THEN
    RAISE EXCEPTION '백업에 포함된 계약서 첨부가 누락되었습니다.';
  END IF;

  -- Fields added after the first backup format are optional: an older file restores them as their defaults.
  INSERT INTO public.buildings (id, owner_id, name, address, building_type, memo, created_at, auto_invoice_enabled,
    fee_notice_account, fee_items, land_area, total_floor_area, structure, floors_above, floors_below, approved_on,
    parking_spaces, has_elevator, business_number)
  SELECT b.id, actor, b.name, b.address, b.building_type, b.memo, b.created_at, COALESCE(b.auto_invoice_enabled, false),
    COALESCE(b.fee_notice_account, ''), COALESCE(b.fee_items, '[]'::jsonb), b.land_area, b.total_floor_area, COALESCE(b.structure, ''),
    b.floors_above, b.floors_below, b.approved_on, b.parking_spaces, COALESCE(b.has_elevator, false), COALESCE(b.business_number, '')
  FROM jsonb_populate_recordset(NULL::public.buildings, manifest -> 'buildings') b
  ORDER BY b.id ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;

  INSERT INTO public.units (id, building_id, owner_id, room_number, floor, status, memo, created_at,
    exclusive_area, rooms, bathrooms, usage)
  SELECT u.id, u.building_id, actor, u.room_number, u.floor, u.status, u.memo, u.created_at,
    u.exclusive_area, u.rooms, u.bathrooms, COALESCE(u.usage, '')
  FROM jsonb_populate_recordset(NULL::public.units, manifest -> 'units') u
  JOIN public.buildings b ON b.id = u.building_id AND b.owner_id = actor
  ORDER BY u.id ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS affected = ROW_COUNT;
  inserted := inserted + affected;

  INSERT INTO public.contracts (id, unit_id, owner_id, tenant_name, tenant_phone, deposit, monthly_rent, maintenance_fee,
    start_date, end_date, payment_day, status, memo, created_at, renewal_status, renewal_history, terminated_on)
  SELECT c.id, c.unit_id, actor, c.tenant_name, c.tenant_phone, c.deposit, c.monthly_rent, c.maintenance_fee,
    c.start_date, c.end_date, c.payment_day, c.status, c.memo, c.created_at, c.renewal_status, c.renewal_history,
    CASE WHEN c.status = 'terminated' THEN c.terminated_on END
  FROM jsonb_populate_recordset(NULL::public.contracts, manifest -> 'contracts') c
  JOIN public.units u ON u.id = c.unit_id AND u.owner_id = actor
  JOIN public.buildings b ON b.id = u.building_id AND b.owner_id = actor
  WHERE NOT EXISTS (SELECT 1 FROM public.contracts saved WHERE saved.id = c.id)
  ORDER BY c.id ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS affected = ROW_COUNT;
  inserted := inserted + affected;

  IF EXISTS (
    SELECT 1 FROM jsonb_populate_recordset(NULL::public.buildings, manifest -> 'buildings') item
    WHERE NOT EXISTS (SELECT 1 FROM public.buildings b WHERE b.id = item.id AND b.owner_id = actor)
  ) OR EXISTS (
    SELECT 1 FROM jsonb_populate_recordset(NULL::public.units, manifest -> 'units') item
    WHERE NOT EXISTS (SELECT 1 FROM public.units u JOIN public.buildings b ON u.building_id = b.id
      WHERE u.id = item.id AND u.owner_id = actor AND b.owner_id = actor)
  ) OR EXISTS (
    SELECT 1 FROM jsonb_populate_recordset(NULL::public.contracts, manifest -> 'contracts') item
    WHERE NOT EXISTS (
      SELECT 1 FROM public.contracts c JOIN public.units u ON c.unit_id = u.id JOIN public.buildings b ON u.building_id = b.id
      WHERE c.id = item.id AND c.owner_id = actor AND u.owner_id = actor AND b.owner_id = actor)
  ) THEN
    RAISE EXCEPTION '백업에 현재 계정의 건물·호실·계약과 연결할 수 없는 자료가 있습니다.' USING ERRCODE = '42501';
  END IF;

  -- A contract in this set has been checked all the way through its building.
  IF EXISTS (
    WITH contract_ids AS (
      SELECT value ->> 'id' AS id FROM jsonb_array_elements(manifest -> 'contracts')
    ), contract_children AS (
      SELECT value ->> 'contract_id' AS id FROM jsonb_array_elements(manifest -> 'payments')
      UNION ALL SELECT value ->> 'contract_id' FROM jsonb_array_elements(manifest -> 'contract_checklists')
      UNION ALL SELECT value ->> 'contract_id' FROM jsonb_array_elements(manifest -> 'contract_deposit_settlements')
      UNION ALL SELECT value ->> 'contract_id' FROM jsonb_array_elements(manifest -> 'tenant_repairs')
      UNION ALL SELECT value ->> 'contract_id' FROM jsonb_array_elements(manifest -> 'contract_files')
    )
    SELECT 1 FROM contract_children child
    WHERE NOT EXISTS (SELECT 1 FROM contract_ids c WHERE c.id = child.id)
  ) OR EXISTS (
    WITH payment_ids AS (
      SELECT value ->> 'id' AS id FROM jsonb_array_elements(manifest -> 'payments')
    )
    SELECT 1 FROM jsonb_array_elements(manifest -> 'payment_receipts') AS receipt(value)
    WHERE NOT EXISTS (SELECT 1 FROM payment_ids p WHERE p.id = receipt.value ->> 'payment_id')
  ) OR EXISTS (
    WITH payment_ids AS (
      SELECT value ->> 'id' AS id FROM jsonb_array_elements(manifest -> 'payments')
    )
    SELECT 1 FROM jsonb_array_elements(COALESCE(manifest -> 'fee_notices', '[]'::jsonb)) AS notice(value)
    WHERE NOT EXISTS (SELECT 1 FROM payment_ids p WHERE p.id = notice.value ->> 'payment_id')
  ) OR EXISTS (
    SELECT 1 FROM jsonb_populate_recordset(NULL::public.expenses, manifest -> 'expenses') e
    LEFT JOIN public.buildings b ON b.id = e.building_id AND b.owner_id = actor
    LEFT JOIN public.units u ON u.id = e.unit_id AND u.building_id = b.id AND u.owner_id = actor
    WHERE b.id IS NULL OR (e.unit_id IS NOT NULL AND u.id IS NULL)
  ) THEN
    RAISE EXCEPTION '백업에 현재 계정의 임대 자료와 연결할 수 없는 기록이 있습니다.' USING ERRCODE = '42501';
  END IF;

  WITH added AS (
    INSERT INTO public.payments (id, contract_id, owner_id, period_ym, status, amount_paid, paid_at, memo, created_at,
      invoice_rent, invoice_fee, invoice_due_date, invoice_issued_at)
    SELECT p.id, p.contract_id, actor, p.period_ym, p.status, p.amount_paid, p.paid_at, p.memo, p.created_at,
      p.invoice_rent, p.invoice_fee, p.invoice_due_date, p.invoice_issued_at
    FROM jsonb_populate_recordset(NULL::public.payments, manifest -> 'payments') p
    ORDER BY p.id ON CONFLICT (contract_id, period_ym) DO NOTHING RETURNING id
  )
  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO new_payments FROM added;
  inserted := inserted + cardinality(new_payments);

  INSERT INTO public.payment_receipts (id, payment_id, amount_paid, paid_at, memo)
  SELECT r.id, r.payment_id, r.amount_paid, r.paid_at, r.memo
  FROM jsonb_populate_recordset(NULL::public.payment_receipts, manifest -> 'payment_receipts') r
  WHERE r.payment_id = ANY(new_payments)
  ORDER BY r.id;
  GET DIAGNOSTICS affected = ROW_COUNT;
  inserted := inserted + affected;

  IF EXISTS (
    SELECT 1 FROM public.payment_receipts r JOIN public.payments p ON p.id = r.payment_id
    WHERE r.payment_id = ANY(new_payments)
    GROUP BY p.id HAVING sum(r.amount_paid) <> p.amount_paid OR max(r.paid_at) IS DISTINCT FROM p.paid_at
  ) THEN
    RAISE EXCEPTION '백업의 입금 기록과 월별 수납액이 일치하지 않습니다.';
  END IF;

  -- Recover deleted items from a surviving payment whose current receipts still match the backup.
  FOR deleted_receipt IN
    WITH backups AS (
      SELECT * FROM jsonb_populate_recordset(NULL::public.payment_receipts, manifest -> 'payment_receipts')
    )
    SELECT r.id, r.amount_paid, r.paid_at, r.memo, p.contract_id, p.period_ym
    FROM backups r
    JOIN jsonb_populate_recordset(NULL::public.payments, manifest -> 'payments') saved ON saved.id = r.payment_id
    JOIN public.payments p ON (p.id, p.contract_id, p.period_ym) = (saved.id, saved.contract_id, saved.period_ym)
      AND p.owner_id = actor
    WHERE p.id <> ALL(new_payments) AND r.paid_at IS NOT NULL AND p.amount_paid < saved.amount_paid
      AND NOT EXISTS (SELECT 1 FROM public.payment_receipts current_items WHERE current_items.id = r.id)
      AND (p.amount_paid = 0 OR EXISTS (SELECT 1 FROM public.payment_receipts current_items WHERE current_items.payment_id = p.id))
      AND NOT EXISTS (
        SELECT 1 FROM public.payment_receipts current_items WHERE current_items.payment_id = p.id AND NOT EXISTS (
          SELECT 1 FROM backups original WHERE original.id = current_items.id AND original.payment_id = p.id
            AND original.amount_paid = current_items.amount_paid AND original.paid_at IS NOT DISTINCT FROM current_items.paid_at)
      )
    ORDER BY p.id, r.paid_at, r.id
  LOOP
    PERFORM public.save_payment_receipt(deleted_receipt.contract_id, deleted_receipt.period_ym, 'add', deleted_receipt.id,
      deleted_receipt.amount_paid, deleted_receipt.paid_at, deleted_receipt.memo);
    inserted := inserted + 1;
  END LOOP;

  INSERT INTO public.expenses (id, owner_id, building_id, unit_id, expense_date, category, amount, memo, created_at)
  SELECT e.id, actor, e.building_id, e.unit_id, e.expense_date, e.category, e.amount, e.memo, e.created_at
  FROM jsonb_populate_recordset(NULL::public.expenses, manifest -> 'expenses') e
  ORDER BY e.id ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS affected = ROW_COUNT;
  inserted := inserted + affected;

  INSERT INTO public.contract_checklists (contract_id, phase, checked, notes)
  SELECT k.contract_id, k.phase, k.checked, k.notes
    FROM jsonb_populate_recordset(NULL::public.contract_checklists, manifest -> 'contract_checklists') k
    ORDER BY k.contract_id, k.phase ON CONFLICT (contract_id, phase) DO NOTHING;
  GET DIAGNOSTICS affected = ROW_COUNT;
  inserted := inserted + affected;

  INSERT INTO public.contract_deposit_settlements (contract_id, deposit_amount, arrears, repair_cost, other_cost, notes, updated_at, report_details)
  SELECT d.contract_id, d.deposit_amount, d.arrears, d.repair_cost, d.other_cost, d.notes, d.updated_at, d.report_details
    FROM jsonb_populate_recordset(NULL::public.contract_deposit_settlements, manifest -> 'contract_deposit_settlements') d
    ORDER BY d.contract_id ON CONFLICT (contract_id) DO NOTHING;
  GET DIAGNOSTICS affected = ROW_COUNT;
  inserted := inserted + affected;

  INSERT INTO public.tenant_repairs (id, contract_id, title, description, status, created_at)
  SELECT r.id, r.contract_id, r.title, r.description, r.status, r.created_at
    FROM jsonb_populate_recordset(NULL::public.tenant_repairs, manifest -> 'tenant_repairs') r
    ORDER BY r.id ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS affected = ROW_COUNT;
  inserted := inserted + affected;

  INSERT INTO public.contract_files AS current_file (id, contract_id, version, file_name, content_type, byte_size, created_at, content)
  SELECT f.id, f.contract_id, f.version, f.file_name, f.content_type, f.byte_size, f.created_at, upload.content
    FROM jsonb_populate_recordset(NULL::public.contract_files, manifest -> 'contract_files') f
    JOIN public.owner_backup_restore_files upload ON upload.restore_id = p_restore AND upload.file_id = f.id
    ORDER BY f.id ON CONFLICT (id) DO UPDATE
      SET file_name = EXCLUDED.file_name, content_type = EXCLUDED.content_type,
        byte_size = EXCLUDED.byte_size, content = EXCLUDED.content, shared_link_id = NULL
      WHERE current_file.content IS NULL AND current_file.contract_id = EXCLUDED.contract_id AND current_file.version = EXCLUDED.version;
  GET DIAGNOSTICS affected = ROW_COUNT;
  inserted := inserted + affected;

  -- Fee notices: restore a missing notice for a payment of this account that still has its invoice.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(manifest -> 'fee_notices', '[]'::jsonb)) AS notice(value)
    WHERE jsonb_typeof(notice.value -> 'items') IS DISTINCT FROM 'array'
      OR jsonb_array_length(notice.value -> 'items') NOT BETWEEN 1 AND 20
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(notice.value -> 'items') item WHERE NOT public.fee_item_valid(item))
  ) THEN
    RAISE EXCEPTION '백업의 관리비 고지서 항목을 확인할 수 없습니다.';
  END IF;
  INSERT INTO public.fee_notices (payment_id, owner_id, items, payment_account, memo, issued_at)
  SELECT n.payment_id, actor, (SELECT jsonb_agg(public.fee_item_clean(item) ORDER BY position)
      FROM jsonb_array_elements(n.items) WITH ORDINALITY AS lines(item, position)),
    left(COALESCE(n.payment_account, ''), 100), left(COALESCE(n.memo, ''), 500), COALESCE(n.issued_at, now())
  FROM jsonb_populate_recordset(NULL::public.fee_notices, COALESCE(manifest -> 'fee_notices', '[]'::jsonb)) n
  JOIN public.payments p ON p.id = n.payment_id AND p.owner_id = actor AND p.invoice_issued_at IS NOT NULL
  ORDER BY n.payment_id ON CONFLICT (payment_id) DO NOTHING;
  GET DIAGNOSTICS affected = ROW_COUNT;
  inserted := inserted + affected;

  DELETE FROM public.owner_backup_restores WHERE id = p_restore;
  RETURN inserted;
EXCEPTION
  WHEN unique_violation OR exclusion_violation THEN
    RAISE EXCEPTION '백업 자료가 현재 등록된 호실·계약·납부 또는 계약서와 충돌합니다. 현재 자료를 확인해 주세요.';
  WHEN check_violation OR foreign_key_violation OR not_null_violation OR data_exception THEN
    RAISE EXCEPTION '백업 자료를 확인할 수 없어 복원을 완료하지 못했습니다.';
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
