-- One check on family_messages.kind, so 0163 can replay.
--
-- 20261218160000 added a second check that names `kind`
-- (family_messages_bot_note_shape). 0163 finds "the" kind check by looking for
-- one check whose definition mentions kind, drops it and adds
-- family_messages_kind_check, so with two such checks a replay of 0163 drops
-- the wrong one and then fails on the name. Fold the bot-note shape into the
-- one kind check. Same rows allowed as before.

alter table public.family_messages drop constraint if exists family_messages_bot_note_shape;
alter table public.family_messages drop constraint if exists family_messages_kind_check;
alter table public.family_messages add constraint family_messages_kind_check
  check (kind = any (array['text','image','file','voice','audio','poll','announcement','bot_note'])
    and (kind = 'bot_note') = (bot_member_id is not null)
    and (kind <> 'bot_note' or sender_id is null));
