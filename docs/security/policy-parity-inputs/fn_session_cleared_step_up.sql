CREATE OR REPLACE FUNCTION public.session_cleared_step_up()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    (not exists (
      select 1 from auth.mfa_factors f
      where f.user_id = auth.uid() and f.status = 'verified'
    ))
    or coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$function$

