BEGIN;

-- Site operator accounts are not paying subscribers: they sign up like everyone else and got the starter trial with
-- its limits and end date. Give them an unlimited, non-expiring plan flagged as operator. Revoking operator access
-- brings back whatever plan the account would otherwise have.
CREATE OR REPLACE FUNCTION public.account_plan(p_owner uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH saved AS (
    SELECT s.* FROM public.account_subscriptions s WHERE s.owner_id = p_owner
  ), state AS (
    SELECT COALESCE((SELECT plan FROM saved), 'starter') AS plan,
      CASE WHEN EXISTS (SELECT 1 FROM saved) THEN (SELECT ends_at FROM saved) ELSE public.account_trial_end(p_owner) END AS ends_at,
      COALESCE((SELECT trial FROM saved), true) AS trial,
      EXISTS (SELECT 1 FROM public.site_admins a WHERE a.user_id = p_owner) AS operator
  )
  SELECT CASE WHEN st.operator THEN jsonb_build_object(
      'plan', 'enterprise', 'saved_plan', st.plan, 'trial', false, 'ends_at', NULL, 'expired', false, 'operator', true,
      'limits', jsonb_build_object('buildings', NULL, 'units', NULL, 'members', NULL))
  ELSE jsonb_build_object(
    'plan', st.plan, 'saved_plan', st.plan, 'trial', st.trial, 'ends_at', st.ends_at, 'operator', false,
    'expired', COALESCE(st.ends_at < (now() AT TIME ZONE 'Asia/Seoul')::date, false),
    'limits', CASE st.plan
      WHEN 'starter' THEN jsonb_build_object('buildings', 10, 'units', 100, 'members', 5)
      WHEN 'pro' THEN jsonb_build_object('buildings', 20, 'units', 400, 'members', 10)
      ELSE jsonb_build_object('buildings', (SELECT max_buildings FROM saved), 'units', (SELECT max_units FROM saved),
        'members', (SELECT max_members FROM saved))
    END
  ) END FROM state st;
$$;

COMMIT;
