BEGIN;

-- Sign-up trial is now three months of Starter (with Pro features), was one month.
-- Accounts without a saved subscription row follow this date, so members who
-- are still in their trial also get the longer period.
CREATE OR REPLACE FUNCTION public.account_trial_end(p_owner uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT ((u.created_at AT TIME ZONE 'Asia/Seoul')::date + interval '3 months' - interval '1 day')::date
  FROM auth.users u WHERE u.id = p_owner;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
