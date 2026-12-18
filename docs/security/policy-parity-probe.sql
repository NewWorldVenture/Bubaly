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


-- extra fixtures for the policy-parity checks
insert into public.bills (id, family_id, name, amount, due_date, created_by) values
  ('d1000000-0000-4000-8000-0000000000b1','f0000000-0000-4000-8000-00000000000a','Electric',120,current_date,'a0000000-0000-4000-8000-0000000000a1') on conflict do nothing;
insert into public.guardian_contacts (id, family_id, name, phone) values
  ('d1000000-0000-4000-8000-0000000000c1','f0000000-0000-4000-8000-00000000000a','Grandma','+15550000001') on conflict do nothing;
insert into public.guardian_audit_log (id, family_id, actor, action) values
  ('d1000000-0000-4000-8000-0000000000d1','f0000000-0000-4000-8000-00000000000a','system','rule_changed') on conflict do nothing;
insert into public.family_credentials (id, family_id, label, secret, created_by) values
  ('d1000000-0000-4000-8000-0000000000e1','f0000000-0000-4000-8000-00000000000a','Wifi','hunter2','a0000000-0000-4000-8000-0000000000a1') on conflict do nothing;
insert into public.financial_accounts (id, family_id, name, type, balance) values
  ('d1000000-0000-4000-8000-0000000000f1','f0000000-0000-4000-8000-00000000000a','Checking','checking',1000) on conflict do nothing;

select v.* from (values
 ('child adds a bill',                        'err:42501', pg_temp.try('authenticated', :CA, $q$insert into public.bills (family_id, name, amount, due_date) values ('f0000000-0000-4000-8000-00000000000a','x',1,current_date)$q$)),
 ('child changes a bill amount',              'ok:0',      pg_temp.try('authenticated', :CA, $q$update public.bills set amount=1 where id='d1000000-0000-4000-8000-0000000000b1'$q$)),
 ('child deletes a bill',                     'ok:0',      pg_temp.try('authenticated', :CA, $q$delete from public.bills where id='d1000000-0000-4000-8000-0000000000b1'$q$)),
 ('child changes account balance',            'ok:0',      pg_temp.try('authenticated', :CA, $q$update public.financial_accounts set balance=0 where id='d1000000-0000-4000-8000-0000000000f1'$q$)),
 ('child allowlists a caller',                'err:42501', pg_temp.try('authenticated', :CA, $q$insert into public.guardian_contacts (family_id, name, phone, trust_level) values ('f0000000-0000-4000-8000-00000000000a','x','+15550000009','immediate_family')$q$)),
 ('child removes a guardian contact',         'ok:0',      pg_temp.try('authenticated', :CA, $q$delete from public.guardian_contacts where id='d1000000-0000-4000-8000-0000000000c1'$q$)),
 ('child wipes the guardian audit log',       'ok:0',      pg_temp.try('authenticated', :CA, $q$delete from public.guardian_audit_log where family_id='f0000000-0000-4000-8000-00000000000a'$q$)),
 ('adult writes the guardian audit log',      'err:42501', pg_temp.try('authenticated', :AA, $q$insert into public.guardian_audit_log (family_id, actor, action) values ('f0000000-0000-4000-8000-00000000000a','user','x')$q$)),
 ('child reads the password vault',           'ok:0',      pg_temp.try('authenticated', :CA, $q$select count(*) from public.family_credentials where family_id='f0000000-0000-4000-8000-00000000000a'$q$)),
 ('teen reads the password vault',            'ok:0',      pg_temp.try('authenticated', :TA, $q$select count(*) from public.family_credentials where family_id='f0000000-0000-4000-8000-00000000000a'$q$)),
 ('child creates a child login',              'err:42501', pg_temp.try('authenticated', :CA, $q$insert into public.child_logins (family_id, member_id, username) values ('f0000000-0000-4000-8000-00000000000a','c0000000-0000-4000-8000-0000000000a4','sib')$q$)),
 ('child logs a location for a sibling',      'err:42501', pg_temp.try('authenticated', :CA, $q$insert into public.location_events (family_id, member_id, event_type, latitude, longitude) values ('f0000000-0000-4000-8000-00000000000a','c0000000-0000-4000-8000-0000000000a4','arrived',0,0)$q$)),
 ('other family reads A bills',               'ok:0',      pg_temp.try('authenticated', :PB, $q$select count(*) from public.bills where family_id='f0000000-0000-4000-8000-00000000000a'$q$)),
 ('anon reads bills',                         'ok:0',      pg_temp.try('anon', null,   $q$select count(*) from public.bills$q$)),
-- what must keep working
 ('CONTROL parent adds a bill',               'ok:1',      pg_temp.try('authenticated', :PA, $q$insert into public.bills (family_id, name, amount, due_date) values ('f0000000-0000-4000-8000-00000000000a','x',1,current_date)$q$)),
 ('CONTROL adult changes a bill',             'ok:1',      pg_temp.try('authenticated', :AA, $q$update public.bills set amount=2 where id='d1000000-0000-4000-8000-0000000000b1'$q$)),
 ('CONTROL child sees the bills',             'ok:1',      pg_temp.try('authenticated', :CA, $q$select count(*) from public.bills where id='d1000000-0000-4000-8000-0000000000b1'$q$)),
 ('CONTROL parent adds a guardian contact',   'ok:1',      pg_temp.try('authenticated', :PA, $q$insert into public.guardian_contacts (family_id, name, phone) values ('f0000000-0000-4000-8000-00000000000a','x','+15550000008')$q$)),
 ('CONTROL child sees guardian contacts',     'ok:1',      pg_temp.try('authenticated', :CA, $q$select count(*) from public.guardian_contacts where id='d1000000-0000-4000-8000-0000000000c1'$q$)),
 ('CONTROL parent reads the password vault',  'ok:1',      pg_temp.try('authenticated', :PA, $q$select count(*) from public.family_credentials where family_id='f0000000-0000-4000-8000-00000000000a'$q$)),
 ('CONTROL child logs own location',          'ok:1',      pg_temp.try('authenticated', :CA, $q$insert into public.location_events (family_id, member_id, event_type, latitude, longitude) values ('f0000000-0000-4000-8000-00000000000a','c0000000-0000-4000-8000-0000000000a3','arrived',0,0)$q$))
) v(name, expected, actual);
