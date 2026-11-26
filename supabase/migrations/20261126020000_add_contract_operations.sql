GRANT EXECUTE ON FUNCTION public.is_contract_landlord(uuid) TO authenticated;

ALTER TABLE public.contracts
  ADD COLUMN renewal_status text NOT NULL DEFAULT 'pending'
  CHECK (renewal_status IN ('pending', 'renew', 'leave'));

CREATE FUNCTION public.reset_renewal_status_on_expiry_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.renewal_status := 'pending';
  RETURN NEW;
END;
$$;

CREATE TRIGGER reset_renewal_status_on_expiry_change
BEFORE UPDATE OF end_date, tenant_name, tenant_phone, unit_id ON public.contracts
FOR EACH ROW WHEN ((OLD.end_date, OLD.tenant_name, OLD.tenant_phone, OLD.unit_id)
  IS DISTINCT FROM (NEW.end_date, NEW.tenant_name, NEW.tenant_phone, NEW.unit_id))
EXECUTE FUNCTION public.reset_renewal_status_on_expiry_change();

REVOKE EXECUTE ON FUNCTION public.reset_renewal_status_on_expiry_change() FROM PUBLIC, anon, authenticated;

CREATE TABLE public.contract_checklists (
  contract_id uuid NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  phase text NOT NULL CHECK (phase IN ('move_in', 'move_out')),
  checked text[] NOT NULL DEFAULT '{}',
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  PRIMARY KEY (contract_id, phase),
  CHECK (array_position(checked, NULL) IS NULL AND (
    (phase = 'move_in' AND checked <@ ARRAY['condition', 'keys', 'meters', 'documents']) OR
    (phase = 'move_out' AND checked <@ ARRAY['condition', 'keys', 'meters', 'balance', 'deposit'])
  ))
);

CREATE TABLE public.contract_deposit_settlements (
  contract_id uuid PRIMARY KEY REFERENCES public.contracts(id) ON DELETE CASCADE,
  deposit_amount integer NOT NULL,
  arrears integer NOT NULL DEFAULT 0 CHECK (arrears >= 0),
  repair_cost integer NOT NULL DEFAULT 0 CHECK (repair_cost >= 0),
  other_cost integer NOT NULL DEFAULT 0 CHECK (other_cost >= 0),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  balance bigint GENERATED ALWAYS AS (deposit_amount::bigint - arrears - repair_cost - other_cost) STORED,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.contract_checklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contract_deposit_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contract_checklists, public.contract_deposit_settlements FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.contract_checklists TO authenticated;
GRANT SELECT ON public.contract_deposit_settlements TO authenticated;

CREATE POLICY owner_contract_checklist ON public.contract_checklists FOR ALL TO authenticated
USING (public.is_contract_landlord(contract_id)) WITH CHECK (public.is_contract_landlord(contract_id));

CREATE POLICY owner_read_deposit_settlement ON public.contract_deposit_settlements FOR SELECT TO authenticated
USING (public.is_contract_landlord(contract_id));

CREATE FUNCTION public.owner_save_deposit_settlement(
  p_contract_id uuid, p_expected_deposit integer, p_arrears integer, p_repair_cost integer, p_other_cost integer, p_notes text
) RETURNS public.contract_deposit_settlements LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_deposit integer;
  result public.contract_deposit_settlements;
BEGIN
  SELECT deposit INTO current_deposit FROM public.contracts WHERE id = p_contract_id AND public.is_contract_landlord(id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '이 계약에 접근할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  IF current_deposit IS DISTINCT FROM p_expected_deposit THEN
    RAISE EXCEPTION '계약 보증금이 변경되었습니다. 계약 상세를 다시 열어 주세요.';
  END IF;
  INSERT INTO public.contract_deposit_settlements (contract_id, deposit_amount, arrears, repair_cost, other_cost, notes)
  VALUES (p_contract_id, current_deposit, p_arrears, p_repair_cost, p_other_cost, p_notes)
  ON CONFLICT (contract_id) DO UPDATE SET deposit_amount = EXCLUDED.deposit_amount, arrears = EXCLUDED.arrears,
    repair_cost = EXCLUDED.repair_cost, other_cost = EXCLUDED.other_cost, notes = EXCLUDED.notes, updated_at = now()
  RETURNING * INTO result;
  RETURN result;
END;
$$;

CREATE TABLE public.contract_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version >= 1),
  file_name text NOT NULL CHECK (char_length(file_name) <= 160),
  content_type text NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  content bytea,
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 10485760),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contract_id, version),
  CHECK (content IS NULL OR octet_length(content) = byte_size)
);

ALTER TABLE public.contract_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contract_files FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, contract_id, version, file_name, content_type, byte_size, created_at) ON public.contract_files TO authenticated;

CREATE POLICY owner_read_contract_file_metadata ON public.contract_files FOR SELECT TO authenticated
USING (content IS NOT NULL AND public.is_contract_landlord(contract_id));

CREATE FUNCTION public.owner_upload_contract_file(p_contract_id uuid, p_file_name text, p_content_type text, p_base64 text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  new_id uuid;
  next_version integer;
  file_content bytea;
BEGIN
  PERFORM 1 FROM public.contracts WHERE id = p_contract_id AND public.is_contract_landlord(id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '이 계약에 접근할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  IF p_file_name IS NULL OR char_length(btrim(p_file_name)) NOT BETWEEN 1 AND 160
    OR p_file_name ~ '[[:cntrl:]/]' OR position(chr(92) IN p_file_name) > 0 THEN
    RAISE EXCEPTION '파일 이름이 올바르지 않습니다.';
  END IF;
  IF p_base64 IS NULL OR char_length(p_base64) > 13981016 THEN
    RAISE EXCEPTION '파일은 10MB까지 올릴 수 있습니다.';
  END IF;
  file_content := decode(p_base64, 'base64');
  IF octet_length(file_content) NOT BETWEEN 1 AND 10485760 THEN
    RAISE EXCEPTION '업로드할 파일 크기를 확인해 주세요. 최대 10MB입니다.';
  END IF;
  IF NOT COALESCE(CASE p_content_type
    WHEN 'application/pdf' THEN lower(p_file_name) LIKE '%.pdf' AND substring(file_content FROM 1 FOR 5) = decode('255044462d', 'hex')
    WHEN 'image/jpeg' THEN lower(p_file_name) ~ '\.jpe?g$' AND substring(file_content FROM 1 FOR 3) = decode('ffd8ff', 'hex')
    WHEN 'image/png' THEN lower(p_file_name) LIKE '%.png' AND substring(file_content FROM 1 FOR 8) = decode('89504e470d0a1a0a', 'hex')
    ELSE false END, false) THEN
    RAISE EXCEPTION 'PDF, JPG, PNG 형식의 파일을 올려 주세요.';
  END IF;
  SELECT COALESCE(max(version), 0) + 1 INTO next_version FROM public.contract_files WHERE contract_id = p_contract_id;
  INSERT INTO public.contract_files (contract_id, version, file_name, content_type, content, byte_size)
  VALUES (p_contract_id, next_version, p_file_name, p_content_type, file_content, octet_length(file_content)) RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

CREATE FUNCTION public.owner_download_contract_file(p_file_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  file_base64 text;
BEGIN
  SELECT encode(content, 'base64') INTO file_base64 FROM public.contract_files
  WHERE id = p_file_id AND content IS NOT NULL AND public.is_contract_landlord(contract_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION '이 파일에 접근할 권한이 없거나 파일이 삭제되었습니다.' USING ERRCODE = '42501';
  END IF;
  RETURN file_base64;
END;
$$;

CREATE FUNCTION public.owner_delete_contract_file(p_file_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.contract_files SET content = NULL, file_name = ''
  WHERE id = p_file_id AND content IS NOT NULL AND public.is_contract_landlord(contract_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION '이 파일에 접근할 권한이 없거나 파일이 삭제되었습니다.' USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_save_deposit_settlement(uuid, integer, integer, integer, integer, text),
  public.owner_upload_contract_file(uuid, text, text, text), public.owner_download_contract_file(uuid),
  public.owner_delete_contract_file(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_save_deposit_settlement(uuid, integer, integer, integer, integer, text),
  public.owner_upload_contract_file(uuid, text, text, text), public.owner_download_contract_file(uuid),
  public.owner_delete_contract_file(uuid) TO authenticated;
