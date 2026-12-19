-- Only the member or a parent undoes what a member's bot did.
--
-- 20261218230100 let three people undo a family-chat bot action: the member it
-- was for, a parent/adult who manages the family, or whoever wrote the chat
-- message. The last one let a sibling (or anyone who wrote the message) remove
-- another member's calendar event, reminder or chore, including one a parent
-- had approved. A member's bot works for its member, so now:
--   * the member themselves, or a parent/adult (can_manage_family), may undo;
--   * the writer may only withdraw their own request while it still waits for
--     a parent's yes (nothing has been created yet), never undo done work.
--
-- Same signature, security definer and search_path as before; grants restated.

create or replace function public.undo_family_chat_bot_action(p_action_id uuid)
returns public.family_chat_bot_actions language plpgsql security definer set search_path = '' as $$
declare a public.family_chat_bot_actions; src public.family_messages; owner_user uuid; chore uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to undo' using errcode = '42501'; end if;
  select * into a from public.family_chat_bot_actions where id = p_action_id for update;
  if not found or not messaging_private.can_access_conversation(a.conversation_id) then
    raise exception 'Action unavailable' using errcode = '42501';
  end if;
  select m.user_id into owner_user from public.family_members m where m.id = a.member_id;
  select * into src from public.family_messages where id = a.source_message_id;
  if a.status = 'undone' then
    if owner_user is not distinct from auth.uid() or public.can_manage_family(a.family_id)
      or (src.sender_id is not distinct from auth.uid() and a.undone_by is not distinct from auth.uid()) then return a; end if;
    raise exception 'Action unavailable' using errcode = '42501';
  end if;
  if not (owner_user is not distinct from auth.uid() or public.can_manage_family(a.family_id)
    or (src.sender_id is not distinct from auth.uid() and a.status = 'awaiting_approval')) then
    raise exception 'Only this member or a parent can undo it' using errcode = '42501';
  end if;
  if a.status = 'awaiting_approval' then
    update public.approval_requests set status = 'cancelled', updated_at = now()
      where id = a.approval_request_id and status = 'pending';
  elsif a.status not in ('done', 'approved') then
    raise exception 'Nothing to undo' using errcode = '22023';
  end if;
  if a.target_id is not null then
    case a.target_table
      when 'calendar_events' then delete from public.calendar_events where id = a.target_id and family_id = a.family_id;
      when 'reminders' then delete from public.reminders where id = a.target_id and family_id = a.family_id;
      when 'grocery_items' then delete from public.grocery_items where id = a.target_id and family_id = a.family_id;
      when 'chore_assignments' then
        select chore_id into chore from public.chore_assignments where id = a.target_id and family_id = a.family_id;
        delete from public.chore_assignments where id = a.target_id and family_id = a.family_id;
        if chore is not null and (a.payload ->> 'chore_created')::boolean is true then
          delete from public.chores c where c.id = chore and c.family_id = a.family_id
            and not exists (select 1 from public.chore_assignments x where x.chore_id = chore);
        end if;
      else null;
    end case;
  end if;
  update public.family_chat_bot_actions set status = 'undone', undone_at = now(), undone_by = auth.uid(), updated_at = now()
    where id = a.id returning * into a;
  return a;
end;
$$;
revoke all on function public.undo_family_chat_bot_action(uuid) from public, anon;
grant execute on function public.undo_family_chat_bot_action(uuid) to authenticated, service_role;
