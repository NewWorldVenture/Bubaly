CREATE OR REPLACE FUNCTION public.is_marketplace_order_party(p_order_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.marketplace_orders o
     where o.id = p_order_id
       and (public.marketplace_member_id(o.family_id) in (o.buyer_member, o.seller_member)
            or (o.buyer_family_id is not null
                and public.marketplace_member_id(o.buyer_family_id) = o.buyer_member))
  );
$function$

