BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions, pg_catalog;

-- Enforce exclusive occupancy even when two sessions save at the same time.
-- Both the start and end date are contract days.
ALTER TABLE public.contracts
  ADD CONSTRAINT contracts_no_overlapping_active_dates
  EXCLUDE USING gist (
    unit_id WITH =,
    daterange(start_date, end_date, '[]') WITH &&
  ) WHERE (status = 'active');

COMMENT ON COLUMN public.units.status IS
  'Legacy presentation field. Determine current occupancy from active contracts and their dates.';

-- Preserve older rows for review. Enforce the rule on every new or edited payment.
ALTER TABLE public.payments
  ADD CONSTRAINT payments_status_amount_consistent
  CHECK (
    (status = 'unpaid' AND amount_paid = 0 AND paid_at IS NULL)
    OR (status = 'partial' AND amount_paid > 0 AND paid_at IS NOT NULL)
    OR (status = 'paid' AND amount_paid >= 0 AND paid_at IS NOT NULL)
  ) NOT VALID;

COMMIT;
