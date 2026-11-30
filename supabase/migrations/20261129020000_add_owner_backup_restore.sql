BEGIN;

CREATE TABLE public.owner_backup_restores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  snapshot jsonb NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '1 hour'
);
CREATE INDEX owner_backup_restores_expiry_idx ON public.owner_backup_restores (expires_at);

CREATE TABLE public.owner_backup_restore_files (
  restore_id uuid NOT NULL REFERENCES public.owner_backup_restores(id) ON DELETE CASCADE,
  file_id uuid NOT NULL,
  content bytea NOT NULL,
  PRIMARY KEY (restore_id, file_id)
);
ALTER TABLE public.owner_backup_restores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.owner_backup_restore_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.owner_backup_restores, public.owner_backup_restore_files FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.owner_begin_backup_restore(p_backup jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  restore_id uuid;
BEGIN
  IF actor IS NULL OR public.is_managed_tenant() THEN
    RAISE EXCEPTION '임대인 계정으로 로그인해 주세요.' USING ERRCODE = '42501';
  END IF;
  IF p_backup ->> 'account_id' IS DISTINCT FROM actor::text THEN
    RAISE EXCEPTION '이 계정에서 만든 백업 파일을 선택해 주세요.' USING ERRCODE = '42501';
  END IF;
  IF p_backup ->> 'format' IS DISTINCT FROM 'housemanager.owner-backup'
    OR p_backup -> 'version' IS DISTINCT FROM '1'::jsonb
    OR octet_length(p_backup::text) > 33554432
    OR EXISTS (SELECT 1 FROM unnest(ARRAY['buildings', 'units', 'contracts', 'payments', 'payment_receipts',
      'expenses', 'contract_checklists', 'contract_deposit_settlements', 'tenant_repairs', 'contract_files']) AS section(name)
      WHERE jsonb_typeof(p_backup -> section.name) IS DISTINCT FROM 'array') THEN
    RAISE EXCEPTION '지원하는 하우스매니저 백업 파일을 선택해 주세요.';
  END IF;
  IF jsonb_array_length(p_backup -> 'contract_files') > 65533 OR EXISTS (
    SELECT 1 FROM jsonb_populate_recordset(NULL::public.contract_files, p_backup -> 'contract_files') f
    WHERE f.id IS NULL OR f.contract_id IS NULL OR f.byte_size IS NULL OR f.byte_size NOT BETWEEN 1 AND 10485760
      OR f.file_name IS NULL OR char_length(btrim(f.file_name)) NOT BETWEEN 1 AND 160
      OR f.file_name ~ '[[:cntrl:]/]' OR position(chr(92) IN f.file_name) > 0
      OR f.content_type IS NULL OR f.content_type NOT IN ('application/pdf', 'image/jpeg', 'image/png')
  ) OR EXISTS (
    SELECT 1 FROM jsonb_populate_recordset(NULL::public.contract_files, p_backup -> 'contract_files') f
    GROUP BY f.id HAVING count(*) > 1
  ) OR (SELECT sum(f.byte_size) FROM jsonb_populate_recordset(NULL::public.contract_files, p_backup -> 'contract_files') f) > 4294967295 THEN
    RAISE EXCEPTION '백업의 계약서 첨부 정보를 확인해 주세요.';
  END IF;

  DELETE FROM public.owner_backup_restores WHERE expires_at <= now();
  INSERT INTO public.owner_backup_restores (owner_id, snapshot) VALUES (actor, p_backup) RETURNING id INTO restore_id;
  RETURN restore_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION '이 계정에서 진행 중인 복원이 있습니다. 다른 탭을 확인해 주세요.';
END;
$$;

CREATE FUNCTION public.owner_stage_backup_file(p_restore uuid, p_file uuid, p_base64 text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  manifest jsonb;
  attachment public.contract_files;
  file_bytes bytea;
BEGIN
  SELECT r.snapshot INTO manifest FROM public.owner_backup_restores r
    WHERE r.id = p_restore AND r.owner_id = auth.uid() AND NOT public.is_managed_tenant() AND r.expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '복원 요청을 다시 시작해 주세요.' USING ERRCODE = '42501'; END IF;

  SELECT f.* INTO attachment FROM jsonb_populate_recordset(NULL::public.contract_files, manifest -> 'contract_files') f WHERE f.id = p_file;
  IF NOT FOUND OR p_base64 IS NULL OR char_length(p_base64) > 13981016 THEN
    RAISE EXCEPTION '백업의 계약서 첨부 정보를 확인해 주세요.';
  END IF;
  file_bytes := decode(p_base64, 'base64');
  IF attachment.byte_size IS DISTINCT FROM octet_length(file_bytes) OR NOT COALESCE(CASE attachment.content_type
    WHEN 'application/pdf' THEN lower(attachment.file_name) LIKE '%.pdf' AND substring(file_bytes FROM 1 FOR 5) = decode('255044462d', 'hex')
    WHEN 'image/jpeg' THEN lower(attachment.file_name) ~ '\.jpe?g$' AND substring(file_bytes FROM 1 FOR 3) = decode('ffd8ff', 'hex')
    WHEN 'image/png' THEN lower(attachment.file_name) LIKE '%.png' AND substring(file_bytes FROM 1 FOR 8) = decode('89504e470d0a1a0a', 'hex')
    ELSE false END, false) THEN
    RAISE EXCEPTION '백업의 계약서 첨부가 올바르지 않습니다.';
  END IF;
  INSERT INTO public.owner_backup_restore_files (restore_id, file_id, content) VALUES (p_restore, p_file, file_bytes)
    ON CONFLICT (restore_id, file_id) DO UPDATE SET content = EXCLUDED.content;
  UPDATE public.owner_backup_restores SET expires_at = now() + interval '1 hour' WHERE id = p_restore;
END;
$$;

CREATE FUNCTION public.owner_cancel_backup_restore(p_restore uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.owner_backup_restores WHERE id = p_restore AND owner_id = auth.uid();
$$;

CREATE FUNCTION public.owner_apply_backup_restore(p_restore uuid)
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

  INSERT INTO public.buildings (id, owner_id, name, address, building_type, memo, created_at, auto_invoice_enabled)
  SELECT b.id, actor, b.name, b.address, b.building_type, b.memo, b.created_at, b.auto_invoice_enabled
  FROM jsonb_populate_recordset(NULL::public.buildings, manifest -> 'buildings') b
  ORDER BY b.id ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;

  INSERT INTO public.units (id, building_id, owner_id, room_number, floor, status, memo, created_at)
  SELECT u.id, u.building_id, actor, u.room_number, u.floor, u.status, u.memo, u.created_at
  FROM jsonb_populate_recordset(NULL::public.units, manifest -> 'units') u
  JOIN public.buildings b ON b.id = u.building_id AND b.owner_id = actor
  ORDER BY u.id ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS affected = ROW_COUNT;
  inserted := inserted + affected;

  INSERT INTO public.contracts (id, unit_id, owner_id, tenant_name, tenant_phone, deposit, monthly_rent, maintenance_fee,
    start_date, end_date, payment_day, status, memo, created_at, renewal_status, renewal_history)
  SELECT c.id, c.unit_id, actor, c.tenant_name, c.tenant_phone, c.deposit, c.monthly_rent, c.maintenance_fee,
    c.start_date, c.end_date, c.payment_day, c.status, c.memo, c.created_at, c.renewal_status, c.renewal_history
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

  DELETE FROM public.owner_backup_restores WHERE id = p_restore;
  RETURN inserted;
EXCEPTION
  WHEN unique_violation OR exclusion_violation THEN
    RAISE EXCEPTION '백업 자료가 현재 등록된 호실·계약·납부 또는 계약서와 충돌합니다. 현재 자료를 확인해 주세요.';
  WHEN check_violation OR foreign_key_violation OR not_null_violation OR data_exception THEN
    RAISE EXCEPTION '백업 자료를 확인할 수 없어 복원을 완료하지 못했습니다.';
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_device_push(p_recipient uuid, p_kind text)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_setting('housemanager.owner_backup_restore', true) = 'on' THEN RETURN; END IF;
  PERFORM public.record_device_notice(p_recipient, p_kind);
  INSERT INTO public.device_push_deliveries (subscription_id, kind)
  SELECT s.id, p_kind FROM public.device_push_subscriptions s WHERE s.user_id = p_recipient
  ORDER BY s.id FOR KEY SHARE OF s;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_begin_backup_restore(jsonb), public.owner_stage_backup_file(uuid, uuid, text),
  public.owner_apply_backup_restore(uuid), public.owner_cancel_backup_restore(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.owner_begin_backup_restore(jsonb), public.owner_stage_backup_file(uuid, uuid, text),
  public.owner_apply_backup_restore(uuid), public.owner_cancel_backup_restore(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
