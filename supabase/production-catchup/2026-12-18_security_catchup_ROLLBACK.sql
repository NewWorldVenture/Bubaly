-- Rollback for 2026-12-18_security_catchup.sql: restores production's
-- pre-catch-up state exactly as read on 2026-12-18 (reopens the gaps).
begin;
drop trigger if exists trg_family_member_client_write_guard on public.family_members;
drop function if exists public.family_member_client_write_guard();

drop policy if exists journal_entries_select on public.journal_entries;
drop policy if exists journal_entries_insert on public.journal_entries;
drop policy if exists journal_entries_update on public.journal_entries;
drop policy if exists journal_entries_delete on public.journal_entries;
create policy "Members manage journal_entries" on public.journal_entries
  for all to authenticated
  using (public.is_family_member(family_id)) with check (public.is_family_member(family_id));

drop policy if exists family_facts_select on public.family_facts;
drop policy if exists family_facts_insert on public.family_facts;
drop policy if exists family_facts_update on public.family_facts;
drop policy if exists family_facts_delete on public.family_facts;
create policy family_facts_select on public.family_facts for select using (public.is_family_member(family_id));
create policy family_facts_insert on public.family_facts for insert with check (public.is_family_member(family_id));
create policy family_facts_update on public.family_facts for update
  using (public.is_family_member(family_id)) with check (public.is_family_member(family_id));
create policy family_facts_delete on public.family_facts for delete using (public.is_family_member(family_id));

drop function if exists public.is_self_member(uuid);

create or replace function public.rate_limit_hit(p_key text, p_limit integer, p_window_seconds integer)
returns table(allowed boolean, retry_after integer)
language plpgsql security definer set search_path = public as $$
declare
  v_window_start timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count integer;
begin
  insert into public.rate_limits (bucket_key, window_start, count)
  values (p_key, v_window_start, 1)
  on conflict (bucket_key, window_start)
  do update set count = public.rate_limits.count + 1, updated_at = now()
  returning count into v_count;
  if v_count > p_limit then
    return query select false,
      greatest(1, ceil(extract(epoch from (v_window_start + make_interval(secs => p_window_seconds)) - now())))::integer;
  else
    return query select true, 0;
  end if;
end;
$$;
grant execute on function public.rate_limit_hit(text, integer, integer) to anon, authenticated, service_role;

do $$
begin
  if to_regprocedure('public.claim_marketing_generation_jobs(integer)') is not null then
    execute 'grant execute on function public.claim_marketing_generation_jobs(integer) to anon, authenticated, service_role';
  end if;
end $$;
commit;
