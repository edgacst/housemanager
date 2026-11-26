CREATE TABLE public.tenant_portal_links (
  contract_id uuid PRIMARY KEY REFERENCES public.contracts(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE
);

CREATE INDEX tenant_portal_links_tenant_idx ON public.tenant_portal_links (tenant_id);

CREATE TABLE public.tenant_portal_invites (
  contract_id uuid PRIMARY KEY REFERENCES public.contracts(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE public.tenant_repairs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  tenant_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'in_progress', 'completed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX tenant_repairs_contract_idx ON public.tenant_repairs (contract_id, created_at DESC);

ALTER TABLE public.tenant_portal_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_portal_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_repairs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tenant_portal_links, public.tenant_portal_invites, public.tenant_repairs FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.is_contract_landlord(p_contract_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.contracts c
    JOIN public.units u ON u.id = c.unit_id
    JOIN public.buildings b ON b.id = u.building_id
    WHERE c.id = p_contract_id AND b.owner_id = auth.uid()
  );
$$;

CREATE FUNCTION public.owner_portal_overview(p_contract_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_contract_landlord(p_contract_id) THEN
    RAISE EXCEPTION '이 계약에 접근할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'linked', EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE contract_id = p_contract_id),
    'invite_expires_at', (SELECT expires_at FROM public.tenant_portal_invites WHERE contract_id = p_contract_id AND expires_at > now()),
    'repairs', COALESCE((SELECT jsonb_agg(to_jsonb(r) - 'tenant_id' ORDER BY r.created_at DESC, r.id)
      FROM public.tenant_repairs r WHERE r.contract_id = p_contract_id), '[]'::jsonb)
  );
END;
$$;

CREATE FUNCTION public.owner_issue_portal_invite(p_contract_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  code text;
BEGIN
  PERFORM 1 FROM public.contracts WHERE id = p_contract_id AND public.is_contract_landlord(id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '이 계약에 접근할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE contract_id = p_contract_id) THEN
    RAISE EXCEPTION '이미 세입자 계정이 연결되어 있습니다.';
  END IF;
  code := replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.tenant_portal_invites (contract_id, token_hash, expires_at)
  VALUES (p_contract_id, sha256(convert_to(code, 'UTF8')), now() + interval '24 hours')
  ON CONFLICT (contract_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at;
  RETURN code;
END;
$$;

CREATE FUNCTION public.owner_revoke_portal_access(p_contract_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.contracts WHERE id = p_contract_id AND public.is_contract_landlord(id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '이 계약에 접근할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.tenant_portal_invites WHERE contract_id = p_contract_id;
  DELETE FROM public.tenant_portal_links WHERE contract_id = p_contract_id;
END;
$$;

CREATE FUNCTION public.claim_tenant_portal_invite(p_code text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  invite_hash bytea;
  target uuid;
BEGIN
  IF actor IS NULL OR p_code IS NULL OR p_code !~ '^[0-9a-fA-F]{32}$' THEN
    RAISE EXCEPTION '유효한 초대 코드를 입력해 주세요.';
  END IF;
  invite_hash := sha256(convert_to(lower(p_code), 'UTF8'));
  SELECT contract_id INTO target FROM public.tenant_portal_invites WHERE token_hash = invite_hash AND expires_at > now();
  PERFORM 1 FROM public.contracts WHERE id = target FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '초대 코드가 만료되었거나 이미 사용되었습니다.';
  END IF;
  IF public.is_contract_landlord(target) THEN
    RAISE EXCEPTION '세입자 계정으로 로그인한 뒤 초대 코드를 등록해 주세요.';
  END IF;
  DELETE FROM public.tenant_portal_invites WHERE contract_id = target AND token_hash = invite_hash AND expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION '초대 코드가 만료되었거나 이미 사용되었습니다.';
  END IF;
  INSERT INTO public.tenant_portal_links (contract_id, tenant_id) VALUES (target, actor);
END;
$$;

CREATE FUNCTION public.tenant_portal_overview()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id, 'building_name', b.name, 'room_number', u.room_number,
    'deposit', c.deposit, 'monthly_rent', c.monthly_rent, 'maintenance_fee', c.maintenance_fee,
    'start_date', c.start_date, 'end_date', c.end_date, 'payment_day', c.payment_day, 'status', c.status,
    'can_request_repair', c.status = 'active' AND (now() AT TIME ZONE 'Asia/Seoul')::date BETWEEN c.start_date AND c.end_date,
    'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'period_ym', p.period_ym, 'status', p.status, 'amount_paid', p.amount_paid, 'paid_at', p.paid_at
    ) ORDER BY p.period_ym DESC) FROM public.payments p WHERE p.contract_id = c.id), '[]'::jsonb),
    'repairs', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'title', r.title, 'description', r.description, 'status', r.status, 'created_at', r.created_at
    ) ORDER BY r.created_at DESC, r.id) FROM public.tenant_repairs r
      WHERE r.contract_id = c.id AND r.tenant_id = l.tenant_id), '[]'::jsonb)
  ) ORDER BY c.start_date DESC, c.id), '[]'::jsonb)
  FROM public.tenant_portal_links l
  JOIN public.contracts c ON c.id = l.contract_id
  JOIN public.units u ON u.id = c.unit_id
  JOIN public.buildings b ON b.id = u.building_id
  WHERE l.tenant_id = auth.uid();
$$;

CREATE FUNCTION public.tenant_request_repair(p_contract_id uuid, p_title text, p_description text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  new_id uuid;
  actor uuid := auth.uid();
BEGIN
  PERFORM 1 FROM public.contracts
  WHERE id = p_contract_id AND status = 'active'
    AND (now() AT TIME ZONE 'Asia/Seoul')::date BETWEEN start_date AND end_date
    AND EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE contract_id = p_contract_id AND tenant_id = actor)
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '현재 거주 중인 연결된 계약에서 수리를 요청할 수 있습니다.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE contract_id = p_contract_id AND tenant_id = actor) THEN
    RAISE EXCEPTION '계약 연결이 해제되었습니다.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.tenant_repairs (contract_id, tenant_id, title, description)
  VALUES (p_contract_id, actor, btrim(p_title), btrim(p_description)) RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

CREATE FUNCTION public.owner_set_repair_status(p_repair_id uuid, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.tenant_repairs SET status = p_status
  WHERE id = p_repair_id AND public.is_contract_landlord(contract_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION '이 수리 요청에 접근할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE FUNCTION public.clear_portal_on_tenant_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.tenant_portal_invites WHERE contract_id = NEW.id;
  DELETE FROM public.tenant_portal_links WHERE contract_id = NEW.id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER clear_portal_on_tenant_change
AFTER UPDATE OF tenant_name, tenant_phone, unit_id ON public.contracts
FOR EACH ROW WHEN ((OLD.tenant_name, OLD.tenant_phone, OLD.unit_id) IS DISTINCT FROM (NEW.tenant_name, NEW.tenant_phone, NEW.unit_id))
EXECUTE FUNCTION public.clear_portal_on_tenant_change();

REVOKE ALL ON FUNCTION public.clear_portal_on_tenant_change(), public.is_contract_landlord(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.owner_portal_overview(uuid), public.owner_issue_portal_invite(uuid),
  public.owner_revoke_portal_access(uuid), public.claim_tenant_portal_invite(text), public.tenant_portal_overview(),
  public.tenant_request_repair(uuid, text, text), public.owner_set_repair_status(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_portal_overview(uuid), public.owner_issue_portal_invite(uuid),
  public.owner_revoke_portal_access(uuid), public.claim_tenant_portal_invite(text), public.tenant_portal_overview(),
  public.tenant_request_repair(uuid, text, text), public.owner_set_repair_status(uuid, text) TO authenticated;
