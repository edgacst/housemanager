BEGIN;

ALTER TABLE public.units ADD CONSTRAINT units_id_building_key UNIQUE (id, building_id);

ALTER TABLE public.expenses
  ADD COLUMN unit_id uuid,
  ADD CONSTRAINT expenses_unit_building_fkey
    FOREIGN KEY (unit_id, building_id) REFERENCES public.units (id, building_id)
    ON DELETE SET NULL (unit_id);

CREATE INDEX expenses_unit_id_idx ON public.expenses (unit_id) WHERE unit_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';

COMMIT;
