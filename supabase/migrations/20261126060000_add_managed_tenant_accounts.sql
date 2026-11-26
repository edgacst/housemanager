ALTER TABLE public.tenant_portal_links ADD CONSTRAINT tenant_portal_link_identity UNIQUE (contract_id, tenant_id);

CREATE TABLE public.managed_tenant_accounts (
  contract_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL UNIQUE,
  username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9._-]{3,31}$'),
  FOREIGN KEY (contract_id, tenant_id) REFERENCES public.tenant_portal_links(contract_id, tenant_id) ON DELETE CASCADE
);

ALTER TABLE public.managed_tenant_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.managed_tenant_accounts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.is_managed_tenant()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users WHERE id = auth.uid() AND raw_app_meta_data ->> 'managed_tenant' = 'true');
$$;

REVOKE ALL ON FUNCTION public.is_managed_tenant() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_managed_tenant() TO authenticated;

CREATE POLICY managed_tenants_use_portal ON public.buildings AS RESTRICTIVE FOR ALL TO authenticated
USING (NOT (SELECT public.is_managed_tenant())) WITH CHECK (NOT (SELECT public.is_managed_tenant()));

CREATE FUNCTION public.check_managed_tenant_contract()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM auth.users WHERE id = NEW.tenant_id AND raw_app_meta_data ->> 'managed_tenant' = 'true'
    AND raw_app_meta_data ->> 'managed_contract' IS DISTINCT FROM NEW.contract_id::text) THEN
    RAISE EXCEPTION '발급받은 세입자 계정은 지정된 계약에만 연결할 수 있습니다.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER managed_tenant_contract_scope BEFORE INSERT OR UPDATE OF contract_id, tenant_id ON public.tenant_portal_links
FOR EACH ROW EXECUTE FUNCTION public.check_managed_tenant_contract();
REVOKE ALL ON FUNCTION public.check_managed_tenant_contract() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.tenant_account_owner_target(p_actor uuid, p_contract uuid, p_username text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.contracts c JOIN public.units u ON u.id = c.unit_id
    JOIN public.buildings b ON b.id = u.building_id WHERE c.id = p_contract AND b.owner_id = p_actor) THEN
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
$$;

CREATE FUNCTION public.tenant_account_bind(p_actor uuid, p_contract uuid, p_username text, p_tenant uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.contracts WHERE id = p_contract FOR UPDATE;
  PERFORM public.tenant_account_owner_target(p_actor, p_contract, p_username);
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_tenant AND raw_app_meta_data ->> 'managed_tenant' = 'true'
    AND raw_app_meta_data ->> 'managed_contract' = p_contract::text AND raw_app_meta_data ->> 'managed_username' = p_username) THEN
    RAISE EXCEPTION '발급된 계정을 확인할 수 없습니다.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.tenant_portal_links (contract_id, tenant_id) VALUES (p_contract, p_tenant);
  INSERT INTO public.managed_tenant_accounts (contract_id, tenant_id, username) VALUES (p_contract, p_tenant, p_username);
  DELETE FROM public.tenant_portal_invites WHERE contract_id = p_contract;
END;
$$;

CREATE FUNCTION public.tenant_account_login_identity(p_username text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.email FROM public.managed_tenant_accounts m JOIN auth.users u ON u.id = m.tenant_id WHERE m.username = p_username;
$$;

REVOKE ALL ON FUNCTION public.tenant_account_owner_target(uuid, uuid, text), public.tenant_account_bind(uuid, uuid, text, uuid),
  public.tenant_account_login_identity(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tenant_account_owner_target(uuid, uuid, text), public.tenant_account_bind(uuid, uuid, text, uuid),
  public.tenant_account_login_identity(text) TO service_role;

CREATE OR REPLACE FUNCTION public.owner_portal_overview(p_contract_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_contract_landlord(p_contract_id) THEN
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
$$;
