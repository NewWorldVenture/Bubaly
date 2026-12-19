CREATE OR REPLACE FUNCTION public.is_own_child_wallet(p_child_wallet_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (
    select 1 from public.child_wallets w
     where w.id = p_child_wallet_id
       and public.is_self_member(w.member_id)
  );
$function$

