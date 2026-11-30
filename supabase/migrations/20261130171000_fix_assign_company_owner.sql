BEGIN;

-- Each table has different columns, so resolve the company per table in separate branches
-- (a single CASE expression is planned against every branch and fails on missing fields).
CREATE OR REPLACE FUNCTION public.assign_company_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid;
BEGIN
  IF TG_TABLE_NAME = 'buildings' THEN
    IF current_setting('role', true) = 'authenticated' THEN owner := public.acting_owner(); END IF;
  ELSIF TG_TABLE_NAME = 'units' THEN
    SELECT b.owner_id INTO owner FROM public.buildings b WHERE b.id = NEW.building_id;
  ELSIF TG_TABLE_NAME = 'expenses' THEN
    SELECT b.owner_id INTO owner FROM public.buildings b WHERE b.id = NEW.building_id;
  ELSIF TG_TABLE_NAME = 'contracts' THEN
    SELECT b.owner_id INTO owner FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE u.id = NEW.unit_id;
  ELSIF TG_TABLE_NAME = 'payments' THEN
    SELECT b.owner_id INTO owner FROM public.contracts c JOIN public.units u ON u.id = c.unit_id
      JOIN public.buildings b ON b.id = u.building_id WHERE c.id = NEW.contract_id;
  END IF;
  IF owner IS NOT NULL THEN NEW.owner_id := owner; END IF;
  RETURN NEW;
END;
$$;

COMMIT;
