-- Server-only immutable operation/outbox. This does not change existing tool
-- reservations or their domain-effect uniqueness constraints. Immutability is
-- for live parents, not a retention exception: normal account/family erasure
-- removes the corresponding operations (see family-erasure-leaves-nothing).
CREATE TABLE IF NOT EXISTS public.bubaly_runtime_operations (
  operation_key text PRIMARY KEY,
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  step_id uuid NOT NULL,
  operation jsonb NOT NULL,
  operation_hash text NOT NULL,
  runtime_task_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(family_id,actor_user_id,run_id,step_id)
);
-- The composite unique index already leads on family_id; account erasure
-- also needs a leading actor index rather than scanning every household.
CREATE INDEX IF NOT EXISTS bubaly_runtime_operations_actor_idx ON public.bubaly_runtime_operations(actor_user_id);
ALTER TABLE public.bubaly_runtime_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bubaly_runtime_operations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.bubaly_runtime_operations FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.bubaly_runtime_operations TO service_role;
CREATE OR REPLACE FUNCTION public.guard_bubaly_runtime_operation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF (NEW.operation_key,NEW.family_id,NEW.actor_user_id,NEW.run_id,NEW.step_id,NEW.operation,NEW.operation_hash)
    IS DISTINCT FROM (OLD.operation_key,OLD.family_id,OLD.actor_user_id,OLD.run_id,OLD.step_id,OLD.operation,OLD.operation_hash)
    OR (OLD.runtime_task_id IS NOT NULL AND NEW.runtime_task_id IS DISTINCT FROM OLD.runtime_task_id) THEN
    RAISE EXCEPTION 'Immutable runtime operation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_bubaly_runtime_operation ON public.bubaly_runtime_operations;
CREATE TRIGGER guard_bubaly_runtime_operation BEFORE UPDATE ON public.bubaly_runtime_operations
  FOR EACH ROW EXECUTE FUNCTION public.guard_bubaly_runtime_operation();
REVOKE ALL ON FUNCTION public.guard_bubaly_runtime_operation() FROM PUBLIC,anon,authenticated;
