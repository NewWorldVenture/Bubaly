-- Policy parity, part 5 of 5: 41 tables.
begin;
set local lock_timeout = '5s';
do $d$ declare r record; begin if (select count(*) from bubaly_restore_20261218.policy_parity_policies) = 0 then raise exception 'no restore point'; end if; for r in select tablename, policyname from pg_policies where schemaname='public' and tablename = any(array['social_settings','social_usage_events','subscriptions','subscriptions_tracked','symptom_logs','sync_accounts','sync_audit_logs','sync_calendar_events','sync_calendar_shares','sync_calendars','sync_change_logs','sync_conflict_resolutions','sync_conflicts','sync_connections','sync_event_attendees','sync_external_mappings','sync_job_runs','sync_jobs','sync_note_folders','sync_notes','sync_provider_errors','sync_reminder_lists','sync_reminders','sync_settings','sync_webhook_events','tax_documents','todo_items','transactions','trip_memories','trust_audit_logs','twin_simulations','vacation_activity_logs','vacation_activity_tickets','vacation_audit_logs','vacation_checklists','vacation_destinations','vacation_notifications','wallet_audit_logs','wallet_goals','watchlist_votes','wishlist_items']::text[]) loop execute format('drop policy %I on public.%I', r.policyname, r.tablename); end loop; end $d$;
alter table public."social_settings" enable row level security;
create policy "social_settings_delete" on public."social_settings" as permissive for delete to "authenticated"
  using (social_has_permission(family_id, 'manage_settings'::text));
create policy "social_settings_insert" on public."social_settings" as permissive for insert to "authenticated"
  with check (social_has_permission(family_id, 'manage_settings'::text));
create policy "social_settings_manage_settings_delete_guard" on public."social_settings" as restrictive for delete to "anon", "authenticated"
  using (social_has_permission(family_id, 'manage_settings'::text));
create policy "social_settings_manage_settings_insert_guard" on public."social_settings" as restrictive for insert to "anon", "authenticated"
  with check (social_has_permission(family_id, 'manage_settings'::text));
create policy "social_settings_manage_settings_update_guard" on public."social_settings" as restrictive for update to "anon", "authenticated"
  using (social_has_permission(family_id, 'manage_settings'::text))
  with check (social_has_permission(family_id, 'manage_settings'::text));
create policy "social_settings_select" on public."social_settings" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_settings_update" on public."social_settings" as permissive for update to "authenticated"
  using (social_has_permission(family_id, 'manage_settings'::text))
  with check (social_has_permission(family_id, 'manage_settings'::text));
alter table public."social_usage_events" enable row level security;
create policy "social_usage_events_insert" on public."social_usage_events" as permissive for insert to "authenticated"
  with check ((social_has_permission(family_id, 'generate_ai'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_usage_events_select" on public."social_usage_events" as permissive for select to public
  using (is_family_member(family_id));
alter table public."subscriptions" enable row level security;
create policy "subs_select" on public."subscriptions" as permissive for select to public
  using (is_family_member(family_id));
create policy "subscriptions_no_client_delete" on public."subscriptions" as restrictive for delete to "authenticated"
  using (false);
create policy "subscriptions_no_client_insert" on public."subscriptions" as restrictive for insert to "authenticated"
  with check (false);
create policy "subscriptions_no_client_update" on public."subscriptions" as restrictive for update to "authenticated"
  using (false)
  with check (false);
create policy "subscriptions_read" on public."subscriptions" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."subscriptions_tracked" enable row level security;
create policy "subscriptions_tracked_delete" on public."subscriptions_tracked" as permissive for delete to public
  using (can_manage_family(family_id));
create policy "subscriptions_tracked_insert" on public."subscriptions_tracked" as permissive for insert to public
  with check (can_manage_family(family_id));
create policy "subscriptions_tracked_not_a_guests_read" on public."subscriptions_tracked" as restrictive for select to "authenticated"
  using ((family_role(family_id) IS DISTINCT FROM 'guest'::member_role));
create policy "subscriptions_tracked_select" on public."subscriptions_tracked" as permissive for select to public
  using (is_family_member(family_id));
create policy "subscriptions_tracked_update" on public."subscriptions_tracked" as permissive for update to public
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."symptom_logs" enable row level security;
create policy "symptom_logs_member_insert" on public."symptom_logs" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "symptom_logs_owner_delete" on public."symptom_logs" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)));
create policy "symptom_logs_owner_update" on public."symptom_logs" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)))
  with check ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)));
create policy "symptom_logs_read" on public."symptom_logs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_accounts" enable row level security;
create policy "sync_accounts_delete" on public."sync_accounts" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (user_id = auth.uid())));
create policy "sync_accounts_insert" on public."sync_accounts" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (user_id = auth.uid())));
create policy "sync_accounts_select" on public."sync_accounts" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "sync_accounts_update" on public."sync_accounts" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (user_id = auth.uid())))
  with check ((is_family_member(family_id) AND (user_id = auth.uid())));
alter table public."sync_audit_logs" enable row level security;
create policy "sync_audit_logs_select" on public."sync_audit_logs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_calendar_events" enable row level security;
create policy "sync_calendar_events_select" on public."sync_calendar_events" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_calendar_shares" enable row level security;
create policy "sync_calendar_shares_select" on public."sync_calendar_shares" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_calendars" enable row level security;
create policy "sync_calendars_select" on public."sync_calendars" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_change_logs" enable row level security;
create policy "sync_change_logs_select" on public."sync_change_logs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_conflict_resolutions" enable row level security;
create policy "sync_conflict_resolutions_select" on public."sync_conflict_resolutions" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_conflicts" enable row level security;
create policy "sync_conflicts_select" on public."sync_conflicts" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_connections" enable row level security;
create policy "sync_connections_select" on public."sync_connections" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_event_attendees" enable row level security;
create policy "sync_event_attendees_select" on public."sync_event_attendees" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_external_mappings" enable row level security;
create policy "sync_external_mappings_owner_delete" on public."sync_external_mappings" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (EXISTS ( SELECT 1
   FROM sync_accounts a
  WHERE ((a.id = sync_external_mappings.account_id) AND (a.family_id = sync_external_mappings.family_id) AND (a.user_id = auth.uid()))))));
create policy "sync_external_mappings_owner_insert" on public."sync_external_mappings" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND ((user_id IS NULL) OR (user_id = auth.uid())) AND (EXISTS ( SELECT 1
   FROM sync_accounts a
  WHERE ((a.id = sync_external_mappings.account_id) AND (a.family_id = sync_external_mappings.family_id) AND (a.user_id = auth.uid()))))));
create policy "sync_external_mappings_owner_update" on public."sync_external_mappings" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (EXISTS ( SELECT 1
   FROM sync_accounts a
  WHERE ((a.id = sync_external_mappings.account_id) AND (a.family_id = sync_external_mappings.family_id) AND (a.user_id = auth.uid()))))))
  with check ((is_family_member(family_id) AND ((user_id IS NULL) OR (user_id = auth.uid())) AND (EXISTS ( SELECT 1
   FROM sync_accounts a
  WHERE ((a.id = sync_external_mappings.account_id) AND (a.family_id = sync_external_mappings.family_id) AND (a.user_id = auth.uid()))))));
create policy "sync_external_mappings_select" on public."sync_external_mappings" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_job_runs" enable row level security;
create policy "sync_job_runs_select" on public."sync_job_runs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_jobs" enable row level security;
create policy "sync_jobs_select" on public."sync_jobs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_note_folders" enable row level security;
create policy "sync_note_folders_select" on public."sync_note_folders" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_notes" enable row level security;
create policy "sync_notes_select" on public."sync_notes" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_provider_errors" enable row level security;
create policy "sync_provider_errors_select" on public."sync_provider_errors" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_reminder_lists" enable row level security;
create policy "sync_reminder_lists_select" on public."sync_reminder_lists" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_reminders" enable row level security;
create policy "sync_reminders_select" on public."sync_reminders" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_settings" enable row level security;
create policy "sync_settings_select" on public."sync_settings" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sync_webhook_events" enable row level security;
create policy "sync_webhook_events_select" on public."sync_webhook_events" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."tax_documents" enable row level security;
create policy "tax_documents_delete" on public."tax_documents" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "tax_documents_insert" on public."tax_documents" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "tax_documents_select" on public."tax_documents" as permissive for select to "authenticated"
  using ((can_manage_family(family_id) OR ((member_id IS NOT NULL) AND is_self_member(member_id) AND (family_role(family_id) = ANY (ARRAY['teen'::member_role, 'child'::member_role])))));
create policy "tax_documents_step_up_delete_guard" on public."tax_documents" as restrictive for delete to "authenticated"
  using ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "tax_documents_step_up_insert_guard" on public."tax_documents" as restrictive for insert to "authenticated"
  with check ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "tax_documents_step_up_select_guard" on public."tax_documents" as restrictive for select to "authenticated"
  using ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "tax_documents_step_up_update_guard" on public."tax_documents" as restrictive for update to "authenticated"
  using ((session_cleared_step_up() OR (NOT can_manage_family(family_id))))
  with check ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "tax_documents_update" on public."tax_documents" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."todo_items" enable row level security;
create policy "todo_items_delete" on public."todo_items" as permissive for delete to public
  using ((can_manage_family(family_id) OR (is_family_member(family_id) AND (created_by IN ( SELECT fm.id
   FROM family_members fm
  WHERE ((fm.family_id = todo_items.family_id) AND (fm.user_id = auth.uid()) AND fm.is_active))) AND (COALESCE((family_role(family_id))::text, 'guest'::text) <> ALL (ARRAY['guest'::text, 'caregiver'::text])))));
create policy "todo_items_insert" on public."todo_items" as permissive for insert to public
  with check (is_family_member(family_id));
create policy "todo_items_select" on public."todo_items" as permissive for select to public
  using (is_family_member(family_id));
create policy "todo_items_update" on public."todo_items" as permissive for update to public
  using (is_family_member(family_id))
  with check (is_family_member(family_id));
alter table public."transactions" enable row level security;
create policy "transactions_delete" on public."transactions" as permissive for delete to public
  using (can_manage_family(family_id));
create policy "transactions_insert" on public."transactions" as permissive for insert to public
  with check (can_manage_family(family_id));
create policy "transactions_manager_delete_guard" on public."transactions" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "transactions_manager_insert_guard" on public."transactions" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "transactions_manager_update_guard" on public."transactions" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "transactions_select" on public."transactions" as permissive for select to public
  using (is_family_member(family_id));
create policy "transactions_update" on public."transactions" as permissive for update to public
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."trip_memories" enable row level security;
create policy "trip_memories_delete" on public."trip_memories" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "trip_memories_insert" on public."trip_memories" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (family_role(family_id) <> 'guest'::member_role) AND (created_by = auth.uid())));
create policy "trip_memories_select" on public."trip_memories" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "trip_memories_update" on public."trip_memories" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR ((created_by = auth.uid()) AND (family_role(family_id) = ANY (ARRAY['teen'::member_role, 'caregiver'::member_role])))))
  with check ((can_manage_family(family_id) OR ((created_by = auth.uid()) AND (family_role(family_id) = ANY (ARRAY['teen'::member_role, 'caregiver'::member_role])))));
alter table public."trust_audit_logs" enable row level security;
create policy "trust_audit_read" on public."trust_audit_logs" as permissive for select to "authenticated"
  using (can_manage_family(family_id));
alter table public."twin_simulations" enable row level security;
create policy "twin_simulations_delete" on public."twin_simulations" as permissive for delete to public
  using (is_family_member(family_id));
create policy "twin_simulations_insert" on public."twin_simulations" as permissive for insert to public
  with check (is_family_member(family_id));
create policy "twin_simulations_select" on public."twin_simulations" as permissive for select to public
  using (is_family_member(family_id));
alter table public."vacation_activity_logs" enable row level security;
create policy "vacation_activity_logs_manager_delete_guard" on public."vacation_activity_logs" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "vacation_activity_logs_manager_insert_guard" on public."vacation_activity_logs" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_activity_logs_manager_update_guard" on public."vacation_activity_logs" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "vacation_activity_logs_mng_delete" on public."vacation_activity_logs" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "vacation_activity_logs_mng_insert" on public."vacation_activity_logs" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_activity_logs_mng_update" on public."vacation_activity_logs" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "vacation_activity_logs_select" on public."vacation_activity_logs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."vacation_activity_tickets" enable row level security;
create policy "vacation_activity_tickets_manager_delete_guard" on public."vacation_activity_tickets" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "vacation_activity_tickets_manager_insert_guard" on public."vacation_activity_tickets" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_activity_tickets_manager_update_guard" on public."vacation_activity_tickets" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "vacation_activity_tickets_mng_delete" on public."vacation_activity_tickets" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "vacation_activity_tickets_mng_insert" on public."vacation_activity_tickets" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_activity_tickets_mng_update" on public."vacation_activity_tickets" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "vacation_activity_tickets_select" on public."vacation_activity_tickets" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."vacation_audit_logs" enable row level security;
create policy "vacation_audit_logs_manager_delete_guard" on public."vacation_audit_logs" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "vacation_audit_logs_manager_insert_guard" on public."vacation_audit_logs" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_audit_logs_manager_update_guard" on public."vacation_audit_logs" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "vacation_audit_logs_mng_insert" on public."vacation_audit_logs" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_audit_logs_select" on public."vacation_audit_logs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."vacation_checklists" enable row level security;
create policy "vacation_checklists_manager_delete_guard" on public."vacation_checklists" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "vacation_checklists_manager_insert_guard" on public."vacation_checklists" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_checklists_manager_update_guard" on public."vacation_checklists" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "vacation_checklists_mng_delete" on public."vacation_checklists" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "vacation_checklists_mng_insert" on public."vacation_checklists" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_checklists_mng_update" on public."vacation_checklists" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "vacation_checklists_select" on public."vacation_checklists" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."vacation_destinations" enable row level security;
create policy "vacation_destinations_manager_delete_guard" on public."vacation_destinations" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "vacation_destinations_manager_insert_guard" on public."vacation_destinations" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_destinations_manager_update_guard" on public."vacation_destinations" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "vacation_destinations_mng_delete" on public."vacation_destinations" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "vacation_destinations_mng_insert" on public."vacation_destinations" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_destinations_mng_update" on public."vacation_destinations" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "vacation_destinations_select" on public."vacation_destinations" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."vacation_notifications" enable row level security;
create policy "vacation_notifications_manager_delete_guard" on public."vacation_notifications" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "vacation_notifications_manager_insert_guard" on public."vacation_notifications" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_notifications_manager_update_guard" on public."vacation_notifications" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "vacation_notifications_mng_delete" on public."vacation_notifications" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "vacation_notifications_mng_insert" on public."vacation_notifications" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "vacation_notifications_mng_update" on public."vacation_notifications" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "vacation_notifications_select" on public."vacation_notifications" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."wallet_audit_logs" enable row level security;
create policy "wallet_audit_logs_insert" on public."wallet_audit_logs" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (actor_user_id = auth.uid())));
create policy "wallet_audit_logs_select" on public."wallet_audit_logs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."wallet_goals" enable row level security;
create policy "wallet_goals_delete" on public."wallet_goals" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "wallet_goals_insert" on public."wallet_goals" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "wallet_goals_manager_delete_guard" on public."wallet_goals" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "wallet_goals_manager_insert_guard" on public."wallet_goals" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "wallet_goals_manager_update_guard" on public."wallet_goals" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "wallet_goals_select" on public."wallet_goals" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "wallet_goals_update" on public."wallet_goals" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."watchlist_votes" enable row level security;
create policy "watchlist_votes_delete" on public."watchlist_votes" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "watchlist_votes_insert" on public."watchlist_votes" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND is_self_member(member_id)));
create policy "watchlist_votes_select" on public."watchlist_votes" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "watchlist_votes_update" on public."watchlist_votes" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND is_self_member(member_id)))
  with check ((is_family_member(family_id) AND is_self_member(member_id)));
alter table public."wishlist_items" enable row level security;
create policy "wishlist_items_delete" on public."wishlist_items" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "wishlist_items_insert" on public."wishlist_items" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id)) AND (claimed_by IS NULL) AND (claimed_at IS NULL) AND (is_purchased = false)));
create policy "wishlist_items_select" on public."wishlist_items" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "wishlist_items_update" on public."wishlist_items" as permissive for update to "authenticated"
  using (is_family_member(family_id))
  with check (is_family_member(family_id));
do $c$ declare n int; begin select count(*) into n from pg_policies where schemaname='public' and tablename = any(array['social_settings','social_usage_events','subscriptions','subscriptions_tracked','symptom_logs','sync_accounts','sync_audit_logs','sync_calendar_events','sync_calendar_shares','sync_calendars','sync_change_logs','sync_conflict_resolutions','sync_conflicts','sync_connections','sync_event_attendees','sync_external_mappings','sync_job_runs','sync_jobs','sync_note_folders','sync_notes','sync_provider_errors','sync_reminder_lists','sync_reminders','sync_settings','sync_webhook_events','tax_documents','todo_items','transactions','trip_memories','trust_audit_logs','twin_simulations','vacation_activity_logs','vacation_activity_tickets','vacation_audit_logs','vacation_checklists','vacation_destinations','vacation_notifications','wallet_audit_logs','wallet_goals','watchlist_votes','wishlist_items']::text[]); if n <> 133 then raise exception 'part 5: expected 133 policies, found %', n; end if; end $c$;
commit;
