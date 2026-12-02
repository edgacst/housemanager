BEGIN;

-- Bulk import of past payments (2026-12-02), step 2 after buildings/units/contracts.
-- The browser matches each row to a contract and month; every row is recorded through save_payment_receipt so
-- permissions, the over-payment check and the paid/partial status work exactly as when a deposit is typed in.
-- p_dry_run = true records everything inside a sub-transaction, collects each row's error and rolls it all back,
-- so the preview can show server-side problems (for example "more than the amount due") before importing.

ALTER TABLE public.import_batches
  ADD COLUMN kind text NOT NULL DEFAULT 'portfolio' CHECK (kind IN ('portfolio', 'payments')),
  ADD COLUMN receipt_ids uuid[] NOT NULL DEFAULT '{}';

-- p_rows: [{contract_id, month: 'YYYY-MM', amount, paid_at: 'YYYY-MM-DD', memo}]
CREATE FUNCTION public.owner_import_payments(p_rows jsonb, p_label text, p_dry_run boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner uuid := public.acting_owner();
  v_row jsonb;
  v_index integer := 0;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_errors jsonb := '[]'::jsonb;
  v_amount bigint;
  v_batch uuid;
  v_total bigint := 0;
BEGIN
  IF v_owner IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN RAISE EXCEPTION '가져올 줄이 없습니다.' USING ERRCODE = 'P0001'; END IF;
  IF jsonb_array_length(p_rows) > 5000 THEN RAISE EXCEPTION '한 번에 5,000줄까지 가져올 수 있습니다. 파일을 나눠서 올려 주세요.' USING ERRCODE = 'P0001'; END IF;

  BEGIN
    FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
      v_index := v_index + 1;
      BEGIN
        IF NOT public.contract_access((v_row ->> 'contract_id')::uuid, 'payments') THEN
          RAISE EXCEPTION '이 계약의 입금을 기록할 권한이 없습니다.';
        END IF;
        IF COALESCE(v_row ->> 'month', '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION '납부 월을 읽을 수 없습니다.'; END IF;
        v_amount := (v_row ->> 'amount')::numeric;
        IF v_amount IS NULL OR v_amount <= 0 OR v_amount > 2147483647 THEN RAISE EXCEPTION '입금액을 확인해 주세요.'; END IF;
        v_id := gen_random_uuid();
        PERFORM public.save_payment_receipt((v_row ->> 'contract_id')::uuid, v_row ->> 'month', 'add', v_id, v_amount::integer,
          (v_row ->> 'paid_at')::date, left(COALESCE(v_row ->> 'memo', ''), 200), NULL);
        v_ids := v_ids || v_id;
        v_total := v_total + v_amount;
      EXCEPTION WHEN OTHERS THEN
        v_errors := v_errors || jsonb_build_object('index', v_index, 'message', SQLERRM);
      END;
    END LOOP;
    IF p_dry_run THEN RAISE EXCEPTION 'housemanager_dry_run'; END IF;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'housemanager_dry_run' THEN RAISE; END IF;
  END;

  IF p_dry_run THEN
    RETURN jsonb_build_object('dry_run', true, 'rows', v_index, 'ok', v_index - jsonb_array_length(v_errors), 'errors', v_errors, 'total', v_total);
  END IF;
  IF jsonb_array_length(v_errors) > 0 THEN
    RAISE EXCEPTION '%번째 줄: %', (v_errors -> 0 ->> 'index'), (v_errors -> 0 ->> 'message') USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.import_batches (owner_id, created_by, label, kind, receipt_ids, summary)
  VALUES (v_owner, auth.uid(), left(btrim(COALESCE(p_label, '')), 120), 'payments', v_ids,
    jsonb_build_object('rows', v_index, 'receipts', cardinality(v_ids), 'total', v_total))
  RETURNING id INTO v_batch;
  RETURN jsonb_build_object('batch_id', v_batch, 'rows', v_index, 'receipts', cardinality(v_ids), 'total', v_total);
END;
$$;

-- Undo now also removes imported receipts (and recomputes each month's status through save_payment_receipt).
CREATE OR REPLACE FUNCTION public.owner_undo_import(p_batch uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_batch public.import_batches;
  v_contracts integer := 0;
  v_units integer := 0;
  v_buildings integer := 0;
  v_receipts integer := 0;
  v_receipt record;
BEGIN
  SELECT * INTO v_batch FROM public.import_batches WHERE id = p_batch AND owner_id = public.acting_owner() FOR UPDATE;
  IF v_batch.id IS NULL THEN RAISE EXCEPTION '가져오기 기록을 찾을 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
  IF NOT public.company_wide_access(CASE WHEN v_batch.kind = 'payments' THEN 'payments' ELSE 'manage' END) THEN
    RAISE EXCEPTION '가져오기를 되돌릴 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  IF v_batch.undone_at IS NOT NULL THEN RAISE EXCEPTION '이미 되돌린 가져오기입니다.' USING ERRCODE = 'P0001'; END IF;
  IF v_batch.created_at <= now() - interval '24 hours' THEN RAISE EXCEPTION '가져온 지 24시간이 지나 되돌릴 수 없습니다.' USING ERRCODE = 'P0001'; END IF;

  FOR v_receipt IN
    SELECT r.id, r.amount_paid, r.paid_at, r.memo, p.contract_id, p.period_ym
    FROM public.payment_receipts r JOIN public.payments p ON p.id = r.payment_id
    WHERE r.id = ANY (v_batch.receipt_ids) AND p.owner_id = v_batch.owner_id
  LOOP
    PERFORM public.save_payment_receipt(v_receipt.contract_id, v_receipt.period_ym, 'remove', v_receipt.id, NULL, NULL, '',
      jsonb_build_object('id', v_receipt.id, 'amount_paid', v_receipt.amount_paid, 'paid_at', v_receipt.paid_at,
        'memo', CASE WHEN public.contract_access(v_receipt.contract_id, 'payments') THEN v_receipt.memo ELSE '' END));
    v_receipts := v_receipts + 1;
  END LOOP;

  DELETE FROM public.contracts WHERE id = ANY (v_batch.contract_ids) AND owner_id = v_batch.owner_id;
  GET DIAGNOSTICS v_contracts = ROW_COUNT;
  DELETE FROM public.units u WHERE u.id = ANY (v_batch.unit_ids) AND u.owner_id = v_batch.owner_id
    AND NOT EXISTS (SELECT 1 FROM public.contracts c WHERE c.unit_id = u.id);
  GET DIAGNOSTICS v_units = ROW_COUNT;
  DELETE FROM public.buildings b WHERE b.id = ANY (v_batch.building_ids) AND b.owner_id = v_batch.owner_id
    AND NOT EXISTS (SELECT 1 FROM public.units u WHERE u.building_id = b.id);
  GET DIAGNOSTICS v_buildings = ROW_COUNT;
  UPDATE public.import_batches SET undone_at = now() WHERE id = p_batch;
  RETURN jsonb_build_object('contracts', v_contracts, 'units', v_units, 'buildings', v_buildings, 'receipts', v_receipts);
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_import_batches()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', b.id, 'label', b.label, 'kind', b.kind, 'summary', b.summary, 'created_at', b.created_at, 'undone_at', b.undone_at,
    'can_undo', b.undone_at IS NULL AND b.created_at > now() - interval '24 hours') ORDER BY b.created_at DESC), '[]'::jsonb)
  FROM (SELECT * FROM public.import_batches WHERE owner_id = public.acting_owner() ORDER BY created_at DESC LIMIT 10) b;
$$;

GRANT EXECUTE ON FUNCTION public.owner_import_payments(jsonb, text, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
