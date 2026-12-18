-- A member's bot setting names its member, and a family delete finds the bot rows.
--
-- Follow-up to 20261218160000 (a member's bot listens in the family chat):
--   * Each bot-setting policy now names the caller inline (the member row must
--     be the caller's own, active, in this household) instead of going through a
--     private helper the caller-naming probe cannot see. Same meaning as before:
--     only the member reads, writes or deletes their own bot's setting, and a
--     parent may read it.
--   * family_chat_bot_actions and family_chat_bot_settings get a leading
--     family_id index, so erasing a family does not scan either table.

create index if not exists family_chat_bot_actions_family_idx
  on public.family_chat_bot_actions(family_id);
create index if not exists family_chat_bot_settings_family_idx
  on public.family_chat_bot_settings(family_id);

drop policy if exists bot_settings_read on public.family_chat_bot_settings;
create policy bot_settings_read on public.family_chat_bot_settings for select to authenticated
  using (exists (select 1 from public.family_members m
      where m.id = family_chat_bot_settings.member_id and m.family_id = family_chat_bot_settings.family_id
        and m.user_id = auth.uid() and m.is_active)
    or public.can_manage_family(family_id));

drop policy if exists bot_settings_write on public.family_chat_bot_settings;
create policy bot_settings_write on public.family_chat_bot_settings for insert to authenticated
  with check (exists (select 1 from public.family_members m
      where m.id = family_chat_bot_settings.member_id and m.family_id = family_chat_bot_settings.family_id
        and m.user_id = auth.uid() and m.is_active)
    and (conversation_id is null or public.can_access_family_conversation(conversation_id)));

drop policy if exists bot_settings_update on public.family_chat_bot_settings;
create policy bot_settings_update on public.family_chat_bot_settings for update to authenticated
  using (exists (select 1 from public.family_members m
      where m.id = family_chat_bot_settings.member_id and m.family_id = family_chat_bot_settings.family_id
        and m.user_id = auth.uid() and m.is_active))
  with check (exists (select 1 from public.family_members m
      where m.id = family_chat_bot_settings.member_id and m.family_id = family_chat_bot_settings.family_id
        and m.user_id = auth.uid() and m.is_active)
    and (conversation_id is null or public.can_access_family_conversation(conversation_id)));

drop policy if exists bot_settings_delete on public.family_chat_bot_settings;
create policy bot_settings_delete on public.family_chat_bot_settings for delete to authenticated
  using (exists (select 1 from public.family_members m
      where m.id = family_chat_bot_settings.member_id and m.family_id = family_chat_bot_settings.family_id
        and m.user_id = auth.uid() and m.is_active));
