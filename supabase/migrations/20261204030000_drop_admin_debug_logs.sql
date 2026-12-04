BEGIN;

-- The back-navigation diagnostics found the cause (the phone app was an Android WebView wrapper).
DROP FUNCTION public.site_admin_debug_log(jsonb, text);
DROP TABLE public.admin_debug_logs;

NOTIFY pgrst, 'reload schema';

COMMIT;
