-- Policy parity, part 2 of 5: 33 tables.
begin;
set local lock_timeout = '5s';
do $d$ declare r record; begin if (select count(*) from bubaly_restore_20261218.policy_parity_policies) = 0 then raise exception 'no restore point'; end if; for r in select tablename, policyname from pg_policies where schemaname='public' and tablename = any(array['family_automation_rules','family_credentials','family_currencies','family_dashboard_settings','family_dates','family_emergency_contacts','family_emergency_plans','family_food_scores','family_insurance_policies','family_model_dirty','family_operating_index','family_places','family_poll_options','family_poll_votes','family_stress_predictions','financial_accounts','front_desk_settings','gift_links','gift_payments','goals','grades','guardian_audit_log','guardian_communications','guardian_contacts','guardian_escalations','guardian_member_profiles','guardian_routing_rules','guardian_screening_sessions','guardian_suggestions','health_goals','health_metrics','health_visits','home_briefs']::text[]) loop execute format('drop policy %I on public.%I', r.policyname, r.tablename); end loop; end $d$;
alter table public."family_automation_rules" enable row level security;
create policy "family_automation_rules_delete" on public."family_automation_rules" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_automation_rules_insert" on public."family_automation_rules" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_automation_rules_select" on public."family_automation_rules" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "family_automation_rules_update" on public."family_automation_rules" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."family_credentials" enable row level security;
create policy "family_credentials_delete" on public."family_credentials" as permissive for delete to public
  using (can_manage_family(family_id));
create policy "family_credentials_insert" on public."family_credentials" as permissive for insert to public
  with check (can_manage_family(family_id));
create policy "family_credentials_select" on public."family_credentials" as permissive for select to public
  using (can_manage_family(family_id));
create policy "family_credentials_step_up_delete_guard" on public."family_credentials" as restrictive for delete to "authenticated"
  using ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "family_credentials_step_up_insert_guard" on public."family_credentials" as restrictive for insert to "authenticated"
  with check ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "family_credentials_step_up_select_guard" on public."family_credentials" as restrictive for select to "authenticated"
  using ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "family_credentials_step_up_update_guard" on public."family_credentials" as restrictive for update to "authenticated"
  using ((session_cleared_step_up() OR (NOT can_manage_family(family_id))))
  with check ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "family_credentials_update" on public."family_credentials" as permissive for update to public
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."family_currencies" enable row level security;
create policy "family_currencies_mng_delete" on public."family_currencies" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_currencies_mng_insert" on public."family_currencies" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_currencies_mng_update" on public."family_currencies" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "family_currencies_select" on public."family_currencies" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."family_dashboard_settings" enable row level security;
create policy "family_dashboard_settings_delete" on public."family_dashboard_settings" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_dashboard_settings_insert" on public."family_dashboard_settings" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_dashboard_settings_manager_delete_guard" on public."family_dashboard_settings" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_dashboard_settings_manager_insert_guard" on public."family_dashboard_settings" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_dashboard_settings_manager_update_guard" on public."family_dashboard_settings" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "family_dashboard_settings_select" on public."family_dashboard_settings" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "family_dashboard_settings_update" on public."family_dashboard_settings" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."family_dates" enable row level security;
create policy "family_dates_delete" on public."family_dates" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_dates_insert" on public."family_dates" as permissive for insert to "authenticated"
  with check ((can_manage_family(family_id) AND ((created_by IS NULL) OR (created_by = auth.uid()))));
create policy "family_dates_select" on public."family_dates" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "family_dates_update" on public."family_dates" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."family_emergency_contacts" enable row level security;
create policy "family_emergency_contacts_delete" on public."family_emergency_contacts" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_emergency_contacts_insert" on public."family_emergency_contacts" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_emergency_contacts_manager_delete_guard" on public."family_emergency_contacts" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_emergency_contacts_manager_insert_guard" on public."family_emergency_contacts" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_emergency_contacts_manager_update_guard" on public."family_emergency_contacts" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "family_emergency_contacts_select" on public."family_emergency_contacts" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "family_emergency_contacts_update" on public."family_emergency_contacts" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."family_emergency_plans" enable row level security;
create policy "family_emergency_plans_delete" on public."family_emergency_plans" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_emergency_plans_insert" on public."family_emergency_plans" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_emergency_plans_manager_delete_guard" on public."family_emergency_plans" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_emergency_plans_manager_insert_guard" on public."family_emergency_plans" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_emergency_plans_manager_update_guard" on public."family_emergency_plans" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "family_emergency_plans_select" on public."family_emergency_plans" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "family_emergency_plans_update" on public."family_emergency_plans" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."family_food_scores" enable row level security;
create policy "family_food_scores_delete" on public."family_food_scores" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_food_scores_insert" on public."family_food_scores" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND ((created_by IS NULL) OR (created_by = auth.uid())) AND ((updated_by IS NULL) OR (updated_by = auth.uid()))));
create policy "family_food_scores_select" on public."family_food_scores" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "family_food_scores_update" on public."family_food_scores" as permissive for update to "authenticated"
  using (is_family_member(family_id))
  with check ((is_family_member(family_id) AND ((updated_by IS NULL) OR (updated_by = auth.uid()))));
alter table public."family_insurance_policies" enable row level security;
create policy "family_insurance_policies_delete" on public."family_insurance_policies" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_insurance_policies_insert" on public."family_insurance_policies" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_insurance_policies_select" on public."family_insurance_policies" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "family_insurance_policies_update" on public."family_insurance_policies" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."family_model_dirty" enable row level security;
create policy "family_model_dirty_select" on public."family_model_dirty" as permissive for select to public
  using (is_family_member(family_id));
alter table public."family_operating_index" enable row level security;
create policy "family_operating_index_insert" on public."family_operating_index" as permissive for insert to public
  with check (is_family_member(family_id));
create policy "family_operating_index_select" on public."family_operating_index" as permissive for select to public
  using (is_family_member(family_id));
create policy "family_operating_index_update" on public."family_operating_index" as permissive for update to public
  using (is_family_member(family_id))
  with check (is_family_member(family_id));
alter table public."family_places" enable row level security;
create policy "family_places_delete" on public."family_places" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_places_insert" on public."family_places" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_places_select" on public."family_places" as permissive for select to "authenticated"
  using ((is_family_member(family_id) AND (family_role(family_id) IS DISTINCT FROM 'guest'::member_role)));
create policy "family_places_update" on public."family_places" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."family_poll_options" enable row level security;
create policy "family_poll_options_delete" on public."family_poll_options" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (EXISTS ( SELECT 1
   FROM family_polls p
  WHERE ((p.id = family_poll_options.poll_id) AND (p.family_id = family_poll_options.family_id) AND ((p.created_by = auth.uid()) OR can_manage_family(p.family_id)))))));
create policy "family_poll_options_insert" on public."family_poll_options" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (EXISTS ( SELECT 1
   FROM family_polls p
  WHERE ((p.id = family_poll_options.poll_id) AND (p.family_id = family_poll_options.family_id) AND ((p.created_by = auth.uid()) OR can_manage_family(p.family_id)))))));
create policy "family_poll_options_select" on public."family_poll_options" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "family_poll_options_update" on public."family_poll_options" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (EXISTS ( SELECT 1
   FROM family_polls p
  WHERE ((p.id = family_poll_options.poll_id) AND (p.family_id = family_poll_options.family_id) AND ((p.created_by = auth.uid()) OR can_manage_family(p.family_id)))))))
  with check ((is_family_member(family_id) AND (EXISTS ( SELECT 1
   FROM family_polls p
  WHERE ((p.id = family_poll_options.poll_id) AND (p.family_id = family_poll_options.family_id) AND ((p.created_by = auth.uid()) OR can_manage_family(p.family_id)))))));
alter table public."family_poll_votes" enable row level security;
create policy "family_poll_votes_delete" on public."family_poll_votes" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "family_poll_votes_insert" on public."family_poll_votes" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND is_self_member(member_id)));
create policy "family_poll_votes_select" on public."family_poll_votes" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "family_poll_votes_update" on public."family_poll_votes" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND is_self_member(member_id)))
  with check ((is_family_member(family_id) AND is_self_member(member_id)));
alter table public."family_stress_predictions" enable row level security;
create policy "family_stress_predictions_manager_delete_guard" on public."family_stress_predictions" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_stress_predictions_manager_insert_guard" on public."family_stress_predictions" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_stress_predictions_manager_update_guard" on public."family_stress_predictions" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "family_stress_predictions_mng_delete" on public."family_stress_predictions" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "family_stress_predictions_mng_insert" on public."family_stress_predictions" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "family_stress_predictions_mng_update" on public."family_stress_predictions" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "family_stress_predictions_select" on public."family_stress_predictions" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."financial_accounts" enable row level security;
create policy "financial_accounts_delete" on public."financial_accounts" as permissive for delete to public
  using (can_manage_family(family_id));
create policy "financial_accounts_insert" on public."financial_accounts" as permissive for insert to public
  with check (can_manage_family(family_id));
create policy "financial_accounts_manager_delete_guard" on public."financial_accounts" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "financial_accounts_manager_insert_guard" on public."financial_accounts" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "financial_accounts_manager_update_guard" on public."financial_accounts" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "financial_accounts_select" on public."financial_accounts" as permissive for select to public
  using (is_family_member(family_id));
create policy "financial_accounts_update" on public."financial_accounts" as permissive for update to public
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."front_desk_settings" enable row level security;
create policy "front_desk_insert" on public."front_desk_settings" as permissive for insert to public
  with check (can_manage_family(family_id));
create policy "front_desk_select" on public."front_desk_settings" as permissive for select to public
  using ((EXISTS ( SELECT 1
   FROM family_members
  WHERE ((family_members.family_id = front_desk_settings.family_id) AND (family_members.user_id = auth.uid()) AND family_members.is_active))));
create policy "front_desk_update" on public."front_desk_settings" as permissive for update to public
  using (can_manage_family(family_id));
alter table public."gift_links" enable row level security;
create policy "gift_links_delete" on public."gift_links" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "gift_links_insert" on public."gift_links" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "gift_links_manager_delete_guard" on public."gift_links" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "gift_links_manager_insert_guard" on public."gift_links" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "gift_links_manager_update_guard" on public."gift_links" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "gift_links_select" on public."gift_links" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "gift_links_update" on public."gift_links" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."gift_payments" enable row level security;
create policy "gift_payments_delete" on public."gift_payments" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "gift_payments_insert" on public."gift_payments" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "gift_payments_manager_delete_guard" on public."gift_payments" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "gift_payments_manager_insert_guard" on public."gift_payments" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "gift_payments_manager_update_guard" on public."gift_payments" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "gift_payments_select" on public."gift_payments" as permissive for select to "authenticated"
  using ((can_manage_family(family_id) OR ((status = 'completed'::wallet_txn_status) AND is_own_child_wallet(child_wallet_id))));
create policy "gift_payments_update" on public."gift_payments" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."goals" enable row level security;
create policy "goals_delete" on public."goals" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "goals_insert" on public."goals" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (COALESCE((family_role(family_id))::text, 'guest'::text) <> ALL (ARRAY['guest'::text, 'caregiver'::text]))));
create policy "goals_select" on public."goals" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "goals_update" on public."goals" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (COALESCE((family_role(family_id))::text, 'guest'::text) <> ALL (ARRAY['guest'::text, 'caregiver'::text]))))
  with check ((is_family_member(family_id) AND (COALESCE((family_role(family_id))::text, 'guest'::text) <> ALL (ARRAY['guest'::text, 'caregiver'::text]))));
alter table public."grades" enable row level security;
create policy "grades_author_delete_guard" on public."grades" as restrictive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid())));
create policy "grades_author_or_manager_delete" on public."grades" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid())));
create policy "grades_author_or_manager_update" on public."grades" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid())))
  with check ((can_manage_family(family_id) OR (created_by = auth.uid())));
create policy "grades_author_update_guard" on public."grades" as restrictive for update to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid())))
  with check ((can_manage_family(family_id) OR (created_by = auth.uid())));
create policy "grades_insert" on public."grades" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "grades_select" on public."grades" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."guardian_audit_log" enable row level security;
create policy "Family member can view guardian_audit_log" on public."guardian_audit_log" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."guardian_communications" enable row level security;
create policy "Family member can view guardian_communications" on public."guardian_communications" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "Service can insert guardian_communications" on public."guardian_communications" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "guardian_communications_manager_delete_guard" on public."guardian_communications" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "guardian_communications_manager_insert_guard" on public."guardian_communications" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "guardian_communications_manager_update_guard" on public."guardian_communications" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."guardian_contacts" enable row level security;
create policy "Family member can view guardian_contacts" on public."guardian_contacts" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "guardian_contacts_delete" on public."guardian_contacts" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "guardian_contacts_insert" on public."guardian_contacts" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "guardian_contacts_update" on public."guardian_contacts" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."guardian_escalations" enable row level security;
create policy "Family member can view guardian_escalations" on public."guardian_escalations" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."guardian_member_profiles" enable row level security;
create policy "Family member can view guardian_member_profiles" on public."guardian_member_profiles" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "guardian_member_profiles_delete" on public."guardian_member_profiles" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "guardian_member_profiles_insert" on public."guardian_member_profiles" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "guardian_member_profiles_update" on public."guardian_member_profiles" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."guardian_routing_rules" enable row level security;
create policy "Family member can view guardian_routing_rules" on public."guardian_routing_rules" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "guardian_routing_rules_delete" on public."guardian_routing_rules" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "guardian_routing_rules_insert" on public."guardian_routing_rules" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "guardian_routing_rules_update" on public."guardian_routing_rules" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."guardian_screening_sessions" enable row level security;
create policy "Family member can view guardian_screening_sessions" on public."guardian_screening_sessions" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."guardian_suggestions" enable row level security;
create policy "Family member can view guardian_suggestions" on public."guardian_suggestions" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "guardian_suggestions_delete" on public."guardian_suggestions" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "guardian_suggestions_insert" on public."guardian_suggestions" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "guardian_suggestions_manager_delete_guard" on public."guardian_suggestions" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "guardian_suggestions_manager_insert_guard" on public."guardian_suggestions" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "guardian_suggestions_manager_update_guard" on public."guardian_suggestions" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "guardian_suggestions_update" on public."guardian_suggestions" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."health_goals" enable row level security;
create policy "health_goals_member_insert" on public."health_goals" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "health_goals_owner_delete" on public."health_goals" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)));
create policy "health_goals_owner_update" on public."health_goals" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)))
  with check ((can_manage_family(family_id) OR (created_by = auth.uid()) OR is_self_member(member_id)));
create policy "health_goals_read" on public."health_goals" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."health_metrics" enable row level security;
create policy "health_metrics_member_insert" on public."health_metrics" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "health_metrics_owner_delete" on public."health_metrics" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR is_self_member(member_id)));
create policy "health_metrics_owner_update" on public."health_metrics" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR is_self_member(member_id)))
  with check ((can_manage_family(family_id) OR is_self_member(member_id)));
create policy "health_metrics_read" on public."health_metrics" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."health_visits" enable row level security;
create policy "health_visits_manager_delete_guard" on public."health_visits" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "health_visits_manager_insert_guard" on public."health_visits" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "health_visits_manager_update_guard" on public."health_visits" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "health_visits_member_insert" on public."health_visits" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "health_visits_owner_delete" on public."health_visits" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid())));
create policy "health_visits_owner_update" on public."health_visits" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid())))
  with check ((can_manage_family(family_id) OR (created_by = auth.uid())));
create policy "health_visits_read" on public."health_visits" as permissive for select to "authenticated"
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id) OR (created_by = auth.uid()) OR (family_role(family_id) <> ALL (ARRAY['guest'::member_role, 'caregiver'::member_role])))));
alter table public."home_briefs" enable row level security;
create policy "home_briefs_insert" on public."home_briefs" as permissive for insert to public
  with check (is_family_member(family_id));
create policy "home_briefs_select" on public."home_briefs" as permissive for select to public
  using (is_family_member(family_id));
create policy "home_briefs_snapshot_quarantine" on public."home_briefs" as restrictive for all to public
  using (false)
  with check (false);
create policy "home_briefs_update" on public."home_briefs" as permissive for update to public
  using (is_family_member(family_id));
do $c$ declare n int; begin select count(*) into n from pg_policies where schemaname='public' and tablename = any(array['family_automation_rules','family_credentials','family_currencies','family_dashboard_settings','family_dates','family_emergency_contacts','family_emergency_plans','family_food_scores','family_insurance_policies','family_model_dirty','family_operating_index','family_places','family_poll_options','family_poll_votes','family_stress_predictions','financial_accounts','front_desk_settings','gift_links','gift_payments','goals','grades','guardian_audit_log','guardian_communications','guardian_contacts','guardian_escalations','guardian_member_profiles','guardian_routing_rules','guardian_screening_sessions','guardian_suggestions','health_goals','health_metrics','health_visits','home_briefs']::text[]); if n <> 152 then raise exception 'part 2: expected 152 policies, found %', n; end if; end $c$;
commit;
