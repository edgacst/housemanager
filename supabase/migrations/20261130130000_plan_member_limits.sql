BEGIN;

-- Team member (sub-account) limits: starter 5, pro 10.
-- Effective plan and limits of an account. NULL limit = unlimited.
-- Kept in step with src/lib/subscriptionPlans.ts.
CREATE OR REPLACE FUNCTION public.account_plan(p_owner uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH saved AS (
    SELECT s.* FROM public.account_subscriptions s WHERE s.owner_id = p_owner
  ), state AS (
    SELECT COALESCE((SELECT plan FROM saved), 'free') AS saved_plan,
      (SELECT ends_at FROM saved) AS ends_at,
      COALESCE((SELECT ends_at < (now() AT TIME ZONE 'Asia/Seoul')::date FROM saved), false) AS expired
  ), effective AS (
    SELECT CASE WHEN expired THEN 'free' ELSE saved_plan END AS plan, saved_plan, ends_at, expired FROM state
  )
  SELECT jsonb_build_object(
    'plan', e.plan, 'saved_plan', e.saved_plan, 'ends_at', e.ends_at, 'expired', e.expired,
    'limits', CASE e.plan
      WHEN 'free' THEN jsonb_build_object('buildings', 1, 'units', 3, 'members', 0)
      WHEN 'starter' THEN jsonb_build_object('buildings', 3, 'units', 50, 'members', 5)
      WHEN 'pro' THEN jsonb_build_object('buildings', 10, 'units', 200, 'members', 10)
      ELSE jsonb_build_object('buildings', (SELECT max_buildings FROM saved), 'units', (SELECT max_units FROM saved),
        'members', (SELECT max_members FROM saved))
    END
  ) FROM effective e;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
