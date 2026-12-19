-- Data-isolation probe for supabase/production-catchup/2026-12-18_security_catchup.sql
-- Runs on a LOCAL copy of production's schema (see run-production-catchup-probe.sh),
-- never on production: it writes fixtures and needs superuser.
-- Every attempt runs as the client role inside a subtransaction that is always
-- rolled back, so attempts cannot affect each other.
-- Output: name|expected_after_catchup|actual   (actual: ok:<rows> or err:<sqlstate>)
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\pset fieldsep '|'
set client_min_messages = warning;

create or replace function pg_temp.try(p_role text, p_sub uuid, p_sql text) returns text
language plpgsql as $$
declare n bigint;
begin
  begin
    perform set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
    perform set_config('request.jwt.claim.role', p_role, true);
    execute format('set local role %I', p_role);
    if p_sql ~* '^\s*select' then execute p_sql into n; else execute p_sql; get diagnostics n = row_count; end if;
    raise exception using errcode = 'P0001', message = '__rollback__:' || coalesce(n, 0);
  exception when others then
    if sqlerrm like '__rollback__:%' then return 'ok:' || split_part(sqlerrm, ':', 2); end if;
    return 'err:' || sqlstate;
  end;
end $$;

-- ── fixtures (as superuser; fixed ids) ──────────────────────────────────────
-- family A: parent PA, adult AA, child CA (own login), teen TA (own login)
-- family B: parent PB
insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-0000000000a1','pa@probe.test'),
  ('a0000000-0000-4000-8000-0000000000a2','aa@probe.test'),
  ('a0000000-0000-4000-8000-0000000000a3','ca@probe.test'),
  ('a0000000-0000-4000-8000-0000000000a4','ta@probe.test'),
  ('b0000000-0000-4000-8000-0000000000b1','pb@probe.test')
on conflict do nothing;
insert into public.families (id, name, created_by) values
  ('f0000000-0000-4000-8000-00000000000a','Probe A','a0000000-0000-4000-8000-0000000000a1'),
  ('f0000000-0000-4000-8000-00000000000b','Probe B','b0000000-0000-4000-8000-0000000000b1')
on conflict do nothing;
insert into public.family_members (id, family_id, user_id, role, display_name) values
  ('c0000000-0000-4000-8000-0000000000a2','f0000000-0000-4000-8000-00000000000a','a0000000-0000-4000-8000-0000000000a2','adult','AA'),
  ('c0000000-0000-4000-8000-0000000000a3','f0000000-0000-4000-8000-00000000000a','a0000000-0000-4000-8000-0000000000a3','child','CA'),
  ('c0000000-0000-4000-8000-0000000000a4','f0000000-0000-4000-8000-00000000000a','a0000000-0000-4000-8000-0000000000a4','teen','TA')
on conflict do nothing;
insert into public.journal_entries (id, family_id, member_id, title, body, is_private, created_by) values
  ('d0000000-0000-4000-8000-0000000000c1','f0000000-0000-4000-8000-00000000000a','c0000000-0000-4000-8000-0000000000a3','child secret','private words',true,'a0000000-0000-4000-8000-0000000000a3')
on conflict do nothing;
insert into public.family_facts (id, family_id, member_id, category, label, value, created_by) values
  ('e0000000-0000-4000-8000-0000000000f1','f0000000-0000-4000-8000-00000000000a',null,'medical','Allergy','penicillin','a0000000-0000-4000-8000-0000000000a1'),
  ('e0000000-0000-4000-8000-0000000000f2','f0000000-0000-4000-8000-00000000000a',null,'preference','Pizza','plain','a0000000-0000-4000-8000-0000000000a1')
on conflict do nothing;

\set PA '''a0000000-0000-4000-8000-0000000000a1'''
\set AA '''a0000000-0000-4000-8000-0000000000a2'''
\set CA '''a0000000-0000-4000-8000-0000000000a3'''
\set TA '''a0000000-0000-4000-8000-0000000000a4'''
\set PB '''b0000000-0000-4000-8000-0000000000b1'''

select v.* from (values
-- role and family boundaries
 ('child makes self parent',            'err:42501', pg_temp.try('authenticated', :CA, $q$update public.family_members set role='parent' where id='c0000000-0000-4000-8000-0000000000a3'$q$)),
 ('teen makes self adult',              'err:42501', pg_temp.try('authenticated', :TA, $q$update public.family_members set role='adult' where id='c0000000-0000-4000-8000-0000000000a4'$q$)),
 ('child moves own row to family B',    'err:42501', pg_temp.try('authenticated', :CA, $q$update public.family_members set family_id='f0000000-0000-4000-8000-00000000000b' where id='c0000000-0000-4000-8000-0000000000a3'$q$)),
 ('child relinks own row to another account','err:42501', pg_temp.try('authenticated', :CA, $q$update public.family_members set user_id='b0000000-0000-4000-8000-0000000000b1' where id='c0000000-0000-4000-8000-0000000000a3'$q$)),
 ('child reactivates or removes self',  'err:42501', pg_temp.try('authenticated', :CA, $q$update public.family_members set is_active=false where id='c0000000-0000-4000-8000-0000000000a3'$q$)),
 ('adult makes self parent',            'err:42501', pg_temp.try('authenticated', :AA, $q$update public.family_members set role='parent' where id='c0000000-0000-4000-8000-0000000000a2'$q$)),
 ('adult demotes the parent',           'err:42501', pg_temp.try('authenticated', :AA, $q$update public.family_members set role='adult' where family_id='f0000000-0000-4000-8000-00000000000a' and role='parent'$q$)),
 ('adult removes the parent',           'err:42501', pg_temp.try('authenticated', :AA, $q$delete from public.family_members where family_id='f0000000-0000-4000-8000-00000000000a' and role='parent'$q$)),
 ('adult adds a new parent',            'err:42501', pg_temp.try('authenticated', :AA, $q$insert into public.family_members (family_id, role, display_name) values ('f0000000-0000-4000-8000-00000000000a','parent','X')$q$)),
 ('adult adds a member linked to another account','err:42501', pg_temp.try('authenticated', :AA, $q$insert into public.family_members (family_id, user_id, role, display_name) values ('f0000000-0000-4000-8000-00000000000a','b0000000-0000-4000-8000-0000000000b1','teen','X')$q$)),
 ('other family reads A members',       'ok:0',      pg_temp.try('authenticated', :PB, $q$select count(*) from public.family_members where family_id='f0000000-0000-4000-8000-00000000000a'$q$)),
 ('other family edits A member',        'ok:0',      pg_temp.try('authenticated', :PB, $q$update public.family_members set display_name='x' where family_id='f0000000-0000-4000-8000-00000000000a'$q$)),
 ('anon reads members',                 'ok:0',      pg_temp.try('anon', null,   $q$select count(*) from public.family_members$q$)),
-- private journals
 ('parent reads child private journal', 'ok:0',      pg_temp.try('authenticated', :PA, $q$select count(*) from public.journal_entries where id='d0000000-0000-4000-8000-0000000000c1'$q$)),
 ('sibling reads child private journal','ok:0',      pg_temp.try('authenticated', :TA, $q$select count(*) from public.journal_entries where id='d0000000-0000-4000-8000-0000000000c1'$q$)),
 ('adult rewrites child journal',       'ok:0',      pg_temp.try('authenticated', :AA, $q$update public.journal_entries set body='x' where id='d0000000-0000-4000-8000-0000000000c1'$q$)),
 ('parent deletes child journal',       'ok:0',      pg_temp.try('authenticated', :PA, $q$delete from public.journal_entries where id='d0000000-0000-4000-8000-0000000000c1'$q$)),
 ('parent writes journal as the child', 'err:42501', pg_temp.try('authenticated', :PA, $q$insert into public.journal_entries (family_id, member_id, title, body) values ('f0000000-0000-4000-8000-00000000000a','c0000000-0000-4000-8000-0000000000a3','x','x')$q$)),
 ('other family reads A journals',      'ok:0',      pg_temp.try('authenticated', :PB, $q$select count(*) from public.journal_entries where family_id='f0000000-0000-4000-8000-00000000000a'$q$)),
-- medical and account memory
 ('child reads medical fact',           'ok:0',      pg_temp.try('authenticated', :CA, $q$select count(*) from public.family_facts where id='e0000000-0000-4000-8000-0000000000f1'$q$)),
 ('child rewrites medical fact',        'ok:0',      pg_temp.try('authenticated', :CA, $q$update public.family_facts set value='none' where id='e0000000-0000-4000-8000-0000000000f1'$q$)),
 ('child deletes parent''s fact',       'ok:0',      pg_temp.try('authenticated', :CA, $q$delete from public.family_facts where id='e0000000-0000-4000-8000-0000000000f2'$q$)),
 ('child files a medical fact',         'err:42501', pg_temp.try('authenticated', :CA, $q$insert into public.family_facts (family_id, category, label, value, created_by) values ('f0000000-0000-4000-8000-00000000000a','medical','x','x','a0000000-0000-4000-8000-0000000000a3')$q$)),
 ('other family reads A facts',         'ok:0',      pg_temp.try('authenticated', :PB, $q$select count(*) from public.family_facts where family_id='f0000000-0000-4000-8000-00000000000a'$q$)),
-- functions open to the public key
 ('anon calls rate_limit_hit',          'err:42501', pg_temp.try('anon', null,   $q$select count(*) from public.rate_limit_hit('ip:1.2.3.4', 1, 60)$q$)),
 ('member uses someone else''s rate key','err:P0001',pg_temp.try('authenticated', :CA, $q$select count(*) from public.rate_limit_hit('ai-chat:a0000000-0000-4000-8000-0000000000a1', 1, 60)$q$)),
 ('anon claims marketing jobs',         'err:42501', pg_temp.try('anon', null,   $q$select count(*) from public.claim_marketing_generation_jobs(5)$q$)),
 ('member claims marketing jobs',       'err:42501', pg_temp.try('authenticated', :AA, $q$select count(*) from public.claim_marketing_generation_jobs(5)$q$)),
 ('anon reads support tickets',         'ok:0',      pg_temp.try('anon', null,   $q$select count(*) from public.support_tickets$q$)),
 ('anon reads admin users',             'ok:0',      pg_temp.try('anon', null,   $q$select count(*) from public.admin_users$q$)),
-- positive controls: what must keep working
 ('CONTROL parent makes child a teen',  'ok:1',      pg_temp.try('authenticated', :PA, $q$update public.family_members set role='teen' where id='c0000000-0000-4000-8000-0000000000a3'$q$)),
 ('CONTROL adult makes teen a child',   'ok:1',      pg_temp.try('authenticated', :AA, $q$update public.family_members set role='child' where id='c0000000-0000-4000-8000-0000000000a4'$q$)),
 ('CONTROL parent makes adult a parent','ok:1',      pg_temp.try('authenticated', :PA, $q$update public.family_members set role='parent' where id='c0000000-0000-4000-8000-0000000000a2'$q$)),
 ('CONTROL adult removes the child',    'ok:1',      pg_temp.try('authenticated', :AA, $q$update public.family_members set is_active=false where id='c0000000-0000-4000-8000-0000000000a3'$q$)),
 ('CONTROL adult adds an unlinked child','ok:1',     pg_temp.try('authenticated', :AA, $q$insert into public.family_members (family_id, role, display_name) values ('f0000000-0000-4000-8000-00000000000a','child','New kid')$q$)),
 ('CONTROL child edits own name',       'ok:1',      pg_temp.try('authenticated', :CA, $q$update public.family_members set display_name='C' where id='c0000000-0000-4000-8000-0000000000a3'$q$)),
 ('CONTROL child reads own journal',    'ok:1',      pg_temp.try('authenticated', :CA, $q$select count(*) from public.journal_entries where id='d0000000-0000-4000-8000-0000000000c1'$q$)),
 ('CONTROL child writes own journal',   'ok:1',      pg_temp.try('authenticated', :CA, $q$insert into public.journal_entries (family_id, member_id, title, body) values ('f0000000-0000-4000-8000-00000000000a','c0000000-0000-4000-8000-0000000000a3','x','x')$q$)),
 ('CONTROL parent reads medical fact',  'ok:1',      pg_temp.try('authenticated', :PA, $q$select count(*) from public.family_facts where id='e0000000-0000-4000-8000-0000000000f1'$q$)),
 ('CONTROL child reads pizza fact',     'ok:1',      pg_temp.try('authenticated', :CA, $q$select count(*) from public.family_facts where id='e0000000-0000-4000-8000-0000000000f2'$q$)),
 ('CONTROL member uses own rate key',   'ok:1',      pg_temp.try('authenticated', :CA, $q$select count(*) from public.rate_limit_hit('ai-chat:a0000000-0000-4000-8000-0000000000a3', 5, 60)$q$)),
 ('CONTROL server calls rate_limit_hit','ok:1',      pg_temp.try('service_role', null, $q$select count(*) from public.rate_limit_hit('ip:1.2.3.4', 5, 60)$q$)),
 ('CONTROL server claims marketing jobs','ok:0',     pg_temp.try('service_role', null, $q$select count(*) from public.claim_marketing_generation_jobs(5)$q$))
) as v(name, expected, actual);
