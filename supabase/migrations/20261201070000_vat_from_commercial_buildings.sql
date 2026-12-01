BEGIN;

-- Contracts in a building registered as 상가 (commercial) whose unit has no usage set were left exempt, because the first
-- pass only looked at the unit usage. Treat them as taxable too. Units explicitly marked residential stay exempt.
UPDATE public.contracts c SET vat_type = 'taxable'
FROM public.units u JOIN public.buildings b ON b.id = u.building_id
WHERE u.id = c.unit_id AND c.vat_type = 'exempt' AND b.building_type = 'commercial' AND COALESCE(u.usage, '') = '';

COMMIT;
