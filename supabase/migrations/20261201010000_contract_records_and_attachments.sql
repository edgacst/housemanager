BEGIN;

-- Contract records (spec p.1-2): fixed date (확정일자), move-in report (전입신고), special terms,
-- the tenant's emergency contact and occupation.
ALTER TABLE public.contracts
  ADD COLUMN fixed_date date,
  ADD COLUMN move_in_reported_on date,
  ADD COLUMN special_terms text NOT NULL DEFAULT '' CHECK (char_length(special_terms) <= 4000),
  ADD COLUMN emergency_contact_name text NOT NULL DEFAULT '' CHECK (char_length(emergency_contact_name) <= 50),
  ADD COLUMN emergency_contact_phone text NOT NULL DEFAULT '' CHECK (char_length(emergency_contact_phone) <= 30),
  ADD COLUMN tenant_occupation text NOT NULL DEFAULT '' CHECK (char_length(tenant_occupation) <= 50);

GRANT SELECT (fixed_date, move_in_reported_on, special_terms, emergency_contact_name, emergency_contact_phone, tenant_occupation),
  INSERT (fixed_date, move_in_reported_on, special_terms, emergency_contact_name, emergency_contact_phone, tenant_occupation),
  UPDATE (fixed_date, move_in_reported_on, special_terms, emergency_contact_name, emergency_contact_phone, tenant_occupation)
  ON public.contracts TO authenticated;

-- Shared file check: name, size and the file's first bytes must match the declared type.
CREATE FUNCTION public.attachment_bytes(p_file_name text, p_content_type text, p_base64 text, p_max_bytes integer, p_allowed text[])
RETURNS bytea LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  content bytea;
BEGIN
  IF p_file_name IS NULL OR char_length(btrim(p_file_name)) NOT BETWEEN 1 AND 160
    OR p_file_name ~ '[[:cntrl:]/]' OR position(chr(92) IN p_file_name) > 0 THEN
    RAISE EXCEPTION '파일 이름이 올바르지 않습니다.';
  END IF;
  IF NOT (p_content_type = ANY (p_allowed)) THEN
    RAISE EXCEPTION '올릴 수 없는 파일 형식입니다.';
  END IF;
  IF p_base64 IS NULL OR char_length(p_base64) > (p_max_bytes / 3 + 1) * 4 + 8 THEN
    RAISE EXCEPTION '파일은 %MB까지 올릴 수 있습니다.', p_max_bytes / 1048576;
  END IF;
  content := decode(p_base64, 'base64');
  IF octet_length(content) NOT BETWEEN 1 AND p_max_bytes THEN
    RAISE EXCEPTION '파일은 %MB까지 올릴 수 있습니다.', p_max_bytes / 1048576;
  END IF;
  IF NOT COALESCE(CASE p_content_type
    WHEN 'application/pdf' THEN lower(p_file_name) LIKE '%.pdf' AND substring(content FROM 1 FOR 5) = decode('255044462d', 'hex')
    WHEN 'image/jpeg' THEN lower(p_file_name) ~ '\.jpe?g$' AND substring(content FROM 1 FOR 3) = decode('ffd8ff', 'hex')
    WHEN 'image/png' THEN lower(p_file_name) LIKE '%.png' AND substring(content FROM 1 FOR 8) = decode('89504e470d0a1a0a', 'hex')
    ELSE false END, false) THEN
    RAISE EXCEPTION '파일 형식과 내용이 맞지 않습니다. 파일을 확인해 주세요.';
  END IF;
  RETURN content;
END;
$$;
REVOKE ALL ON FUNCTION public.attachment_bytes(text, text, text, integer, text[]) FROM PUBLIC, anon, authenticated;

-- Repair photos: the tenant attaches up to 3 photos (JPG/PNG, 5MB each) to a repair request.
CREATE TABLE public.repair_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  repair_id uuid NOT NULL REFERENCES public.tenant_repairs(id) ON DELETE CASCADE,
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 160),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png')),
  content bytea NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880 AND byte_size = octet_length(content)),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX repair_photos_repair_idx ON public.repair_photos (repair_id);
ALTER TABLE public.repair_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repair_photos FROM PUBLIC, anon, authenticated;

-- The repair's tenant, or company accounts that can view the contract.
CREATE FUNCTION public.repair_access(p_repair uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tenant_repairs r
    WHERE r.id = p_repair AND (
      public.contract_access(r.contract_id, 'view')
      OR EXISTS (SELECT 1 FROM public.tenant_portal_links l WHERE l.contract_id = r.contract_id AND l.tenant_id = auth.uid())
    )
  );
$$;

CREATE FUNCTION public.tenant_add_repair_photo(p_repair uuid, p_file_name text, p_content_type text, p_base64 text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  new_id uuid;
  content bytea;
BEGIN
  PERFORM 1 FROM public.tenant_repairs r
  WHERE r.id = p_repair AND r.status <> 'completed'
    AND EXISTS (SELECT 1 FROM public.tenant_portal_links l WHERE l.contract_id = r.contract_id AND l.tenant_id = auth.uid())
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '사진을 붙일 수 있는 수리 요청이 아닙니다.' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(*) FROM public.repair_photos WHERE repair_id = p_repair) >= 3 THEN
    RAISE EXCEPTION '수리 요청 하나에 사진은 3장까지 붙일 수 있습니다.';
  END IF;
  content := public.attachment_bytes(p_file_name, p_content_type, p_base64, 5242880, ARRAY['image/jpeg', 'image/png']);
  INSERT INTO public.repair_photos (repair_id, file_name, content_type, content, byte_size)
  VALUES (p_repair, btrim(p_file_name), p_content_type, content, octet_length(content)) RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

CREATE FUNCTION public.repair_photo_list(p_repair uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'file_name', p.file_name, 'content_type', p.content_type,
    'byte_size', p.byte_size, 'created_at', p.created_at) ORDER BY p.created_at, p.id), '[]'::jsonb)
  FROM public.repair_photos p WHERE p.repair_id = p_repair AND public.repair_access(p_repair);
$$;

CREATE FUNCTION public.repair_photo_download(p_photo uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  data text;
BEGIN
  SELECT encode(p.content, 'base64') INTO data FROM public.repair_photos p WHERE p.id = p_photo AND public.repair_access(p.repair_id);
  IF NOT FOUND THEN RAISE EXCEPTION '사진을 볼 권한이 없거나 사진이 삭제되었습니다.' USING ERRCODE = '42501'; END IF;
  RETURN data;
END;
$$;

-- Expense evidence (영수증·세금계산서 등): up to 5 files per expense, PDF/JPG/PNG, 10MB each.
CREATE TABLE public.expense_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL REFERENCES public.expenses(id) ON DELETE CASCADE,
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 160),
  content_type text NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  content bytea NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 10485760 AND byte_size = octet_length(content)),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX expense_files_expense_idx ON public.expense_files (expense_id);
ALTER TABLE public.expense_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.expense_files FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.expense_access(p_expense uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = p_expense AND public.building_access(e.building_id, p_permission));
$$;

CREATE FUNCTION public.owner_upload_expense_file(p_expense uuid, p_file_name text, p_content_type text, p_base64 text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  new_id uuid;
  content bytea;
BEGIN
  PERFORM 1 FROM public.expenses WHERE id = p_expense AND public.expense_access(id, 'expenses') FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '이 지출에 증빙을 올릴 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(*) FROM public.expense_files WHERE expense_id = p_expense) >= 5 THEN
    RAISE EXCEPTION '지출 하나에 증빙 파일은 5개까지 올릴 수 있습니다.';
  END IF;
  content := public.attachment_bytes(p_file_name, p_content_type, p_base64, 10485760, ARRAY['application/pdf', 'image/jpeg', 'image/png']);
  INSERT INTO public.expense_files (expense_id, file_name, content_type, content, byte_size)
  VALUES (p_expense, btrim(p_file_name), p_content_type, content, octet_length(content)) RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

CREATE FUNCTION public.expense_file_list(p_expense uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', f.id, 'file_name', f.file_name, 'content_type', f.content_type,
    'byte_size', f.byte_size, 'created_at', f.created_at) ORDER BY f.created_at, f.id), '[]'::jsonb)
  FROM public.expense_files f WHERE f.expense_id = p_expense AND public.expense_access(p_expense, 'view');
$$;

CREATE FUNCTION public.expense_file_download(p_file uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  data text;
BEGIN
  SELECT encode(f.content, 'base64') INTO data FROM public.expense_files f WHERE f.id = p_file AND public.expense_access(f.expense_id, 'view');
  IF NOT FOUND THEN RAISE EXCEPTION '증빙 파일을 볼 권한이 없거나 파일이 삭제되었습니다.' USING ERRCODE = '42501'; END IF;
  RETURN data;
END;
$$;

CREATE FUNCTION public.owner_delete_expense_file(p_file uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.expense_files f WHERE f.id = p_file AND public.expense_access(f.expense_id, 'expenses');
  IF NOT FOUND THEN RAISE EXCEPTION '증빙 파일을 지울 권한이 없거나 이미 삭제되었습니다.' USING ERRCODE = '42501'; END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.repair_access(uuid), public.tenant_add_repair_photo(uuid, text, text, text),
  public.repair_photo_list(uuid), public.repair_photo_download(uuid), public.expense_access(uuid, text),
  public.owner_upload_expense_file(uuid, text, text, text), public.expense_file_list(uuid),
  public.expense_file_download(uuid), public.owner_delete_expense_file(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.repair_access(uuid), public.tenant_add_repair_photo(uuid, text, text, text),
  public.repair_photo_list(uuid), public.repair_photo_download(uuid), public.expense_access(uuid, text),
  public.owner_upload_expense_file(uuid, text, text, text), public.expense_file_list(uuid),
  public.expense_file_download(uuid), public.owner_delete_expense_file(uuid) TO authenticated;

-- Backups already hold every contract column (to_jsonb); restore now writes the new ones back too.
CREATE OR REPLACE FUNCTION public.owner_apply_backup_restore(p_restore uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET "housemanager.owner_backup_restore" TO 'on'
AS $function$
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

  INSERT INTO public.contracts (id, unit_id, owner_id, tenant_name, tenant_phone, tenant_email, deposit, monthly_rent, maintenance_fee,
    start_date, end_date, payment_day, status, memo, created_at, renewal_status, renewal_history, terminated_on,
    fixed_date, move_in_reported_on, special_terms, emergency_contact_name, emergency_contact_phone, tenant_occupation)
  SELECT c.id, c.unit_id, actor, c.tenant_name, c.tenant_phone, COALESCE(c.tenant_email, ''), c.deposit, c.monthly_rent, c.maintenance_fee,
    c.start_date, c.end_date, c.payment_day, c.status, c.memo, c.created_at, c.renewal_status, c.renewal_history,
    CASE WHEN c.status = 'terminated' THEN c.terminated_on END,
    c.fixed_date, c.move_in_reported_on, left(COALESCE(c.special_terms, ''), 4000), left(COALESCE(c.emergency_contact_name, ''), 50),
    left(COALESCE(c.emergency_contact_phone, ''), 30), left(COALESCE(c.tenant_occupation, ''), 50)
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
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
