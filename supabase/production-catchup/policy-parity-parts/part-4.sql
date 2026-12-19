-- Policy parity, part 4 of 5: 36 tables.
begin;
set local lock_timeout = '5s';
do $d$ declare r record; begin if (select count(*) from bubaly_restore_20261218.policy_parity_policies) = 0 then raise exception 'no restore point'; end if; for r in select tablename, policyname from pg_policies where schemaname='public' and tablename = any(array['money_timeline_insights','network_consent','network_contributions','notifications','nutrition_logs','onboarding_imports','pay_handles','reasoning_snapshots','reward_redemptions','safety_check_ins','savings_goals','screen_time_entries','screen_time_limits','sleep_checkins','sleep_logs','social_access_permissions','social_account_tokens','social_accounts','social_ai_generations','social_analytics_snapshots','social_audit_logs','social_calendar_items','social_campaigns','social_comments','social_content_templates','social_feed_items','social_media_library','social_messages','social_post_assets','social_post_targets','social_post_variants','social_posts','social_provider_errors','social_publish_jobs','social_publish_results','social_schedules']::text[]) loop execute format('drop policy %I on public.%I', r.policyname, r.tablename); end loop; end $d$;
alter table public."money_timeline_insights" enable row level security;
create policy "money_timeline_insights_delete" on public."money_timeline_insights" as permissive for delete to public
  using (can_manage_family(family_id));
create policy "money_timeline_insights_insert" on public."money_timeline_insights" as permissive for insert to public
  with check (can_manage_family(family_id));
create policy "money_timeline_insights_manager_delete_guard" on public."money_timeline_insights" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "money_timeline_insights_manager_insert_guard" on public."money_timeline_insights" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "money_timeline_insights_manager_update_guard" on public."money_timeline_insights" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "money_timeline_insights_select" on public."money_timeline_insights" as permissive for select to public
  using (is_family_member(family_id));
create policy "money_timeline_insights_update" on public."money_timeline_insights" as permissive for update to public
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."network_consent" enable row level security;
create policy "network_consent_delete" on public."network_consent" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "network_consent_insert" on public."network_consent" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "network_consent_select" on public."network_consent" as permissive for select to public
  using (is_family_member(family_id));
create policy "network_consent_update" on public."network_consent" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."network_contributions" enable row level security;
create policy "network_contributions_delete" on public."network_contributions" as permissive for delete to public
  using (is_family_member(family_id));
create policy "network_contributions_select" on public."network_contributions" as permissive for select to public
  using (is_family_member(family_id));
alter table public."notifications" enable row level security;
create policy "message_notice_current_access" on public."notifications" as restrictive for select to "authenticated"
  using (((related_type IS DISTINCT FROM 'family_message'::text) OR messaging_private.can_access_message_notice(id)));
create policy "message_notice_current_update" on public."notifications" as restrictive for update to "authenticated"
  using (((related_type IS DISTINCT FROM 'family_message'::text) OR messaging_private.can_access_message_notice(id)))
  with check (((related_type IS DISTINCT FROM 'family_message'::text) OR messaging_private.can_access_message_notice(id)));
create policy "message_notice_server_authorship" on public."notifications" as restrictive for insert to "authenticated"
  with check ((related_type IS DISTINCT FROM 'family_message'::text));
create policy "notif_delete" on public."notifications" as permissive for delete to public
  using (((user_id = auth.uid()) OR can_manage_family(family_id)));
create policy "notif_insert" on public."notifications" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (user_id = auth.uid())));
create policy "notif_select" on public."notifications" as permissive for select to public
  using (((user_id = auth.uid()) OR ((user_id IS NULL) AND is_family_member(family_id))));
create policy "notif_update" on public."notifications" as permissive for update to public
  using (((user_id = auth.uid()) OR ((user_id IS NULL) AND is_family_member(family_id))));
alter table public."nutrition_logs" enable row level security;
create policy "nutrition_logs_member_insert" on public."nutrition_logs" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "nutrition_logs_owner_delete" on public."nutrition_logs" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)));
create policy "nutrition_logs_owner_update" on public."nutrition_logs" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)))
  with check ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)));
create policy "nutrition_logs_read" on public."nutrition_logs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "nutrition_logs_select" on public."nutrition_logs" as permissive for select to public
  using (is_family_member(family_id));
alter table public."onboarding_imports" enable row level security;
create policy "onboarding_imports_delete" on public."onboarding_imports" as permissive for delete to public
  using (is_family_member(family_id));
create policy "onboarding_imports_insert" on public."onboarding_imports" as permissive for insert to public
  with check (is_family_member(family_id));
create policy "onboarding_imports_select" on public."onboarding_imports" as permissive for select to public
  using (is_family_member(family_id));
alter table public."pay_handles" enable row level security;
create policy "pay_handles_delete" on public."pay_handles" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "pay_handles_insert" on public."pay_handles" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "pay_handles_manager_delete_guard" on public."pay_handles" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "pay_handles_manager_insert_guard" on public."pay_handles" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "pay_handles_manager_update_guard" on public."pay_handles" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "pay_handles_select" on public."pay_handles" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "pay_handles_update" on public."pay_handles" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."reasoning_snapshots" enable row level security;
create policy "reasoning_snapshots_insert" on public."reasoning_snapshots" as permissive for insert to public
  with check (is_family_member(family_id));
create policy "reasoning_snapshots_select" on public."reasoning_snapshots" as permissive for select to public
  using (is_family_member(family_id));
create policy "reasoning_snapshots_update" on public."reasoning_snapshots" as permissive for update to public
  using (is_family_member(family_id));
alter table public."reward_redemptions" enable row level security;
create policy "reward_redemptions_delete" on public."reward_redemptions" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "reward_redemptions_insert" on public."reward_redemptions" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "reward_redemptions_select" on public."reward_redemptions" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "reward_redemptions_update" on public."reward_redemptions" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR (is_self_member(member_id) AND (status = 'requested'::redemption_status))))
  with check ((can_manage_family(family_id) OR (is_self_member(member_id) AND (status = ANY (ARRAY['requested'::redemption_status, 'cancelled'::redemption_status])))));
alter table public."safety_check_ins" enable row level security;
create policy "safety_check_ins_delete" on public."safety_check_ins" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "safety_check_ins_insert" on public."safety_check_ins" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "safety_check_ins_select" on public."safety_check_ins" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "safety_check_ins_update" on public."safety_check_ins" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))))
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
alter table public."savings_goals" enable row level security;
create policy "savings_goals_delete" on public."savings_goals" as permissive for delete to public
  using (can_manage_family(family_id));
create policy "savings_goals_insert" on public."savings_goals" as permissive for insert to public
  with check (can_manage_family(family_id));
create policy "savings_goals_manager_delete_guard" on public."savings_goals" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "savings_goals_manager_insert_guard" on public."savings_goals" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "savings_goals_manager_update_guard" on public."savings_goals" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "savings_goals_select" on public."savings_goals" as permissive for select to public
  using (is_family_member(family_id));
create policy "savings_goals_step_up_delete_guard" on public."savings_goals" as restrictive for delete to "authenticated"
  using (session_cleared_step_up());
create policy "savings_goals_step_up_insert_guard" on public."savings_goals" as restrictive for insert to "authenticated"
  with check (session_cleared_step_up());
create policy "savings_goals_step_up_update_guard" on public."savings_goals" as restrictive for update to "authenticated"
  using (session_cleared_step_up())
  with check (session_cleared_step_up());
create policy "savings_goals_update" on public."savings_goals" as permissive for update to public
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."screen_time_entries" enable row level security;
create policy "screen_time_entries_attribution_guard" on public."screen_time_entries" as restrictive for insert to "authenticated"
  with check ((logged_by = auth.uid()));
create policy "screen_time_entries_delete" on public."screen_time_entries" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "screen_time_entries_insert" on public."screen_time_entries" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "screen_time_entries_select" on public."screen_time_entries" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "screen_time_entries_update" on public."screen_time_entries" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."screen_time_limits" enable row level security;
create policy "screen_time_limits_manager_delete_guard" on public."screen_time_limits" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "screen_time_limits_manager_insert_guard" on public."screen_time_limits" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "screen_time_limits_manager_update_guard" on public."screen_time_limits" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "screen_time_limits_mng_delete" on public."screen_time_limits" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "screen_time_limits_mng_insert" on public."screen_time_limits" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "screen_time_limits_mng_update" on public."screen_time_limits" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "screen_time_limits_select" on public."screen_time_limits" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sleep_checkins" enable row level security;
create policy "sleep_checkins_member_insert" on public."sleep_checkins" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "sleep_checkins_owner_delete" on public."sleep_checkins" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)));
create policy "sleep_checkins_owner_update" on public."sleep_checkins" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)))
  with check ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)));
create policy "sleep_checkins_read" on public."sleep_checkins" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."sleep_logs" enable row level security;
create policy "sleep_logs_member_insert" on public."sleep_logs" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "sleep_logs_owner_delete" on public."sleep_logs" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)));
create policy "sleep_logs_owner_update" on public."sleep_logs" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)))
  with check ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)));
create policy "sleep_logs_read" on public."sleep_logs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."social_access_permissions" enable row level security;
create policy "social_access_permissions_delete" on public."social_access_permissions" as permissive for delete to public
  using ((is_family_admin(family_id) OR social_has_permission(family_id, 'manage_access'::text)));
create policy "social_access_permissions_insert" on public."social_access_permissions" as permissive for insert to public
  with check ((is_family_admin(family_id) OR social_has_permission(family_id, 'manage_access'::text)));
create policy "social_access_permissions_select" on public."social_access_permissions" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_access_permissions_update" on public."social_access_permissions" as permissive for update to public
  using ((is_family_admin(family_id) OR social_has_permission(family_id, 'manage_access'::text)))
  with check ((is_family_admin(family_id) OR social_has_permission(family_id, 'manage_access'::text)));
alter table public."social_account_tokens" enable row level security;
alter table public."social_accounts" enable row level security;
create policy "social_accounts_delete" on public."social_accounts" as permissive for delete to "authenticated"
  using (social_has_permission(family_id, 'connect_accounts'::text));
create policy "social_accounts_insert" on public."social_accounts" as permissive for insert to "authenticated"
  with check (social_has_permission(family_id, 'connect_accounts'::text));
create policy "social_accounts_select" on public."social_accounts" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_accounts_update" on public."social_accounts" as permissive for update to "authenticated"
  using (social_has_permission(family_id, 'connect_accounts'::text))
  with check (social_has_permission(family_id, 'connect_accounts'::text));
alter table public."social_ai_generations" enable row level security;
create policy "social_ai_generations_delete" on public."social_ai_generations" as permissive for delete to "authenticated"
  using (social_has_permission(family_id, 'generate_ai'::text));
create policy "social_ai_generations_insert" on public."social_ai_generations" as permissive for insert to "authenticated"
  with check (social_has_permission(family_id, 'generate_ai'::text));
create policy "social_ai_generations_select" on public."social_ai_generations" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_ai_generations_update" on public."social_ai_generations" as permissive for update to "authenticated"
  using (social_has_permission(family_id, 'generate_ai'::text))
  with check (social_has_permission(family_id, 'generate_ai'::text));
alter table public."social_analytics_snapshots" enable row level security;
create policy "social_analytics_snapshots_select" on public."social_analytics_snapshots" as permissive for select to public
  using (is_family_member(family_id));
alter table public."social_audit_logs" enable row level security;
create policy "social_audit_logs_select" on public."social_audit_logs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."social_calendar_items" enable row level security;
create policy "social_calendar_items_delete" on public."social_calendar_items" as permissive for delete to "authenticated"
  using ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_calendar_items_insert" on public."social_calendar_items" as permissive for insert to "authenticated"
  with check ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_calendar_items_select" on public."social_calendar_items" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_calendar_items_update" on public."social_calendar_items" as permissive for update to "authenticated"
  using ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)))
  with check ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
alter table public."social_campaigns" enable row level security;
create policy "social_campaigns_delete" on public."social_campaigns" as permissive for delete to "authenticated"
  using ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_campaigns_insert" on public."social_campaigns" as permissive for insert to "authenticated"
  with check ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_campaigns_select" on public."social_campaigns" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_campaigns_update" on public."social_campaigns" as permissive for update to "authenticated"
  using ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)))
  with check ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
alter table public."social_comments" enable row level security;
create policy "social_comments_select" on public."social_comments" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_comments_update" on public."social_comments" as permissive for update to "authenticated"
  using (social_has_permission(family_id, 'view_feed'::text))
  with check (social_has_permission(family_id, 'view_feed'::text));
alter table public."social_content_templates" enable row level security;
create policy "social_content_templates_delete" on public."social_content_templates" as permissive for delete to "authenticated"
  using ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_content_templates_insert" on public."social_content_templates" as permissive for insert to "authenticated"
  with check ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_content_templates_select" on public."social_content_templates" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_content_templates_update" on public."social_content_templates" as permissive for update to "authenticated"
  using ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)))
  with check ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
alter table public."social_feed_items" enable row level security;
create policy "social_feed_items_select" on public."social_feed_items" as permissive for select to public
  using (is_family_member(family_id));
alter table public."social_media_library" enable row level security;
create policy "social_media_library_delete" on public."social_media_library" as permissive for delete to "authenticated"
  using (social_has_permission(family_id, 'upload_media'::text));
create policy "social_media_library_insert" on public."social_media_library" as permissive for insert to "authenticated"
  with check (social_has_permission(family_id, 'upload_media'::text));
create policy "social_media_library_select" on public."social_media_library" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_media_library_update" on public."social_media_library" as permissive for update to "authenticated"
  using (social_has_permission(family_id, 'upload_media'::text))
  with check (social_has_permission(family_id, 'upload_media'::text));
alter table public."social_messages" enable row level security;
create policy "social_messages_select" on public."social_messages" as permissive for select to public
  using (is_family_member(family_id));
alter table public."social_post_assets" enable row level security;
create policy "social_post_assets_delete" on public."social_post_assets" as permissive for delete to "authenticated"
  using ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_post_assets_insert" on public."social_post_assets" as permissive for insert to "authenticated"
  with check ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_post_assets_select" on public."social_post_assets" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_post_assets_update" on public."social_post_assets" as permissive for update to "authenticated"
  using ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)))
  with check ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
alter table public."social_post_targets" enable row level security;
create policy "social_post_targets_delete" on public."social_post_targets" as permissive for delete to "authenticated"
  using ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_post_targets_insert" on public."social_post_targets" as permissive for insert to "authenticated"
  with check ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_post_targets_select" on public."social_post_targets" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_post_targets_update" on public."social_post_targets" as permissive for update to "authenticated"
  using ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)))
  with check ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
alter table public."social_post_variants" enable row level security;
create policy "social_post_variants_delete" on public."social_post_variants" as permissive for delete to "authenticated"
  using ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_post_variants_insert" on public."social_post_variants" as permissive for insert to "authenticated"
  with check ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_post_variants_select" on public."social_post_variants" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_post_variants_update" on public."social_post_variants" as permissive for update to "authenticated"
  using ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)))
  with check ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
alter table public."social_posts" enable row level security;
create policy "social_posts_delete" on public."social_posts" as permissive for delete to "authenticated"
  using ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_posts_insert" on public."social_posts" as permissive for insert to "authenticated"
  with check ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_posts_select" on public."social_posts" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_posts_update" on public."social_posts" as permissive for update to "authenticated"
  using ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)))
  with check ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
alter table public."social_provider_errors" enable row level security;
create policy "social_provider_errors_select" on public."social_provider_errors" as permissive for select to public
  using (is_family_member(family_id));
alter table public."social_publish_jobs" enable row level security;
create policy "social_publish_jobs_delete" on public."social_publish_jobs" as permissive for delete to "authenticated"
  using ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_publish_jobs_insert" on public."social_publish_jobs" as permissive for insert to "authenticated"
  with check ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_publish_jobs_select" on public."social_publish_jobs" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_publish_jobs_update" on public."social_publish_jobs" as permissive for update to "authenticated"
  using ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)))
  with check ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
alter table public."social_publish_results" enable row level security;
create policy "social_publish_results_delete" on public."social_publish_results" as permissive for delete to "authenticated"
  using ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_publish_results_insert" on public."social_publish_results" as permissive for insert to "authenticated"
  with check ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_publish_results_select" on public."social_publish_results" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_publish_results_update" on public."social_publish_results" as permissive for update to "authenticated"
  using ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)))
  with check ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
alter table public."social_schedules" enable row level security;
create policy "social_schedules_delete" on public."social_schedules" as permissive for delete to "authenticated"
  using ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_schedules_insert" on public."social_schedules" as permissive for insert to "authenticated"
  with check ((social_has_permission(family_id, 'create_drafts'::text) OR social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
create policy "social_schedules_select" on public."social_schedules" as permissive for select to public
  using (is_family_member(family_id));
create policy "social_schedules_update" on public."social_schedules" as permissive for update to "authenticated"
  using ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)))
  with check ((social_has_permission(family_id, 'publish_posts'::text) OR social_has_permission(family_id, 'schedule_posts'::text)));
do $c$ declare n int; begin select count(*) into n from pg_policies where schemaname='public' and tablename = any(array['money_timeline_insights','network_consent','network_contributions','notifications','nutrition_logs','onboarding_imports','pay_handles','reasoning_snapshots','reward_redemptions','safety_check_ins','savings_goals','screen_time_entries','screen_time_limits','sleep_checkins','sleep_logs','social_access_permissions','social_account_tokens','social_accounts','social_ai_generations','social_analytics_snapshots','social_audit_logs','social_calendar_items','social_campaigns','social_comments','social_content_templates','social_feed_items','social_media_library','social_messages','social_post_assets','social_post_targets','social_post_variants','social_posts','social_provider_errors','social_publish_jobs','social_publish_results','social_schedules']::text[]); if n <> 139 then raise exception 'part 4: expected 139 policies, found %', n; end if; end $c$;
commit;
