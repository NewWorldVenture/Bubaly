CREATE OR REPLACE FUNCTION public.marketplace_listing_visible_to(p_listing_id uuid, p_family_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select public.is_family_member(p_family_id)
     and exists (
       select 1
         from public.marketplace_listings l
        where l.id = p_listing_id
          and (l.family_id = p_family_id
               or exists (select 1
                            from public.marketplace_listing_shares s
                            join public.marketplace_circle_members m on m.circle_id = s.circle_id
                           where s.listing_id = l.id
                             and m.family_id = p_family_id)));
$function$

