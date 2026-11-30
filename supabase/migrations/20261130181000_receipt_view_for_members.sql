BEGIN;

-- Members with view rights can open a month's receipts; only payments rights can change them.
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
  -- Anyone with view rights on the contract can see its receipts; recording and notes need payments rights.
  IF NOT public.contract_access(p_contract, 'view') THEN
    PERFORM public.payment_receipt_owner(p_contract, p_month);
  END IF;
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

COMMIT;
