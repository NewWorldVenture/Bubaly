-- Bubaly :: the family OS "is the caller named here" helper is not callable over the API.
--
-- family_os_is_named(family, members) is a security definer helper that three row level
-- security policies use (family_os_workflows, family_os_approvals, family_os_event_links).
-- In the public schema, signed-in users could also call it directly as an RPC
-- (/rest/v1/rpc/family_os_is_named). Supabase's security advisor flags that.
--
-- The policies need signed-in users to keep EXECUTE on it, so revoking EXECUTE would
-- break them. Instead the function moves to a schema the API does not expose. Policies
-- refer to the function itself, not its name, so they keep working unchanged.
create schema if not exists family_os_private;
revoke all on schema family_os_private from public, anon;
grant usage on schema family_os_private to authenticated, service_role;

do $$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'family_os_is_named'
      and pg_get_function_identity_arguments(p.oid) = 'p_family_id uuid, p_member_ids uuid[]'
  ) then
    alter function public.family_os_is_named(uuid, uuid[]) set schema family_os_private;
  end if;
end $$;

revoke all on function family_os_private.family_os_is_named(uuid, uuid[]) from public, anon;
grant execute on function family_os_private.family_os_is_named(uuid, uuid[]) to authenticated, service_role;
