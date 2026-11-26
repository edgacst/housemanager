BEGIN;

CREATE TABLE public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  building_id uuid NOT NULL REFERENCES public.buildings(id) DEFERRABLE INITIALLY DEFERRED,
  expense_date date NOT NULL,
  category text NOT NULL CHECK (category IN ('repair', 'maintenance', 'tax', 'other')),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 999999999999),
  memo text NOT NULL DEFAULT '' CHECK (char_length(memo) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX expenses_owner_date_idx ON public.expenses (owner_id, expense_date, id);
CREATE INDEX expenses_building_idx ON public.expenses (building_id);

ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses TO authenticated;

CREATE POLICY own_expenses ON public.expenses
  FOR ALL TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.buildings
      WHERE buildings.id = expenses.building_id AND buildings.owner_id = (SELECT auth.uid())
    )
  );

COMMIT;
