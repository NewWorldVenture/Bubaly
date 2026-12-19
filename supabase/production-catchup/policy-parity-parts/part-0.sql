-- Policy parity, part 0: restore point and helper functions.
begin;
create schema if not exists bubaly_restore_20261218;
create table if not exists bubaly_restore_20261218.policy_parity_policies as select tablename::text, policyname::text, permissive::text, roles::text[] as roles, cmd::text, qual, with_check from pg_policies where false;
insert into bubaly_restore_20261218.policy_parity_policies select tablename, policyname, permissive, roles::text[], cmd, qual, with_check from pg_policies where schemaname='public' and tablename = any(array['affiliate_referrals','ai_plan_steps','ai_plans','ai_run_events','announcement_reads','babysitter_payments','babysitter_profiles','behavior_logs','billing_customers','bills','budgets','care_log','checkout_sessions','child_logins','chore_assignments','chore_submissions','compliance_disclosures','concierge_calls','concierge_plan_actions','currency_transactions','daily_insights','dashboard_layout_events','dashboard_layouts','dining_out','documents','driver_licenses','driving_trips','economy_redemptions','economy_rewards','event_rsvps','expense_split_shares','expense_splits','family_announcements','family_automation_rules','family_credentials','family_currencies','family_dashboard_settings','family_dates','family_emergency_contacts','family_emergency_plans','family_food_scores','family_insurance_policies','family_model_dirty','family_operating_index','family_places','family_poll_options','family_poll_votes','family_stress_predictions','financial_accounts','front_desk_settings','gift_links','gift_payments','goals','grades','guardian_audit_log','guardian_communications','guardian_contacts','guardian_escalations','guardian_member_profiles','guardian_routing_rules','guardian_screening_sessions','guardian_suggestions','health_goals','health_metrics','health_visits','home_briefs','household_info','immunizations','independence_milestones','invest_holdings','invest_orders','journey_events','kid_progress','location_events','marketplace_follows','marketplace_handoffs','marketplace_listing_shares','marketplace_offers','marketplace_orders','marketplace_questions','marketplace_reports','marketplace_reviews','marketplace_saves','meal_nutrition','meal_vote_ballots','meal_vote_options','meal_votes','medical_profiles','medication_doses','medication_schedules','medications','member_badges','member_locations','moment_activations','money_timeline_insights','network_consent','network_contributions','notifications','nutrition_logs','onboarding_imports','pay_handles','reasoning_snapshots','reward_redemptions','safety_check_ins','savings_goals','screen_time_entries','screen_time_limits','sleep_checkins','sleep_logs','social_access_permissions','social_account_tokens','social_accounts','social_ai_generations','social_analytics_snapshots','social_audit_logs','social_calendar_items','social_campaigns','social_comments','social_content_templates','social_feed_items','social_media_library','social_messages','social_post_assets','social_post_targets','social_post_variants','social_posts','social_provider_errors','social_publish_jobs','social_publish_results','social_schedules','social_settings','social_usage_events','subscriptions','subscriptions_tracked','symptom_logs','sync_accounts','sync_audit_logs','sync_calendar_events','sync_calendar_shares','sync_calendars','sync_change_logs','sync_conflict_resolutions','sync_conflicts','sync_connections','sync_event_attendees','sync_external_mappings','sync_job_runs','sync_jobs','sync_note_folders','sync_notes','sync_provider_errors','sync_reminder_lists','sync_reminders','sync_settings','sync_webhook_events','tax_documents','todo_items','transactions','trip_memories','trust_audit_logs','twin_simulations','vacation_activity_logs','vacation_activity_tickets','vacation_audit_logs','vacation_checklists','vacation_destinations','vacation_notifications','wallet_audit_logs','wallet_goals','watchlist_votes','wishlist_items']::text[]) and not exists (select 1 from bubaly_restore_20261218.policy_parity_policies);
alter table bubaly_restore_20261218.policy_parity_policies enable row level security;
revoke all on bubaly_restore_20261218.policy_parity_policies from public, anon, authenticated;
CREATE OR REPLACE FUNCTION public.is_sensitive_document(p_is_secure boolean, p_category text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  with normalized as (
    select btrim(regexp_replace(lower(coalesce(p_category, '')), '[^a-z0-9]+', ' ', 'g')) as cat
  ),
  vocabulary as (
    select array[
      -- the original seventeen
      'legal', 'medical', 'health', 'financial', 'finance', 'tax', 'taxes', 'insurance',
      'passport', 'passports', 'id', 'identity', 'visa', 'bank', 'banking', 'will', 'estate',
      -- identity and status
      'ssn', 'birth', 'marriage', 'divorce', 'citizenship', 'naturalization', 'immigration',
      'custody', 'guardianship', 'attorney',
      -- money
      'mortgage', 'deed', 'loan', 'payroll', 'salary', 'pension', 'retirement',
      'investment', 'brokerage',
      -- health
      'prescription', 'diagnosis', 'therapy', 'psychiatric', 'medicare', 'medicaid',
      'license', 'licence'
    ]::text[] as words,
    array['social security', 'green card', 'credit card']::text[] as phrases
  )
  select coalesce(p_is_secure, false)
     or exists (
          select 1 from normalized n, vocabulary v
          where n.cat <> ''
            and exists (select 1 from unnest(v.phrases) as phrase where position(phrase in n.cat) > 0)
        )
     or exists (
          select 1
          from normalized n, vocabulary v,
               unnest(string_to_array(n.cat, ' ')) as token
          where token <> ''
            and (
              token = any(v.words)
              -- One trailing "s", so "Wills" reaches "will" — but "Kids" only
              -- ever reaches "kid", never the bare "id".
              or (length(token) > 1 and right(token, 1) = 's'
                  and left(token, length(token) - 1) = any(v.words))
            )
        );
$function$;
revoke all on function public.is_sensitive_document(boolean, text) from public, anon;
grant execute on function public.is_sensitive_document(boolean, text) to authenticated, service_role;
CREATE OR REPLACE FUNCTION public.is_marketplace_order_party(p_order_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.marketplace_orders o
     where o.id = p_order_id
       and (public.marketplace_member_id(o.family_id) in (o.buyer_member, o.seller_member))
  );
$function$;
revoke all on function public.is_marketplace_order_party(uuid) from public, anon;
grant execute on function public.is_marketplace_order_party(uuid) to authenticated, service_role;
CREATE OR REPLACE FUNCTION public.is_own_child_wallet(p_child_wallet_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (
    select 1 from public.child_wallets w
     where w.id = p_child_wallet_id
       and public.is_self_member(w.member_id)
  );
$function$;
revoke all on function public.is_own_child_wallet(uuid) from public, anon;
grant execute on function public.is_own_child_wallet(uuid) to authenticated, service_role;
CREATE OR REPLACE FUNCTION public.marketplace_listing_visible_to(p_listing_id uuid, p_family_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select public.is_family_member(p_family_id)
     and exists (
       select 1
         from public.marketplace_listings l
        where l.id = p_listing_id
          and (l.family_id = p_family_id
               or exists (select 1
                            from public.marketplace_listing_shares s
                            join public.marketplace_circle_members m on m.circle_id = s.circle_id
                           where s.listing_id = l.id
                             and m.family_id = p_family_id)));
$function$;
revoke all on function public.marketplace_listing_visible_to(uuid, uuid) from public, anon;
grant execute on function public.marketplace_listing_visible_to(uuid, uuid) to authenticated, service_role;
CREATE OR REPLACE FUNCTION public.session_cleared_step_up()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    (not exists (
      select 1 from auth.mfa_factors f
      where f.user_id = auth.uid() and f.status = 'verified'
    ))
    or coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$function$;
revoke all on function public.session_cleared_step_up() from public, anon;
grant execute on function public.session_cleared_step_up() to authenticated, service_role;
commit;
