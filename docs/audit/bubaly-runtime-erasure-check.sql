-- Regression: account/family hard deletion must not be vetoed by bot operations.
-- Uses the same Auth DELETE and family cascades as existing erasure probes.
-- Only generated synthetic fixtures; all changes, including controls, roll back.
\set ON_ERROR_STOP on
begin;
do $probe$
declare
  actor uuid := gen_random_uuid(); survivor uuid := gen_random_uuid();
  family uuid := gen_random_uuid(); other_family uuid := gen_random_uuid();
  list_id uuid := gen_random_uuid(); actor_key text := 'erasure:' || gen_random_uuid();
  survivor_key text := 'erasure:' || gen_random_uuid(); other_key text := 'erasure:' || gen_random_uuid();
  n integer;
begin
  insert into auth.users(id,email,is_anonymous,email_confirmed_at)
    values (actor,'bbi-erasure-' || actor || '@synthetic.test',false,now()),
           (survivor,'bbi-erasure-' || survivor || '@synthetic.test',false,now());
  insert into public.families(id,name,created_by)
    values (family,'Synthetic erasure fixture',survivor), (other_family,'Synthetic unaffected fixture',survivor);
  -- Keep another active parent: the existing last-manager guard is not the
  -- subject of this regression and must continue to apply.
  insert into public.family_members(family_id,user_id,role,display_name)
    values(family,actor,'parent','Synthetic departing member'),
          (family,survivor,'parent','Synthetic surviving member'),
          (other_family,survivor,'parent','Synthetic surviving member')
    on conflict(family_id,user_id) do update set role=excluded.role, is_active=true;
  insert into public.grocery_lists(id,family_id,name,created_by)
    values(list_id,family,'Synthetic groceries',survivor);
  insert into public.bubaly_runtime_operations(operation_key,family_id,actor_user_id,run_id,step_id,operation,operation_hash)
    values(actor_key,family,actor,gen_random_uuid(),gen_random_uuid(),'{}',repeat('a',64)),
          (survivor_key,family,survivor,gen_random_uuid(),gen_random_uuid(),'{}',repeat('b',64)),
          (other_key,other_family,survivor,gen_random_uuid(),gen_random_uuid(),'{}',repeat('c',64));
  if not exists(select 1 from bubaly_bot_private.personal_bot_admissions where account_id=actor) then
    raise exception 'CONTROL: confirmed actor admission was not created';
  end if;

  -- Account deletion while a native dispatch is in flight (task id not attached).
  delete from auth.users where id=actor;
  if exists(select 1 from public.bubaly_runtime_operations where actor_user_id=actor)
      or exists(select 1 from bubaly_bot_private.personal_bot_admissions where account_id=actor) then
    raise exception 'Account erasure retained bot operation/admission data';
  end if;
  if not exists(select 1 from public.families where id=family)
      or not exists(select 1 from public.family_members where family_id=family and user_id=survivor)
      or not exists(select 1 from public.bubaly_runtime_operations where operation_key=survivor_key)
      or not exists(select 1 from bubaly_bot_private.personal_bot_admissions where account_id=survivor) then
    raise exception 'Deleting one account erased another member or the family';
  end if;
  -- The actual adapter requires exactly one row on this acknowledgement.
  update public.bubaly_runtime_operations set runtime_task_id='synthetic-late-task' where operation_key=actor_key;
  get diagnostics n=row_count;
  if n<>0 then raise exception 'A late dispatch acknowledgment resurrected an erased operation'; end if;
  begin
    insert into public.grocery_items(family_id,list_id,name,created_by)
      values(family,list_id,'Synthetic late effect',actor);
    raise exception 'A stale account scope created an orphaned effect';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.bubaly_runtime_operations(operation_key,family_id,actor_user_id,run_id,step_id,operation,operation_hash)
      values(actor_key,family,actor,gen_random_uuid(),gen_random_uuid(),'{}',repeat('a',64));
    raise exception 'A retry recreated an erased account operation';
  exception when foreign_key_violation then null;
  end;

  -- Family deletion erases all its operation rows, not other families/accounts.
  delete from public.families where id=family;
  if exists(select 1 from public.bubaly_runtime_operations where family_id=family)
      or exists(select 1 from public.grocery_lists where id=list_id) then
    raise exception 'Family erasure retained operation/domain data';
  end if;
  if not exists(select 1 from public.families where id=other_family)
      or not exists(select 1 from public.bubaly_runtime_operations where operation_key=other_key)
      or not exists(select 1 from auth.users where id=survivor)
      or not exists(select 1 from bubaly_bot_private.personal_bot_admissions where account_id=survivor) then
    raise exception 'Family deletion erased another family or a surviving account';
  end if;
  update public.bubaly_runtime_operations set runtime_task_id='synthetic-late-family-task' where operation_key=survivor_key;
  get diagnostics n=row_count;
  if n<>0 then raise exception 'A late acknowledgment recreated a deleted family operation'; end if;
  begin
    insert into public.grocery_items(family_id,list_id,name,created_by)
      values(family,list_id,'Synthetic late family effect',survivor);
    raise exception 'A stale family scope created an orphaned effect';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.bubaly_runtime_operations(operation_key,family_id,actor_user_id,run_id,step_id,operation,operation_hash)
      values(survivor_key,family,survivor,gen_random_uuid(),gen_random_uuid(),'{}',repeat('b',64));
    raise exception 'A retry recreated an erased family operation';
  exception when foreign_key_violation then null;
  end;
  raise notice 'bubaly-runtime-erasure: account/family cascades, survivor isolation, late acknowledgments/effects and retries passed';
end;
$probe$;
rollback;
