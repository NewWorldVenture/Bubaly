-- Policy parity, part 1 of 5: 33 tables.
begin;
set local lock_timeout = '5s';
do $d$ declare r record; begin if (select count(*) from bubaly_restore_20261218.policy_parity_policies) = 0 then raise exception 'no restore point'; end if; for r in select tablename, policyname from pg_policies where schemaname='public' and tablename = any(array['affiliate_referrals','ai_plan_steps','ai_plans','ai_run_events','announcement_reads','babysitter_payments','babysitter_profiles','behavior_logs','billing_customers','bills','budgets','care_log','checkout_sessions','child_logins','chore_assignments','chore_submissions','compliance_disclosures','concierge_calls','concierge_plan_actions','currency_transactions','daily_insights','dashboard_layout_events','dashboard_layouts','dining_out','documents','driver_licenses','driving_trips','economy_redemptions','economy_rewards','event_rsvps','expense_split_shares','expense_splits','family_announcements']::text[]) loop execute format('drop policy %I on public.%I', r.policyname, r.tablename); end loop; end $d$;
alter table public."affiliate_referrals" enable row level security;
create policy "affiliate_referrals_select" on public."affiliate_referrals" as permissive for select to public
  using (is_family_member(family_id));
alter table public."ai_plan_steps" enable row level security;
create policy "ai_plan_steps_select" on public."ai_plan_steps" as permissive for select to "authenticated"
  using ((can_manage_family(family_id) OR (EXISTS ( SELECT 1
   FROM (ai_plans p
     JOIN ai_requests r ON ((r.id = p.request_id)))
  WHERE ((p.id = ai_plan_steps.plan_id) AND (r.requested_by = auth.uid()))))));
alter table public."ai_plans" enable row level security;
create policy "ai_plans_select" on public."ai_plans" as permissive for select to "authenticated"
  using ((can_manage_family(family_id) OR (EXISTS ( SELECT 1
   FROM ai_requests r
  WHERE ((r.id = ai_plans.request_id) AND (r.requested_by = auth.uid()))))));
alter table public."ai_run_events" enable row level security;
create policy "ai_run_events_select" on public."ai_run_events" as permissive for select to "authenticated"
  using ((can_manage_family(family_id) OR (EXISTS ( SELECT 1
   FROM ai_requests r
  WHERE ((r.id = ai_run_events.request_id) AND (r.requested_by = auth.uid()))))));
alter table public."announcement_reads" enable row level security;
create policy "announcement_reads_delete" on public."announcement_reads" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND is_self_member(member_id)));
create policy "announcement_reads_insert" on public."announcement_reads" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND is_self_member(member_id)));
create policy "announcement_reads_select" on public."announcement_reads" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "announcement_reads_update" on public."announcement_reads" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND is_self_member(member_id)))
  with check ((is_family_member(family_id) AND is_self_member(member_id)));
alter table public."babysitter_payments" enable row level security;
create policy "babysitter_payments_delete" on public."babysitter_payments" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "babysitter_payments_insert" on public."babysitter_payments" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "babysitter_payments_manager_delete_guard" on public."babysitter_payments" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "babysitter_payments_manager_insert_guard" on public."babysitter_payments" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "babysitter_payments_manager_update_guard" on public."babysitter_payments" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "babysitter_payments_select" on public."babysitter_payments" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "babysitter_payments_update" on public."babysitter_payments" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."babysitter_profiles" enable row level security;
create policy "babysitter_profiles_delete" on public."babysitter_profiles" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "babysitter_profiles_insert" on public."babysitter_profiles" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "babysitter_profiles_manager_delete_guard" on public."babysitter_profiles" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "babysitter_profiles_manager_insert_guard" on public."babysitter_profiles" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "babysitter_profiles_manager_update_guard" on public."babysitter_profiles" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "babysitter_profiles_select" on public."babysitter_profiles" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "babysitter_profiles_update" on public."babysitter_profiles" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."behavior_logs" enable row level security;
create policy "behavior_logs_attribution_guard" on public."behavior_logs" as restrictive for insert to "authenticated"
  with check ((logged_by = auth.uid()));
create policy "behavior_logs_delete" on public."behavior_logs" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "behavior_logs_insert" on public."behavior_logs" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "behavior_logs_manager_insert_guard" on public."behavior_logs" as restrictive for insert to "authenticated"
  with check ((can_manage_family(family_id) OR (is_self_member(member_id) AND (family_role(family_id) IS DISTINCT FROM 'guest'::member_role))));
create policy "behavior_logs_select" on public."behavior_logs" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "behavior_logs_update" on public."behavior_logs" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."billing_customers" enable row level security;
create policy "billing_customers_no_client_delete" on public."billing_customers" as restrictive for delete to "authenticated"
  using (false);
create policy "billing_customers_no_client_insert" on public."billing_customers" as restrictive for insert to "authenticated"
  with check (false);
create policy "billing_customers_no_client_update" on public."billing_customers" as restrictive for update to "authenticated"
  using (false)
  with check (false);
create policy "billing_customers_read" on public."billing_customers" as permissive for select to "authenticated"
  using (can_manage_family(family_id));
create policy "billing_select" on public."billing_customers" as permissive for select to public
  using (is_family_member(family_id));
alter table public."bills" enable row level security;
create policy "bills_delete" on public."bills" as permissive for delete to public
  using (can_manage_family(family_id));
create policy "bills_insert" on public."bills" as permissive for insert to public
  with check (can_manage_family(family_id));
create policy "bills_manager_delete_guard" on public."bills" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "bills_manager_insert_guard" on public."bills" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "bills_manager_update_guard" on public."bills" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "bills_select" on public."bills" as permissive for select to public
  using (is_family_member(family_id));
create policy "bills_step_up_delete_guard" on public."bills" as restrictive for delete to "authenticated"
  using (session_cleared_step_up());
create policy "bills_step_up_insert_guard" on public."bills" as restrictive for insert to "authenticated"
  with check (session_cleared_step_up());
create policy "bills_step_up_update_guard" on public."bills" as restrictive for update to "authenticated"
  using (session_cleared_step_up())
  with check (session_cleared_step_up());
create policy "bills_update" on public."bills" as permissive for update to public
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."budgets" enable row level security;
create policy "budgets_delete" on public."budgets" as permissive for delete to public
  using (can_manage_family(family_id));
create policy "budgets_insert" on public."budgets" as permissive for insert to public
  with check (can_manage_family(family_id));
create policy "budgets_manager_delete_guard" on public."budgets" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "budgets_manager_insert_guard" on public."budgets" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "budgets_manager_update_guard" on public."budgets" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "budgets_select" on public."budgets" as permissive for select to public
  using (is_family_member(family_id));
create policy "budgets_step_up_delete_guard" on public."budgets" as restrictive for delete to "authenticated"
  using (session_cleared_step_up());
create policy "budgets_step_up_insert_guard" on public."budgets" as restrictive for insert to "authenticated"
  with check (session_cleared_step_up());
create policy "budgets_step_up_update_guard" on public."budgets" as restrictive for update to "authenticated"
  using (session_cleared_step_up())
  with check (session_cleared_step_up());
create policy "budgets_update" on public."budgets" as permissive for update to public
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."care_log" enable row level security;
create policy "care_log_attribution_guard" on public."care_log" as restrictive for insert to "authenticated"
  with check ((((logged_by IS NULL) OR (EXISTS ( SELECT 1
   FROM family_members fm
  WHERE ((fm.id = care_log.logged_by) AND (fm.user_id = auth.uid()) AND (fm.family_id = care_log.family_id))))) AND (created_by = auth.uid())));
create policy "care_log_member_insert" on public."care_log" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "care_log_not_a_guests_read" on public."care_log" as restrictive for select to "authenticated"
  using ((family_role(family_id) IS DISTINCT FROM 'guest'::member_role));
create policy "care_log_owner_delete" on public."care_log" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid())));
create policy "care_log_owner_update" on public."care_log" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid())))
  with check ((can_manage_family(family_id) OR (created_by = auth.uid())));
create policy "care_log_read" on public."care_log" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."checkout_sessions" enable row level security;
create policy "checkout_sessions_select" on public."checkout_sessions" as permissive for select to public
  using (is_family_member(family_id));
alter table public."child_logins" enable row level security;
create policy "Managers manage child_logins" on public."child_logins" as permissive for all to public
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "Members can view child_logins" on public."child_logins" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."chore_assignments" enable row level security;
create policy "chore_assignments_delete" on public."chore_assignments" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "chore_assignments_insert" on public."chore_assignments" as permissive for insert to public
  with check (is_family_member(family_id));
create policy "chore_assignments_select" on public."chore_assignments" as permissive for select to public
  using (is_family_member(family_id));
create policy "chore_assignments_update" on public."chore_assignments" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))))
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
alter table public."chore_submissions" enable row level security;
create policy "chore_submissions_assignment_guard_insert" on public."chore_submissions" as restrictive for insert to "authenticated"
  with check ((can_manage_family(family_id) OR (EXISTS ( SELECT 1
   FROM chore_assignments a
  WHERE ((a.id = chore_submissions.assignment_id) AND (a.family_id = chore_submissions.family_id) AND (a.member_id = chore_submissions.member_id))))));
create policy "chore_submissions_assignment_guard_update" on public."chore_submissions" as restrictive for update to "authenticated"
  using ((can_manage_family(family_id) OR (EXISTS ( SELECT 1
   FROM chore_assignments a
  WHERE ((a.id = chore_submissions.assignment_id) AND (a.family_id = chore_submissions.family_id) AND (a.member_id = chore_submissions.member_id))))))
  with check ((can_manage_family(family_id) OR (EXISTS ( SELECT 1
   FROM chore_assignments a
  WHERE ((a.id = chore_submissions.assignment_id) AND (a.family_id = chore_submissions.family_id) AND (a.member_id = chore_submissions.member_id))))));
create policy "chore_submissions_delete" on public."chore_submissions" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "chore_submissions_insert" on public."chore_submissions" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "chore_submissions_pending_delete_guard" on public."chore_submissions" as restrictive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (status = 'pending'::text)));
create policy "chore_submissions_select" on public."chore_submissions" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "chore_submissions_update" on public."chore_submissions" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))))
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
alter table public."compliance_disclosures" enable row level security;
create policy "compliance_disclosures_insert" on public."compliance_disclosures" as permissive for insert to "authenticated"
  with check ((can_manage_family(family_id) AND (accepted_by = auth.uid())));
create policy "compliance_disclosures_manager_delete_guard" on public."compliance_disclosures" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "compliance_disclosures_manager_insert_guard" on public."compliance_disclosures" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "compliance_disclosures_manager_update_guard" on public."compliance_disclosures" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "compliance_disclosures_select" on public."compliance_disclosures" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."concierge_calls" enable row level security;
create policy "concierge_calls_delete" on public."concierge_calls" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "concierge_calls_insert" on public."concierge_calls" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "concierge_calls_manager_delete_guard" on public."concierge_calls" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "concierge_calls_manager_insert_guard" on public."concierge_calls" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "concierge_calls_manager_update_guard" on public."concierge_calls" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "concierge_calls_select" on public."concierge_calls" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "concierge_calls_update" on public."concierge_calls" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."concierge_plan_actions" enable row level security;
create policy "concierge_plan_actions_insert" on public."concierge_plan_actions" as permissive for insert to public
  with check (is_family_member(family_id));
create policy "concierge_plan_actions_select" on public."concierge_plan_actions" as permissive for select to public
  using (is_family_member(family_id));
create policy "concierge_plan_actions_update" on public."concierge_plan_actions" as permissive for update to public
  using (is_family_member(family_id))
  with check (is_family_member(family_id));
alter table public."currency_transactions" enable row level security;
create policy "currency_transactions_mng_delete" on public."currency_transactions" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "currency_transactions_mng_insert" on public."currency_transactions" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "currency_transactions_mng_update" on public."currency_transactions" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "currency_transactions_select" on public."currency_transactions" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."daily_insights" enable row level security;
create policy "daily_insights_insert" on public."daily_insights" as permissive for insert to public
  with check (is_family_member(family_id));
create policy "daily_insights_select" on public."daily_insights" as permissive for select to public
  using (is_family_member(family_id));
create policy "daily_insights_update" on public."daily_insights" as permissive for update to public
  using (is_family_member(family_id));
alter table public."dashboard_layout_events" enable row level security;
create policy "dashboard_layout_events_delete" on public."dashboard_layout_events" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "dashboard_layout_events_insert" on public."dashboard_layout_events" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (user_id = auth.uid())));
create policy "dashboard_layout_events_select" on public."dashboard_layout_events" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."dashboard_layouts" enable row level security;
create policy "dashboard_layouts_delete" on public."dashboard_layouts" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR ((scope = 'user'::text) AND (user_id = auth.uid())))));
create policy "dashboard_layouts_insert" on public."dashboard_layouts" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (can_manage_family(family_id) OR ((scope = 'user'::text) AND (user_id = auth.uid())))));
create policy "dashboard_layouts_scope_delete_guard" on public."dashboard_layouts" as restrictive for delete to "authenticated"
  using ((can_manage_family(family_id) OR ((scope = 'user'::text) AND (user_id = auth.uid()))));
create policy "dashboard_layouts_scope_insert_guard" on public."dashboard_layouts" as restrictive for insert to "authenticated"
  with check ((can_manage_family(family_id) OR ((scope = 'user'::text) AND (user_id = auth.uid()))));
create policy "dashboard_layouts_scope_update_guard" on public."dashboard_layouts" as restrictive for update to "authenticated"
  using ((can_manage_family(family_id) OR ((scope = 'user'::text) AND (user_id = auth.uid()))))
  with check ((can_manage_family(family_id) OR ((scope = 'user'::text) AND (user_id = auth.uid()))));
create policy "dashboard_layouts_select" on public."dashboard_layouts" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "dashboard_layouts_update" on public."dashboard_layouts" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR ((scope = 'user'::text) AND (user_id = auth.uid())))))
  with check ((is_family_member(family_id) AND (can_manage_family(family_id) OR ((scope = 'user'::text) AND (user_id = auth.uid())))));
alter table public."dining_out" enable row level security;
create policy "dining_out_delete" on public."dining_out" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (is_family_member(family_id) AND (created_by = auth.uid()) AND (family_role(family_id) IS DISTINCT FROM 'guest'::member_role))));
create policy "dining_out_insert" on public."dining_out" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (family_role(family_id) IS DISTINCT FROM 'guest'::member_role) AND ((created_by = auth.uid()) OR can_manage_family(family_id))));
create policy "dining_out_select" on public."dining_out" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "dining_out_update" on public."dining_out" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (family_role(family_id) IS DISTINCT FROM 'guest'::member_role)))
  with check ((is_family_member(family_id) AND (family_role(family_id) IS DISTINCT FROM 'guest'::member_role)));
alter table public."documents" enable row level security;
create policy "documents_delete" on public."documents" as permissive for delete to public
  using ((is_family_member(family_id) AND ((NOT is_sensitive_document(is_secure, category)) OR can_manage_family(family_id))));
create policy "documents_insert" on public."documents" as permissive for insert to public
  with check ((is_family_member(family_id) AND ((NOT is_sensitive_document(is_secure, category)) OR can_manage_family(family_id))));
create policy "documents_select" on public."documents" as permissive for select to public
  using ((is_family_member(family_id) AND ((NOT is_sensitive_document(is_secure, category)) OR can_manage_family(family_id))));
create policy "documents_update" on public."documents" as permissive for update to public
  using ((is_family_member(family_id) AND ((NOT is_sensitive_document(is_secure, category)) OR can_manage_family(family_id))))
  with check ((is_family_member(family_id) AND ((NOT is_sensitive_document(is_secure, category)) OR can_manage_family(family_id))));
alter table public."driver_licenses" enable row level security;
create policy "driver_licenses_delete" on public."driver_licenses" as permissive for delete to public
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id))));
create policy "driver_licenses_insert" on public."driver_licenses" as permissive for insert to public
  with check ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id))));
create policy "driver_licenses_select" on public."driver_licenses" as permissive for select to public
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id))));
create policy "driver_licenses_update" on public."driver_licenses" as permissive for update to public
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id))))
  with check ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id))));
alter table public."driving_trips" enable row level security;
create policy "driving_trips_delete" on public."driving_trips" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "driving_trips_insert" on public."driving_trips" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "driving_trips_select" on public."driving_trips" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "driving_trips_update" on public."driving_trips" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."economy_redemptions" enable row level security;
create policy "economy_redemptions_insert" on public."economy_redemptions" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "economy_redemptions_mng_delete" on public."economy_redemptions" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "economy_redemptions_mng_update" on public."economy_redemptions" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "economy_redemptions_select" on public."economy_redemptions" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."economy_rewards" enable row level security;
create policy "economy_rewards_mng_delete" on public."economy_rewards" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "economy_rewards_mng_insert" on public."economy_rewards" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "economy_rewards_mng_update" on public."economy_rewards" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "economy_rewards_select" on public."economy_rewards" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."event_rsvps" enable row level security;
create policy "event_rsvps_delete" on public."event_rsvps" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "event_rsvps_insert" on public."event_rsvps" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "event_rsvps_select" on public."event_rsvps" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "event_rsvps_update" on public."event_rsvps" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))))
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
alter table public."expense_split_shares" enable row level security;
create policy "expense_split_shares_delete" on public."expense_split_shares" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR ((family_role(family_id) <> ALL (ARRAY['guest'::member_role, 'caregiver'::member_role])) AND (EXISTS ( SELECT 1
   FROM expense_splits s
  WHERE ((s.id = expense_split_shares.split_id) AND (s.created_by = auth.uid()))))))));
create policy "expense_split_shares_insert" on public."expense_split_shares" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (family_role(family_id) <> ALL (ARRAY['guest'::member_role, 'caregiver'::member_role])) AND (EXISTS ( SELECT 1
   FROM expense_splits s
  WHERE ((s.id = expense_split_shares.split_id) AND (s.family_id = expense_split_shares.family_id) AND (can_manage_family(s.family_id) OR (s.created_by = auth.uid())))))));
create policy "expense_split_shares_select" on public."expense_split_shares" as permissive for select to "authenticated"
  using ((is_family_member(family_id) AND (family_role(family_id) IS DISTINCT FROM 'guest'::member_role)));
create policy "expense_split_shares_update" on public."expense_split_shares" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (family_role(family_id) <> ALL (ARRAY['guest'::member_role, 'caregiver'::member_role])) AND (can_manage_family(family_id) OR is_self_member(member_id) OR (EXISTS ( SELECT 1
   FROM expense_splits s
  WHERE ((s.id = expense_split_shares.split_id) AND ((s.created_by = auth.uid()) OR is_self_member(s.paid_by))))))))
  with check (((EXISTS ( SELECT 1
   FROM expense_splits s
  WHERE ((s.id = expense_split_shares.split_id) AND (s.family_id = expense_split_shares.family_id)))) AND (is_family_member(family_id) AND (family_role(family_id) <> ALL (ARRAY['guest'::member_role, 'caregiver'::member_role])) AND (can_manage_family(family_id) OR is_self_member(member_id) OR (EXISTS ( SELECT 1
   FROM expense_splits s
  WHERE ((s.id = expense_split_shares.split_id) AND ((s.created_by = auth.uid()) OR is_self_member(s.paid_by)))))))));
alter table public."expense_splits" enable row level security;
create policy "expense_splits_delete" on public."expense_splits" as permissive for delete to "authenticated"
  using (is_family_member(family_id));
create policy "expense_splits_insert" on public."expense_splits" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND ((created_by IS NULL) OR (created_by = auth.uid()))));
create policy "expense_splits_select" on public."expense_splits" as permissive for select to "authenticated"
  using ((is_family_member(family_id) AND (family_role(family_id) IS DISTINCT FROM 'guest'::member_role)));
create policy "expense_splits_update" on public."expense_splits" as permissive for update to "authenticated"
  using (is_family_member(family_id))
  with check (is_family_member(family_id));
alter table public."family_announcements" enable row level security;
create policy "family_announcements_delete" on public."family_announcements" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_announcements_insert" on public."family_announcements" as permissive for insert to "authenticated"
  with check ((can_manage_family(family_id) AND ((author_id IS NULL) OR (author_id = auth.uid())) AND ((author_member_id IS NULL) OR is_self_member(author_member_id))));
create policy "family_announcements_select" on public."family_announcements" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "family_announcements_update" on public."family_announcements" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
do $c$ declare n int; begin select count(*) into n from pg_policies where schemaname='public' and tablename = any(array['affiliate_referrals','ai_plan_steps','ai_plans','ai_run_events','announcement_reads','babysitter_payments','babysitter_profiles','behavior_logs','billing_customers','bills','budgets','care_log','checkout_sessions','child_logins','chore_assignments','chore_submissions','compliance_disclosures','concierge_calls','concierge_plan_actions','currency_transactions','daily_insights','dashboard_layout_events','dashboard_layouts','dining_out','documents','driver_licenses','driving_trips','economy_redemptions','economy_rewards','event_rsvps','expense_split_shares','expense_splits','family_announcements']::text[]); if n <> 145 then raise exception 'part 1: expected 145 policies, found %', n; end if; end $c$;
commit;
