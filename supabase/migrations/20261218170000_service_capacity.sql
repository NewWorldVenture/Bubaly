-- Services & Growth (/admin/growth): usage readings over time, the plan the
-- owner says each service is on, and when each early warning was last sent.
-- Server-only: the service role reads and writes, nobody else sees a row.
-- Holds no family or member data, only service-level numbers.

CREATE TABLE IF NOT EXISTS public.service_usage_snapshots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  service_id text NOT NULL CHECK (service_id ~ '^[a-z_]{2,40}$'),
  metric_id text NOT NULL CHECK (metric_id ~ '^[a-z_]{2,40}$'),
  used numeric NOT NULL CHECK (used >= 0),
  usage_limit numeric CHECK (usage_limit IS NULL OR usage_limit >= 0),
  plan text CHECK (plan IS NULL OR plan ~ '^[a-z_]{2,40}$'),
  captured_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_usage_snapshots_metric_time_idx
  ON public.service_usage_snapshots (service_id, metric_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS service_usage_snapshots_time_idx
  ON public.service_usage_snapshots (captured_at);
ALTER TABLE public.service_usage_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_usage_snapshots FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.service_usage_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.service_usage_snapshots TO service_role;

CREATE TABLE IF NOT EXISTS public.service_plan_settings (
  service_id text PRIMARY KEY CHECK (service_id ~ '^[a-z_]{2,40}$'),
  plan text NOT NULL CHECK (plan ~ '^[a-z_]{2,40}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.service_plan_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_plan_settings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.service_plan_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.service_plan_settings TO service_role;

CREATE TABLE IF NOT EXISTS public.service_alert_state (
  alert_key text PRIMARY KEY CHECK (alert_key ~ '^[a-z_]{2,40}:[a-z_]{2,40}$'),
  level text NOT NULL CHECK (level IN ('ok', 'watch', 'act')),
  last_sent_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.service_alert_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_alert_state FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.service_alert_state FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.service_alert_state TO service_role;

-- Database and file-storage size for the admin screen, without opening
-- pg_database_size or storage.objects to anyone else.
CREATE OR REPLACE FUNCTION public.admin_service_usage()
RETURNS TABLE (db_bytes bigint, storage_bytes bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    pg_catalog.pg_database_size(pg_catalog.current_database())::bigint,
    COALESCE((SELECT pg_catalog.sum((o.metadata ->> 'size')::bigint) FROM storage.objects o), 0)::bigint;
$$;
REVOKE ALL ON FUNCTION public.admin_service_usage() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_service_usage() TO service_role;
