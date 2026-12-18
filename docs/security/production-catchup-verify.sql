-- Read-only. Safe to run on production (catalog reads only, no data).
-- Shows whether each gap in supabase/production-catchup/2026-12-18_security_catchup.sql
-- is open or closed. Every row should say 'closed' once the catch-up is applied.
select 'support inbox and admin list are server-only' as check,
       case when not exists (select 1 from pg_policies where schemaname='public'
              and tablename in ('support_tickets','admin_users') and roles <> '{service_role}')
            then 'closed' else 'OPEN' end as state
union all
select 'card and bid functions are server-only',
       case when not has_function_privilege('anon','public.wallet_reserve_card_auth(uuid,uuid,bigint,text,text)','execute')
             and not has_function_privilege('anon','public.marketplace_place_bid_unchecked(uuid,uuid,uuid,bigint)','execute')
            then 'closed' else 'OPEN' end
union all
select 'family member writes are guarded',
       case when exists (select 1 from pg_trigger where tgname='trg_family_member_client_write_guard'
              and tgrelid='public.family_members'::regclass) then 'closed' else 'OPEN' end
union all
select 'private journals are private',
       case when not exists (select 1 from pg_policies where schemaname='public' and tablename='journal_entries'
              and policyname='Members manage journal_entries')
             and exists (select 1 from pg_policies where schemaname='public' and tablename='journal_entries'
              and policyname='journal_entries_select') then 'closed' else 'OPEN' end
union all
select 'medical and account memory are a manager''s',
       case when exists (select 1 from pg_policies where schemaname='public' and tablename='family_facts'
              and policyname='family_facts_select' and qual like '%medical%') then 'closed' else 'OPEN' end
union all
select 'rate limiter is not open to the public key',
       case when not has_function_privilege('anon','public.rate_limit_hit(text,integer,integer)','execute')
            then 'closed' else 'OPEN' end
union all
select 'marketing job claim is server-only',
       case when to_regprocedure('public.claim_marketing_generation_jobs(integer)') is null
              or (not has_function_privilege('anon','public.claim_marketing_generation_jobs(integer)','execute')
                  and not has_function_privilege('authenticated','public.claim_marketing_generation_jobs(integer)','execute'))
            then 'closed' else 'OPEN' end;
