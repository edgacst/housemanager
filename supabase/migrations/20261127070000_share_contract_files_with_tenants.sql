BEGIN;

ALTER TABLE public.tenant_portal_links ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE public.contract_files
  ADD COLUMN shared_link_id uuid REFERENCES public.tenant_portal_links(id) ON DELETE SET NULL;
CREATE INDEX contract_files_shared_link_idx ON public.contract_files (shared_link_id) WHERE shared_link_id IS NOT NULL;
GRANT SELECT (shared_link_id) ON public.contract_files TO authenticated;

CREATE FUNCTION public.owner_set_contract_file_sharing(p_file_id uuid, p_shared boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  lease_id uuid;
  link_id uuid;
BEGIN
  SELECT c.id INTO lease_id FROM public.contracts c
  JOIN public.contract_files f ON f.contract_id = c.id
  WHERE f.id = p_file_id AND f.content IS NOT NULL AND public.is_contract_landlord(c.id)
  FOR UPDATE OF c;
  IF NOT FOUND THEN
    RAISE EXCEPTION '이 파일에 접근할 권한이 없거나 파일이 삭제되었습니다.' USING ERRCODE = '42501';
  END IF;
  IF p_shared THEN
    SELECT id INTO link_id FROM public.tenant_portal_links WHERE contract_id = lease_id FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION '계약 상세에서 세입자 계정을 먼저 연결해 주세요.';
    END IF;
  END IF;
  UPDATE public.contract_files SET shared_link_id = link_id
  WHERE id = p_file_id AND content IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION '파일이 삭제되었습니다.';
  END IF;
END;
$$;

CREATE FUNCTION public.tenant_list_contract_files(p_contract_id uuid)
RETURNS TABLE (id uuid, version integer, file_name text, byte_size integer, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT f.id, f.version, f.file_name, f.byte_size, f.created_at
  FROM public.tenant_portal_links l
  JOIN public.contract_files f ON f.shared_link_id = l.id AND f.contract_id = l.contract_id
  WHERE l.contract_id = p_contract_id AND l.tenant_id = auth.uid() AND f.content IS NOT NULL
  ORDER BY f.version DESC;
$$;

CREATE FUNCTION public.tenant_download_contract_file(p_file_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  file_base64 text;
BEGIN
  SELECT encode(f.content, 'base64') INTO file_base64
  FROM public.contract_files f
  JOIN public.tenant_portal_links l ON l.id = f.shared_link_id AND l.contract_id = f.contract_id
  WHERE f.id = p_file_id AND l.tenant_id = auth.uid() AND f.content IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION '계약서 공유가 해제되었거나 접근할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  RETURN file_base64;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_set_contract_file_sharing(uuid, boolean), public.tenant_list_contract_files(uuid),
  public.tenant_download_contract_file(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.owner_set_contract_file_sharing(uuid, boolean), public.tenant_list_contract_files(uuid),
  public.tenant_download_contract_file(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
