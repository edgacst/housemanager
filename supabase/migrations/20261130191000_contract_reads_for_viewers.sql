BEGIN;

-- Team members: reading a contract's tenant portal status, repair requests, contract files and deposit
-- settlement sources needs only view rights. Changing them still needs manage rights (is_contract_landlord).

-- owner_portal_overview
CREATE OR REPLACE FUNCTION public.owner_portal_overview(p_contract_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT public.contract_access(p_contract_id, 'view') THEN
    RAISE EXCEPTION '이 계약에 접근할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'linked', EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE contract_id = p_contract_id),
    'managed_username', (SELECT username FROM public.managed_tenant_accounts WHERE contract_id = p_contract_id),
    'invite_expires_at', (SELECT expires_at FROM public.tenant_portal_invites WHERE contract_id = p_contract_id AND expires_at > now()),
    'repairs', COALESCE((SELECT jsonb_agg(to_jsonb(r) - 'tenant_id' ORDER BY r.created_at DESC, r.id)
      FROM public.tenant_repairs r WHERE r.contract_id = p_contract_id), '[]'::jsonb)
  );
END;
$function$;

-- owner_download_contract_file
CREATE OR REPLACE FUNCTION public.owner_download_contract_file(p_file_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  file_base64 text;
BEGIN
  SELECT encode(content, 'base64') INTO file_base64 FROM public.contract_files
  WHERE id = p_file_id AND content IS NOT NULL AND public.contract_access(contract_id, 'view');
  IF NOT FOUND THEN
    RAISE EXCEPTION '이 파일에 접근할 권한이 없거나 파일이 삭제되었습니다.' USING ERRCODE = '42501';
  END IF;
  RETURN file_base64;
END;
$function$;

-- owner_deposit_settlement_sources
CREATE OR REPLACE FUNCTION public.owner_deposit_settlement_sources(p_contract_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  lease public.contracts;
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
  SELECT c.* INTO lease FROM public.contracts c WHERE c.id = p_contract_id AND public.contract_access(c.id, 'view');
  IF NOT FOUND THEN RAISE EXCEPTION '이 계약에 접근할 권한이 없습니다.' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('arrears', public.deposit_arrears_items(lease, today), 'repairs', public.deposit_repair_items(lease, today));
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
