BEGIN;

-- Team members, phase 2: the functions the screens call check role permissions instead of "the signed-in
-- user is the owner". Functions built on is_contract_landlord already follow the manage permission.

-- Same check as building_access, for service calls that pass the acting account explicitly.
CREATE FUNCTION public.actor_building_access(p_actor uuid, p_building uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.buildings b
    WHERE b.id = p_building AND (
      b.owner_id = p_actor
      OR EXISTS (
        SELECT 1 FROM public.team_members m
        WHERE m.member_id = p_actor AND m.owner_id = b.owner_id
          AND public.team_role_allows(m.role, p_permission)
          AND (m.all_buildings OR b.id = ANY (m.building_ids))
      )
    )
  );
$$;

-- Company-wide work (e.g. issuing every building's invoices): the owner, or a member with the permission on all buildings.
CREATE FUNCTION public.company_wide_access(p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_company_owner() OR EXISTS (
    SELECT 1 FROM public.team_members m
    WHERE m.member_id = auth.uid() AND m.all_buildings AND public.team_role_allows(m.role, p_permission));
$$;

REVOKE ALL ON FUNCTION public.actor_building_access(uuid, uuid, text), public.company_wide_access(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.company_wide_access(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.actor_building_access(uuid, uuid, text) TO service_role;

-- payment_receipt_owner
CREATE OR REPLACE FUNCTION public.payment_receipt_owner(p_contract uuid, p_month text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  owner uuid;
BEGIN
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR p_month < '0001-01' OR p_month > to_char(today, 'YYYY-MM') THEN
    RAISE EXCEPTION '납부 대상 월을 확인해 주세요.';
  END IF;
  IF actor IS NULL OR public.is_managed_tenant() THEN
    RAISE EXCEPTION '이 계약의 입금 처리 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  SELECT b.owner_id INTO owner
  FROM public.contracts c JOIN public.units u ON u.id = c.unit_id JOIN public.buildings b ON b.id = u.building_id
  WHERE c.id = p_contract AND (b.owner_id = actor OR public.contract_access(c.id, 'payments') OR (
    p_month = to_char(today, 'YYYY-MM') AND c.status = 'active' AND c.start_date <= today
    AND c.end_date >= date_trunc('month', today)::date
    AND EXISTS (SELECT 1 FROM public.building_staff s WHERE s.building_id = b.id AND s.member_id = actor AND s.role = 'operator')
  )) FOR SHARE OF c, u, b;
  IF NOT FOUND THEN RAISE EXCEPTION '이 계약의 입금 처리 권한이 없습니다.' USING ERRCODE = '42501'; END IF;
  RETURN owner;
END;
$function$;

-- payment_receipt_context
CREATE OR REPLACE FUNCTION public.payment_receipt_context(p_contract uuid, p_month text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  month_start date;
  can_manage_notes boolean;
BEGIN
  PERFORM public.payment_receipt_owner(p_contract, p_month);
  can_manage_notes := public.contract_access(p_contract, 'payments');
  month_start := (p_month || '-01')::date;
  RETURN (
    SELECT jsonb_build_object(
      'charged', charged.amount,
      'received', CASE WHEN p.status IN ('paid', 'partial') THEN greatest(p.amount_paid, 0) ELSE 0 END,
      'remaining', CASE WHEN p.status = 'paid' THEN 0 ELSE greatest(0, charged.amount -
        CASE WHEN p.status = 'partial' THEN greatest(p.amount_paid, 0) ELSE 0 END) END,
      'due_date', COALESCE(p.invoice_due_date, greatest(c.start_date,
        least(month_start + (c.payment_day - 1), (month_start + interval '1 month - 1 day')::date))),
      'can_manage_notes', can_manage_notes,
      'receipts', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'amount_paid', r.amount_paid,
        'paid_at', r.paid_at, 'memo', CASE WHEN can_manage_notes THEN r.memo ELSE '' END) ORDER BY r.paid_at DESC NULLS LAST, r.id)
        FROM public.payment_cash_receipts r WHERE r.payment_id = p.id), '[]'::jsonb)
    ) FROM public.contracts c
    LEFT JOIN public.payments p ON p.contract_id = c.id AND p.period_ym = p_month
    CROSS JOIN LATERAL public.payment_receipt_charge_for_month(p, c, p_month) charged(amount) WHERE c.id = p_contract
  );
END;
$function$;

-- save_payment_receipt
CREATE OR REPLACE FUNCTION public.save_payment_receipt(p_contract uuid, p_month text, p_action text, p_id uuid, p_amount integer DEFAULT NULL::integer, p_date date DEFAULT NULL::date, p_memo text DEFAULT ''::text, p_previous jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  owner uuid;
  can_manage_notes boolean;
  lease public.contracts;
  bill public.payments;
  entry public.payment_receipts;
  charged bigint;
  total bigint;
  latest date;
  memo_text text := btrim(COALESCE(p_memo, ''));
BEGIN
  owner := public.payment_receipt_owner(p_contract, p_month);
  can_manage_notes := public.contract_access(p_contract, 'payments');
  IF p_id IS NULL OR p_action IS NULL OR p_action NOT IN ('add', 'edit', 'remove') THEN
    RAISE EXCEPTION '입금 기록을 확인해 주세요.';
  END IF;
  IF p_action <> 'remove' AND (p_amount IS NULL OR p_amount <= 0 OR p_date IS NULL OR p_date > today) THEN
    RAISE EXCEPTION '입금 금액과 오늘 또는 이전 입금일을 입력해 주세요.';
  END IF;
  SELECT * INTO lease FROM public.contracts WHERE id = p_contract;
  IF p_action = 'add' AND NOT EXISTS (SELECT 1 FROM public.payments WHERE contract_id = p_contract AND period_ym = p_month) THEN
    IF p_month < to_char(lease.start_date, 'YYYY-MM') OR p_month > to_char(lease.end_date, 'YYYY-MM') THEN
      RAISE EXCEPTION '계약 기간에 해당하는 월을 선택해 주세요.';
    END IF;
    INSERT INTO public.payments (contract_id, owner_id, period_ym) VALUES (p_contract, owner, p_month)
      ON CONFLICT (contract_id, period_ym) DO NOTHING;
  END IF;
  SELECT * INTO bill FROM public.payments WHERE contract_id = p_contract AND period_ym = p_month FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '납부 기록을 찾을 수 없습니다.'; END IF;

  IF bill.status IN ('paid', 'partial') AND bill.amount_paid > 0 THEN
    INSERT INTO public.payment_receipts (id, payment_id, amount_paid, paid_at, memo)
      SELECT bill.id, bill.id, bill.amount_paid, bill.paid_at, bill.memo
      WHERE NOT EXISTS (SELECT 1 FROM public.payment_receipts r WHERE r.payment_id = bill.id);
  END IF;

  SELECT * INTO entry FROM public.payment_receipts WHERE id = p_id AND payment_id = bill.id;
  IF NOT can_manage_notes THEN memo_text := COALESCE(entry.memo, ''); END IF;
  IF (p_action = 'remove' AND entry.id IS NULL) OR
    (p_action <> 'remove' AND entry.id IS NOT NULL AND
      (entry.amount_paid, entry.paid_at, entry.memo) IS NOT DISTINCT FROM (p_amount, p_date, memo_text)) THEN
    RETURN public.payment_receipt_context(p_contract, p_month);
  END IF;

  IF p_action = 'add' THEN
    IF entry.id IS NOT NULL THEN RAISE EXCEPTION '이미 저장된 요청입니다. 목록을 다시 확인해 주세요.'; END IF;
    INSERT INTO public.payment_receipts (id, payment_id, amount_paid, paid_at, memo)
      VALUES (p_id, bill.id, p_amount, p_date, memo_text);
  ELSE
    IF entry.id IS NULL OR p_previous IS DISTINCT FROM jsonb_build_object('id', entry.id,
      'amount_paid', entry.amount_paid, 'paid_at', entry.paid_at, 'memo', CASE WHEN can_manage_notes THEN entry.memo ELSE '' END) THEN
      RAISE EXCEPTION '입금 기록이 바뀌었습니다. 다시 불러온 뒤 수정해 주세요.';
    END IF;
    IF p_action = 'edit' THEN
      UPDATE public.payment_receipts SET amount_paid = p_amount, paid_at = p_date, memo = memo_text WHERE id = entry.id;
    ELSE
      DELETE FROM public.payment_receipts WHERE id = entry.id;
    END IF;
  END IF;

  charged := public.payment_receipt_charge(bill, lease);
  SELECT COALESCE(sum(r.amount_paid), 0), max(r.paid_at) INTO total, latest
    FROM public.payment_receipts r WHERE r.payment_id = bill.id;
  IF total > 2147483647 OR total > greatest(charged, bill.amount_paid) THEN
    RAISE EXCEPTION '입금 합계가 납부할 금액을 초과합니다. 남은 금액을 확인해 주세요.';
  END IF;
  IF total > 0 AND latest IS NULL THEN
    RAISE EXCEPTION '날짜가 없는 기존 입금의 입금일부터 입력해 주세요.';
  END IF;
  UPDATE public.payments SET amount_paid = total::integer, paid_at = latest,
    status = CASE WHEN total = 0 THEN 'unpaid' WHEN total >= charged THEN 'paid' ELSE 'partial' END
    WHERE id = bill.id;
  RETURN public.payment_receipt_context(p_contract, p_month);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION '입금 기록이 바뀌었습니다. 다시 불러온 뒤 시도해 주세요.';
END;
$function$;

-- tenant_account_owner_target
CREATE OR REPLACE FUNCTION public.tenant_account_owner_target(p_actor uuid, p_contract uuid, p_username text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  target uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.contracts c JOIN public.units u ON u.id = c.unit_id
    JOIN public.buildings b ON b.id = u.building_id WHERE c.id = p_contract AND public.actor_building_access(p_actor, b.id, 'manage')) THEN
    RAISE EXCEPTION '이 계약에 접근할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  IF p_username IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE contract_id = p_contract) THEN
      RAISE EXCEPTION '이미 연결된 계정이 있습니다.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.managed_tenant_accounts WHERE username = p_username) THEN
      RAISE EXCEPTION '이미 사용 중인 아이디입니다.' USING ERRCODE = '23505';
    END IF;
    RETURN NULL;
  END IF;
  SELECT tenant_id INTO target FROM public.managed_tenant_accounts WHERE contract_id = p_contract;
  IF NOT FOUND THEN RAISE EXCEPTION '이 계약에 발급된 계정이 없습니다.'; END IF;
  RETURN target;
END;
$function$;

-- account_portal_context
CREATE OR REPLACE FUNCTION public.account_portal_context()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'owns_buildings', EXISTS (SELECT 1 FROM public.buildings WHERE owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.team_members WHERE member_id = auth.uid()),
    'is_team_member', EXISTS (SELECT 1 FROM public.team_members WHERE member_id = auth.uid()),
    'has_tenant_contract', EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE tenant_id = auth.uid()),
    'has_staff_assignment', EXISTS (SELECT 1 FROM public.building_staff WHERE member_id = auth.uid()),
    'is_site_admin', public.is_site_admin()
  );
$function$;

-- owner_backup_snapshot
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
      FROM public.fee_notices n JOIN owned_payments p ON n.payment_id = p.id WHERE n.owner_id = actor), '[]'::jsonb)
  ) INTO snapshot;
  RETURN snapshot;
END;
$function$;

-- owner_begin_backup_restore
CREATE OR REPLACE FUNCTION public.owner_begin_backup_restore(p_backup jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  restore_id uuid;
BEGIN
  IF NOT public.is_company_owner() THEN
    RAISE EXCEPTION '백업과 복원은 대표 계정만 할 수 있습니다.' USING ERRCODE = '42501';
  END IF;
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
$function$;

-- submit_subscription_request
CREATE OR REPLACE FUNCTION public.submit_subscription_request(p_plan text, p_contact_name text, p_phone text, p_memo text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  request uuid;
BEGIN
  IF NOT public.is_company_owner() THEN
    RAISE EXCEPTION '구독 신청은 대표 계정만 할 수 있습니다.' USING ERRCODE = '42501';
  END IF;
  IF actor IS NULL OR public.is_managed_tenant() THEN RAISE EXCEPTION '임대인 계정으로 로그인해 주세요.' USING ERRCODE = '42501'; END IF;
  IF p_plan NOT IN ('starter', 'pro') THEN RAISE EXCEPTION '구독할 요금제를 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF char_length(btrim(COALESCE(p_contact_name, ''))) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION '담당자 이름 또는 회사명을 입력해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  IF regexp_replace(COALESCE(p_phone, ''), '[[:space:]().-]', '', 'g') !~ '^\+?[0-9]{7,15}$' OR char_length(p_phone) > 32 THEN
    RAISE EXCEPTION '연락받을 전화번호를 확인해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.subscription_requests SET status = 'cancelled', handled_at = now()
  WHERE owner_id = actor AND status = 'requested';
  INSERT INTO public.subscription_requests (owner_id, plan, contact_name, phone, memo)
  VALUES (actor, p_plan, btrim(p_contact_name), btrim(p_phone), left(btrim(COALESCE(p_memo, '')), 1000))
  RETURNING id INTO request;
  RETURN request;
END;
$function$;

-- issue_fee_notice
CREATE OR REPLACE FUNCTION public.issue_fee_notice(p_contract uuid, p_month text, p_items jsonb, p_account text, p_memo text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  lease public.contracts;
  bill public.payments;
  month_start date;
  clean_items jsonb;
  fee_total bigint;
  rent bigint;
  account text := btrim(COALESCE(p_account, ''));
  note text := btrim(COALESCE(p_memo, ''));
  recipient uuid;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR p_month < '0001-01' THEN
    RAISE EXCEPTION '고지 월이 올바르지 않습니다.' USING ERRCODE = '22023';
  END IF;
  month_start := (p_month || '-01')::date;

  SELECT c.* INTO lease FROM public.contracts c
  JOIN public.units u ON u.id = c.unit_id
  JOIN public.buildings b ON b.id = u.building_id
  WHERE c.id = p_contract AND public.contract_access(c.id, 'payments')
  FOR UPDATE OF c;
  IF NOT FOUND THEN RAISE EXCEPTION '계약을 찾을 수 없습니다.' USING ERRCODE = '42501'; END IF;
  IF lease.status <> 'active' OR to_char(lease.start_date, 'YYYY-MM') > p_month OR to_char(lease.end_date, 'YYYY-MM') < p_month THEN
    RAISE EXCEPTION '진행 중인 계약 기간의 월만 고지서를 발행할 수 있습니다.' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 20
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) i WHERE NOT public.fee_item_valid(i)) THEN
    RAISE EXCEPTION '관리비 항목은 1~20개, 항목명은 30자 이내, 금액은 0원 이상 1억 원 이하의 정수로 입력해 주세요.' USING ERRCODE = '22023';
  END IF;
  IF char_length(account) > 100 OR char_length(note) > 500 THEN
    RAISE EXCEPTION '입금 계좌는 100자, 안내 문구는 500자 이내로 입력해 주세요.' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(public.fee_item_clean(i) ORDER BY position), sum((i ->> 'amount')::bigint)
  INTO clean_items, fee_total
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(i, position);

  rent := (public.contract_terms_at(lease, month_start) ->> 'monthly_rent')::bigint;
  IF rent < 0 OR rent + fee_total NOT BETWEEN 1 AND 2147483647 THEN
    RAISE EXCEPTION '고지 금액 합계는 1원 이상이어야 합니다.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.payments (contract_id, owner_id, period_ym) VALUES (lease.id, lease.owner_id, p_month)
  ON CONFLICT (contract_id, period_ym) DO NOTHING;
  SELECT * INTO bill FROM public.payments WHERE contract_id = lease.id AND period_ym = p_month FOR UPDATE;
  IF bill.status <> 'unpaid' THEN
    RAISE EXCEPTION '입금이 기록된 달은 고지서를 발행하거나 고칠 수 없습니다. (%)', lease.tenant_name USING ERRCODE = '22023';
  END IF;

  UPDATE public.payments SET invoice_rent = rent, invoice_fee = fee_total,
    invoice_due_date = COALESCE(bill.invoice_due_date, greatest(month_start + (lease.payment_day - 1), lease.start_date)),
    invoice_issued_at = now()
  WHERE id = bill.id;

  INSERT INTO public.fee_notices (payment_id, owner_id, items, payment_account, memo, issued_at)
  VALUES (bill.id, lease.owner_id, clean_items, account, note, now())
  ON CONFLICT (payment_id) DO UPDATE SET items = EXCLUDED.items, payment_account = EXCLUDED.payment_account,
    memo = EXCLUDED.memo, issued_at = EXCLUDED.issued_at;

  -- A first issue notifies the tenant through the payment trigger; a corrected notice notifies here.
  IF bill.invoice_issued_at IS NOT NULL THEN
    SELECT tenant_id INTO recipient FROM public.tenant_portal_links WHERE contract_id = lease.id;
    IF recipient IS NOT NULL THEN PERFORM public.enqueue_device_push(recipient, 'invoice'); END IF;
  END IF;

  RETURN bill.id;
END;
$function$;

-- owner_fee_notices
CREATE OR REPLACE FUNCTION public.owner_fee_notices(p_month text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(public.fee_notice_document(n.payment_id) ORDER BY b.name, u.room_number, c.tenant_name)
    FROM public.fee_notices n
    JOIN public.payments p ON p.id = n.payment_id
    JOIN public.contracts c ON c.id = p.contract_id
    JOIN public.units u ON u.id = c.unit_id
    JOIN public.buildings b ON b.id = u.building_id
    WHERE public.building_access(b.id, 'view') AND p.period_ym = p_month
  ), '[]'::jsonb);
END;
$function$;

-- owner_reminder_identity
CREATE OR REPLACE FUNCTION public.owner_reminder_identity()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := public.acting_owner();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN (
    SELECT jsonb_build_object(
      'login_email', COALESCE(account.email, ''),
      'sender_name', COALESCE(s.sender_name, ''),
      -- With no saved name and no company or member name this falls back to "<first building> 임대인".
      'effective_sender_name', public.owner_sender_name(actor,
        (SELECT b.name FROM public.buildings b WHERE b.owner_id = actor ORDER BY b.created_at, b.id LIMIT 1)),
      'reply_to', COALESCE(s.reply_to, ''),
      'effective_reply_to', COALESCE(NULLIF(s.reply_to, ''), account.email, ''),
      'daily_cap', public.reminder_daily_email_cap()
    )
    FROM auth.users account LEFT JOIN public.owner_reminder_settings s ON s.owner_id = account.id
    WHERE account.id = actor
  );
END;
$function$;

-- owner_renew_contract
CREATE OR REPLACE FUNCTION public.owner_renew_contract(p_contract uuid, p_expected jsonb, p_end_date date, p_deposit integer, p_monthly_rent integer, p_maintenance_fee integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  prior public.contracts;
  previous_terms jsonb;
  next_terms jsonb;
  next_start date;
  saved_history jsonb;
BEGIN
  SELECT c.* INTO prior FROM public.contracts c
  JOIN public.units u ON u.id = c.unit_id JOIN public.buildings b ON b.id = u.building_id
  WHERE c.id = p_contract AND public.contract_access(c.id, 'manage') AND NOT public.is_managed_tenant()
  FOR UPDATE OF c FOR SHARE OF u, b;
  IF NOT FOUND THEN RAISE EXCEPTION '이 계약을 갱신할 권한이 없습니다.' USING ERRCODE = '42501'; END IF;
  IF prior.status <> 'active' THEN RAISE EXCEPTION '종료 처리된 계약은 계약 다시 진행 후 갱신할 수 있습니다.'; END IF;
  IF p_expected IS DISTINCT FROM jsonb_build_object('start_date', prior.start_date, 'end_date', prior.end_date, 'unit_id', prior.unit_id,
    'deposit', prior.deposit, 'monthly_rent', prior.monthly_rent, 'maintenance_fee', prior.maintenance_fee,
    'tenant_name', prior.tenant_name, 'tenant_phone', prior.tenant_phone) THEN
    RAISE EXCEPTION '계약 정보가 바뀌었습니다. 새로고침 후 다시 시도해 주세요.';
  END IF;

  next_start := prior.end_date + 1;
  IF p_end_date IS NULL OR p_end_date <= next_start THEN RAISE EXCEPTION '새 종료일은 갱신 시작일 이후여야 합니다.'; END IF;
  IF p_deposit IS NULL OR p_monthly_rent IS NULL OR p_maintenance_fee IS NULL
    OR least(p_deposit, p_monthly_rent, p_maintenance_fee) < 0 OR p_monthly_rent::bigint + p_maintenance_fee > 2147483647 THEN
    RAISE EXCEPTION '보증금, 월세, 관리비 금액을 확인해 주세요.';
  END IF;

  previous_terms := public.contract_latest_terms(prior);
  next_terms := jsonb_build_object('start_date', next_start, 'end_date', p_end_date,
    'deposit', p_deposit, 'monthly_rent', p_monthly_rent, 'maintenance_fee', p_maintenance_fee);
  UPDATE public.contracts SET end_date = p_end_date, deposit = p_deposit, monthly_rent = p_monthly_rent, maintenance_fee = p_maintenance_fee,
    renewal_history = prior.renewal_history || jsonb_build_array(jsonb_build_object('previous', previous_terms, 'next', next_terms, 'created_at', now()))
  WHERE id = prior.id RETURNING renewal_history INTO saved_history;
  RETURN saved_history;
EXCEPTION WHEN exclusion_violation THEN
  RAISE EXCEPTION '갱신 기간에 같은 호실의 다른 계약이 이미 등록되어 있습니다.';
END;
$function$;

-- owner_repair_overview
CREATE OR REPLACE FUNCTION public.owner_repair_overview(p_building_id uuid DEFAULT NULL::uuid, p_status text DEFAULT 'all'::text, p_page integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH owned_repairs AS (
    SELECT r.id, r.title, r.description, r.status, r.created_at,
      b.name AS building_name, u.room_number
    FROM public.buildings b
    JOIN public.units u ON u.building_id = b.id
    JOIN public.contracts c ON c.unit_id = u.id
    JOIN public.tenant_repairs r ON r.contract_id = c.id
    WHERE public.building_access(b.id, 'view') AND (p_building_id IS NULL OR b.id = p_building_id)
  ), counts AS (
    SELECT count(*) FILTER (WHERE status = 'submitted') AS submitted,
      count(*) FILTER (WHERE status = 'in_progress') AS in_progress,
      count(*) FILTER (WHERE status = 'completed') AS completed
    FROM owned_repairs
  ), filtered AS (
    SELECT id, title, description, status, created_at, building_name, room_number
    FROM owned_repairs
    WHERE p_status = 'all' OR (p_status = 'open' AND status <> 'completed') OR status = p_status
  ), totals AS (
    SELECT count(*) AS total, greatest(1, (count(*) + 14) / 15) AS pages FROM filtered
  ), page_info AS (
    SELECT total, pages, greatest(1, least(COALESCE(p_page, 1), pages)) AS page FROM totals
  ), entries AS (
    SELECT * FROM filtered
    ORDER BY created_at DESC, id
    LIMIT 15 OFFSET (SELECT (page - 1) * 15 FROM page_info)
  )
  SELECT jsonb_build_object(
    'counts', to_jsonb(counts),
    'total', page_info.total,
    'page', page_info.page,
    'pages', page_info.pages,
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(entries) ORDER BY created_at DESC, id) FROM entries), '[]'::jsonb)
  )
  FROM counts CROSS JOIN page_info;
$function$;

-- deposit_repair_items
CREATE OR REPLACE FUNCTION public.deposit_repair_items(lease contracts, p_day date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', e.id, 'expense_date', e.expense_date, 'amount', e.amount, 'memo', e.memo)
    ORDER BY e.expense_date DESC, e.id), '[]'::jsonb)
  FROM public.expenses e JOIN public.units u ON u.id = e.unit_id AND u.building_id = e.building_id
  WHERE e.unit_id = lease.unit_id AND e.owner_id = lease.owner_id AND e.category = 'repair'
    AND e.expense_date BETWEEN lease.start_date AND least(p_day, lease.end_date);
$function$;

-- fill_my_missing_rent_months
CREATE OR REPLACE FUNCTION public.fill_my_missing_rent_months()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  owner uuid := public.acting_owner();
BEGIN
  IF owner IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN public.fill_missing_rent_months(owner);
END;
$function$;

-- issue_my_current_rent_invoices
CREATE OR REPLACE FUNCTION public.issue_my_current_rent_invoices()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  owner uuid := public.acting_owner();
BEGIN
  IF owner IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF NOT public.company_wide_access('payments') THEN
    RAISE EXCEPTION '모든 건물의 수납 권한이 있어야 청구서를 한꺼번에 발행할 수 있습니다.' USING ERRCODE = '42501';
  END IF;
  RETURN public.issue_current_rent_invoices(owner);
END;
$function$;

-- owner_due_arrears_reminders
CREATE OR REPLACE FUNCTION public.owner_due_arrears_reminders()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(item) FROM jsonb_array_elements(public.due_arrears_reminders(public.acting_owner(), false)) item
    WHERE public.contract_access((item ->> 'contract_id')::uuid, 'view')), '[]'::jsonb);
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
