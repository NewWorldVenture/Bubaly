-- Policy parity, part 3 of 5: 28 tables.
begin;
set local lock_timeout = '5s';
do $d$ declare r record; begin if (select count(*) from bubaly_restore_20261218.policy_parity_policies) = 0 then raise exception 'no restore point'; end if; for r in select tablename, policyname from pg_policies where schemaname='public' and tablename = any(array['household_info','immunizations','independence_milestones','invest_holdings','invest_orders','journey_events','kid_progress','location_events','marketplace_follows','marketplace_handoffs','marketplace_listing_shares','marketplace_offers','marketplace_orders','marketplace_questions','marketplace_reports','marketplace_reviews','marketplace_saves','meal_nutrition','meal_vote_ballots','meal_vote_options','meal_votes','medical_profiles','medication_doses','medication_schedules','medications','member_badges','member_locations','moment_activations']::text[]) loop execute format('drop policy %I on public.%I', r.policyname, r.tablename); end loop; end $d$;
alter table public."household_info" enable row level security;
create policy "household_info_delete" on public."household_info" as permissive for delete to public
  using ((is_family_member(family_id) AND ((NOT is_sensitive) OR can_manage_family(family_id))));
create policy "household_info_insert" on public."household_info" as permissive for insert to public
  with check ((is_family_member(family_id) AND ((NOT is_sensitive) OR can_manage_family(family_id))));
create policy "household_info_select" on public."household_info" as permissive for select to public
  using ((is_family_member(family_id) AND ((NOT is_sensitive) OR can_manage_family(family_id))));
create policy "household_info_step_up_delete_guard" on public."household_info" as restrictive for delete to "authenticated"
  using ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "household_info_step_up_insert_guard" on public."household_info" as restrictive for insert to "authenticated"
  with check ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "household_info_step_up_select_guard" on public."household_info" as restrictive for select to "authenticated"
  using ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "household_info_step_up_update_guard" on public."household_info" as restrictive for update to "authenticated"
  using ((session_cleared_step_up() OR (NOT can_manage_family(family_id))))
  with check ((session_cleared_step_up() OR (NOT can_manage_family(family_id))));
create policy "household_info_update" on public."household_info" as permissive for update to public
  using ((is_family_member(family_id) AND ((NOT is_sensitive) OR can_manage_family(family_id))))
  with check ((is_family_member(family_id) AND ((NOT is_sensitive) OR can_manage_family(family_id))));
alter table public."immunizations" enable row level security;
create policy "immunizations_manager_delete_guard" on public."immunizations" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "immunizations_manager_insert_guard" on public."immunizations" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "immunizations_manager_update_guard" on public."immunizations" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "immunizations_member_insert" on public."immunizations" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "immunizations_owner_delete" on public."immunizations" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid())));
create policy "immunizations_owner_update" on public."immunizations" as permissive for update to "authenticated"
  using ((can_manage_family(family_id) OR (created_by = auth.uid())))
  with check ((can_manage_family(family_id) OR (created_by = auth.uid())));
create policy "immunizations_read" on public."immunizations" as permissive for select to "authenticated"
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id) OR (created_by = auth.uid()) OR (family_role(family_id) <> ALL (ARRAY['guest'::member_role, 'caregiver'::member_role])))));
alter table public."independence_milestones" enable row level security;
create policy "independence_milestones_manager_delete_guard" on public."independence_milestones" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "independence_milestones_manager_insert_guard" on public."independence_milestones" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "independence_milestones_manager_update_guard" on public."independence_milestones" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "independence_milestones_mng_delete" on public."independence_milestones" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "independence_milestones_mng_insert" on public."independence_milestones" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "independence_milestones_mng_update" on public."independence_milestones" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "independence_milestones_select" on public."independence_milestones" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."invest_holdings" enable row level security;
create policy "invest_holdings_mng_delete" on public."invest_holdings" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "invest_holdings_mng_insert" on public."invest_holdings" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "invest_holdings_mng_update" on public."invest_holdings" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "invest_holdings_select" on public."invest_holdings" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."invest_orders" enable row level security;
create policy "invest_orders_insert" on public."invest_orders" as permissive for insert to "authenticated"
  with check (is_family_member(family_id));
create policy "invest_orders_mng_delete" on public."invest_orders" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "invest_orders_mng_update" on public."invest_orders" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "invest_orders_own_wallet_or_manager" on public."invest_orders" as restrictive for insert to "authenticated"
  with check ((can_manage_family(family_id) OR is_own_child_wallet(child_wallet_id)));
create policy "invest_orders_select" on public."invest_orders" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."journey_events" enable row level security;
create policy "journey_events_insert" on public."journey_events" as permissive for insert to public
  with check (is_family_member(family_id));
create policy "journey_events_select" on public."journey_events" as permissive for select to public
  using (is_family_member(family_id));
alter table public."kid_progress" enable row level security;
create policy "kid_progress_delete" on public."kid_progress" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "kid_progress_insert" on public."kid_progress" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "kid_progress_select" on public."kid_progress" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "kid_progress_update" on public."kid_progress" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."location_events" enable row level security;
create policy "location_events_delete" on public."location_events" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "location_events_insert" on public."location_events" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "location_events_no_client_delete_guard" on public."location_events" as restrictive for delete to "authenticated"
  using (false);
create policy "location_events_no_client_update_guard" on public."location_events" as restrictive for update to "authenticated"
  using (false)
  with check (false);
create policy "location_events_select" on public."location_events" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "location_events_self_insert_guard" on public."location_events" as restrictive for insert to "authenticated"
  with check (is_self_member(member_id));
create policy "location_events_update" on public."location_events" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))))
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
alter table public."marketplace_follows" enable row level security;
create policy "marketplace_follows_delete" on public."marketplace_follows" as permissive for delete to public
  using ((is_family_member(family_id) AND (member_id = marketplace_member_id(family_id))));
create policy "marketplace_follows_insert" on public."marketplace_follows" as permissive for insert to public
  with check ((is_family_member(family_id) AND (member_id = marketplace_member_id(family_id))));
create policy "marketplace_follows_select" on public."marketplace_follows" as permissive for select to public
  using (is_family_member(family_id));
create policy "marketplace_follows_update" on public."marketplace_follows" as permissive for update to public
  using ((is_family_member(family_id) AND (member_id = marketplace_member_id(family_id))))
  with check ((is_family_member(family_id) AND (member_id = marketplace_member_id(family_id))));
alter table public."marketplace_handoffs" enable row level security;
create policy "mkt_handoff_delete" on public."marketplace_handoffs" as permissive for delete to "authenticated"
  using (is_marketplace_order_party(order_id));
create policy "mkt_handoff_insert" on public."marketplace_handoffs" as permissive for insert to "authenticated"
  with check (is_marketplace_order_party(order_id));
create policy "mkt_handoff_select" on public."marketplace_handoffs" as permissive for select to "authenticated"
  using (is_marketplace_order_party(order_id));
create policy "mkt_handoff_update" on public."marketplace_handoffs" as permissive for update to "authenticated"
  using (is_marketplace_order_party(order_id))
  with check (is_marketplace_order_party(order_id));
alter table public."marketplace_listing_shares" enable row level security;
create policy "mkt_listing_shares_delete" on public."marketplace_listing_shares" as permissive for delete to public
  using ((is_marketplace_circle_family_member(circle_id, family_id) AND (EXISTS ( SELECT 1
   FROM marketplace_listings l
  WHERE ((l.id = marketplace_listing_shares.listing_id) AND (l.family_id = marketplace_listing_shares.family_id))))));
create policy "mkt_listing_shares_insert" on public."marketplace_listing_shares" as permissive for insert to public
  with check ((is_marketplace_circle_family_member(circle_id, family_id) AND (EXISTS ( SELECT 1
   FROM marketplace_listings l
  WHERE ((l.id = marketplace_listing_shares.listing_id) AND (l.family_id = marketplace_listing_shares.family_id))))));
create policy "mkt_listing_shares_manager_insert" on public."marketplace_listing_shares" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "mkt_listing_shares_select" on public."marketplace_listing_shares" as permissive for select to public
  using (is_marketplace_circle_member(circle_id));
alter table public."marketplace_offers" enable row level security;
create policy "marketplace_offers_delete" on public."marketplace_offers" as permissive for delete to public
  using ((is_family_member(family_id) AND ((member_id = marketplace_member_id(family_id)) OR (EXISTS ( SELECT 1
   FROM marketplace_listings l
  WHERE ((l.id = marketplace_offers.listing_id) AND (l.member_id = marketplace_member_id(l.family_id))))))));
create policy "marketplace_offers_insert" on public."marketplace_offers" as permissive for insert to public
  with check ((is_family_member(family_id) AND (member_id = marketplace_member_id(family_id))));
create policy "marketplace_offers_select" on public."marketplace_offers" as permissive for select to public
  using (is_family_member(family_id));
create policy "marketplace_offers_update" on public."marketplace_offers" as permissive for update to public
  using ((is_family_member(family_id) AND ((member_id = marketplace_member_id(family_id)) OR (EXISTS ( SELECT 1
   FROM marketplace_listings l
  WHERE ((l.id = marketplace_offers.listing_id) AND (l.member_id = marketplace_member_id(l.family_id))))))))
  with check ((is_family_member(family_id) AND ((member_id = marketplace_member_id(family_id)) OR (EXISTS ( SELECT 1
   FROM marketplace_listings l
  WHERE ((l.id = marketplace_offers.listing_id) AND (l.member_id = marketplace_member_id(l.family_id))))))));
alter table public."marketplace_orders" enable row level security;
create policy "marketplace_orders_select" on public."marketplace_orders" as permissive for select to "authenticated"
  using ((is_family_member(family_id)));
create policy "marketplace_orders_update" on public."marketplace_orders" as permissive for update to "authenticated"
  using (((is_family_member(family_id)) AND is_marketplace_order_party(id)))
  with check (((is_family_member(family_id)) AND is_marketplace_order_party(id)));
alter table public."marketplace_questions" enable row level security;
create policy "marketplace_questions_delete" on public."marketplace_questions" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND ((asker_member = marketplace_member_id(family_id)) OR can_manage_family(family_id) OR (EXISTS ( SELECT 1
   FROM marketplace_listings l
  WHERE ((l.id = marketplace_questions.listing_id) AND (l.member_id = marketplace_member_id(marketplace_questions.family_id))))))));
create policy "marketplace_questions_insert" on public."marketplace_questions" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (asker_member = marketplace_member_id(family_id))));
create policy "marketplace_questions_listing_is_visible" on public."marketplace_questions" as restrictive for insert to "authenticated"
  with check (marketplace_listing_visible_to(listing_id, family_id));
create policy "marketplace_questions_select" on public."marketplace_questions" as permissive for select to public
  using (is_family_member(family_id));
create policy "marketplace_questions_update" on public."marketplace_questions" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (EXISTS ( SELECT 1
   FROM marketplace_listings l
  WHERE ((l.id = marketplace_questions.listing_id) AND (l.member_id = marketplace_member_id(marketplace_questions.family_id)))))))
  with check ((is_family_member(family_id) AND ((answered_by IS NULL) OR (answered_by = marketplace_member_id(family_id))) AND (EXISTS ( SELECT 1
   FROM marketplace_listings l
  WHERE ((l.id = marketplace_questions.listing_id) AND (l.member_id = marketplace_member_id(marketplace_questions.family_id)))))));
alter table public."marketplace_reports" enable row level security;
create policy "mkt_reports_insert" on public."marketplace_reports" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (reporter_member IS NOT NULL) AND is_self_member(reporter_member) AND (status = 'open'::text) AND (resolution IS NULL) AND (reviewed_by IS NULL) AND (reviewed_at IS NULL)));
create policy "mkt_reports_select" on public."marketplace_reports" as permissive for select to public
  using (is_family_member(family_id));
alter table public."marketplace_reviews" enable row level security;
create policy "marketplace_reviews_delete" on public."marketplace_reviews" as permissive for delete to public
  using ((is_family_member(family_id) AND ((reviewer_member = marketplace_member_id(family_id)) OR (can_manage_family(family_id) AND (reviewee_member IS DISTINCT FROM marketplace_member_id(family_id))))));
create policy "marketplace_reviews_insert" on public."marketplace_reviews" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (reviewer_member = marketplace_member_id(family_id)) AND (EXISTS ( SELECT 1
   FROM marketplace_orders o
  WHERE ((o.id = marketplace_reviews.order_id) AND (o.family_id = marketplace_reviews.family_id) AND (o.status = 'completed'::text) AND (((marketplace_reviews.role = 'buyer'::text) AND (o.buyer_member = marketplace_reviews.reviewer_member) AND (o.seller_member = marketplace_reviews.reviewee_member)) OR ((marketplace_reviews.role = 'seller'::text) AND (o.seller_member = marketplace_reviews.reviewer_member) AND (o.buyer_member = marketplace_reviews.reviewee_member))))))));
create policy "marketplace_reviews_select" on public."marketplace_reviews" as permissive for select to public
  using (is_family_member(family_id));
create policy "marketplace_reviews_update" on public."marketplace_reviews" as permissive for update to public
  using ((is_family_member(family_id) AND (reviewer_member = marketplace_member_id(family_id))))
  with check ((is_family_member(family_id) AND (reviewer_member = marketplace_member_id(family_id))));
alter table public."marketplace_saves" enable row level security;
create policy "marketplace_saves_delete" on public."marketplace_saves" as permissive for delete to public
  using ((is_family_member(family_id) AND (member_id = marketplace_member_id(family_id))));
create policy "marketplace_saves_insert" on public."marketplace_saves" as permissive for insert to public
  with check ((is_family_member(family_id) AND (member_id = marketplace_member_id(family_id))));
create policy "marketplace_saves_listing_is_visible" on public."marketplace_saves" as restrictive for insert to "authenticated"
  with check (marketplace_listing_visible_to(listing_id, family_id));
create policy "marketplace_saves_select" on public."marketplace_saves" as permissive for select to public
  using (is_family_member(family_id));
create policy "marketplace_saves_update" on public."marketplace_saves" as permissive for update to public
  using ((is_family_member(family_id) AND (member_id = marketplace_member_id(family_id))))
  with check ((is_family_member(family_id) AND (member_id = marketplace_member_id(family_id))));
alter table public."meal_nutrition" enable row level security;
create policy "meal_nutrition_delete" on public."meal_nutrition" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "meal_nutrition_insert" on public."meal_nutrition" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (COALESCE((family_role(family_id))::text, 'guest'::text) <> 'guest'::text) AND (created_by = auth.uid())));
create policy "meal_nutrition_select" on public."meal_nutrition" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "meal_nutrition_update" on public."meal_nutrition" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (COALESCE((family_role(family_id))::text, 'guest'::text) <> 'guest'::text)))
  with check (((created_by = auth.uid()) AND (is_family_member(family_id) AND (COALESCE((family_role(family_id))::text, 'guest'::text) <> 'guest'::text))));
alter table public."meal_vote_ballots" enable row level security;
create policy "meal_vote_ballots_delete" on public."meal_vote_ballots" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "meal_vote_ballots_insert" on public."meal_vote_ballots" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND is_self_member(member_id)));
create policy "meal_vote_ballots_not_a_guest" on public."meal_vote_ballots" as restrictive for insert to "authenticated"
  with check (((COALESCE((family_role(family_id))::text, 'guest'::text) <> 'guest'::text) AND (EXISTS ( SELECT 1
   FROM meal_vote_options o
  WHERE ((o.id = meal_vote_ballots.option_id) AND (o.vote_id = meal_vote_ballots.vote_id) AND (o.family_id = meal_vote_ballots.family_id))))));
create policy "meal_vote_ballots_not_a_guest_update" on public."meal_vote_ballots" as restrictive for update to "authenticated"
  using ((COALESCE((family_role(family_id))::text, 'guest'::text) <> 'guest'::text))
  with check ((COALESCE((family_role(family_id))::text, 'guest'::text) <> 'guest'::text));
create policy "meal_vote_ballots_select" on public."meal_vote_ballots" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "meal_vote_ballots_update" on public."meal_vote_ballots" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND is_self_member(member_id)))
  with check ((is_family_member(family_id) AND is_self_member(member_id)));
alter table public."meal_vote_options" enable row level security;
create policy "meal_vote_options_delete" on public."meal_vote_options" as permissive for delete to "authenticated"
  using ((can_manage_family(family_id) OR (EXISTS ( SELECT 1
   FROM meal_votes v
  WHERE ((v.id = meal_vote_options.vote_id) AND (v.created_by = auth.uid()))))));
create policy "meal_vote_options_insert" on public."meal_vote_options" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (COALESCE((family_role(family_id))::text, 'guest'::text) <> 'guest'::text) AND (EXISTS ( SELECT 1
   FROM meal_votes v
  WHERE ((v.id = meal_vote_options.vote_id) AND (v.family_id = meal_vote_options.family_id) AND ((v.created_by = auth.uid()) OR can_manage_family(v.family_id)))))));
create policy "meal_vote_options_select" on public."meal_vote_options" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "meal_vote_options_update" on public."meal_vote_options" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."meal_votes" enable row level security;
create policy "meal_votes_delete" on public."meal_votes" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND ((created_by = auth.uid()) OR can_manage_family(family_id))));
create policy "meal_votes_insert" on public."meal_votes" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (COALESCE((family_role(family_id))::text, 'guest'::text) <> 'guest'::text) AND (created_by = auth.uid())));
create policy "meal_votes_select" on public."meal_votes" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "meal_votes_update" on public."meal_votes" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (COALESCE((family_role(family_id))::text, 'guest'::text) <> 'guest'::text)))
  with check ((is_family_member(family_id) AND (COALESCE((family_role(family_id))::text, 'guest'::text) <> 'guest'::text)));
alter table public."medical_profiles" enable row level security;
create policy "Managers can delete medical_profiles" on public."medical_profiles" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "Managers can insert medical_profiles" on public."medical_profiles" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "Managers can update medical_profiles" on public."medical_profiles" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "Members read their own medical_profiles" on public."medical_profiles" as permissive for select to "authenticated"
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id))));
alter table public."medication_doses" enable row level security;
create policy "medication_doses_attribution_guard" on public."medication_doses" as restrictive for insert to "authenticated"
  with check ((logged_by = auth.uid()));
create policy "medication_doses_delete" on public."medication_doses" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id))));
create policy "medication_doses_insert" on public."medication_doses" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id))));
create policy "medication_doses_matches_med_guard" on public."medication_doses" as restrictive for insert to "authenticated"
  with check ((EXISTS ( SELECT 1
   FROM medications m
  WHERE ((m.id = medication_doses.medication_id) AND (m.family_id = medication_doses.family_id) AND ((m.member_id IS NULL) OR (NOT (m.member_id IS DISTINCT FROM medication_doses.member_id)))))));
create policy "medication_doses_owner_select_guard" on public."medication_doses" as restrictive for select to "authenticated"
  using ((can_manage_family(family_id) OR is_self_member(member_id)));
create policy "medication_doses_owner_write_guard" on public."medication_doses" as restrictive for all to "authenticated"
  using ((can_manage_family(family_id) OR is_self_member(member_id)))
  with check ((can_manage_family(family_id) OR is_self_member(member_id)));
create policy "medication_doses_select" on public."medication_doses" as permissive for select to "authenticated"
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id))));
create policy "medication_doses_update" on public."medication_doses" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id))))
  with check ((is_family_member(family_id) AND (can_manage_family(family_id) OR is_self_member(member_id))));
alter table public."medication_schedules" enable row level security;
create policy "medication_schedules_manager_delete_guard" on public."medication_schedules" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "medication_schedules_manager_insert_guard" on public."medication_schedules" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "medication_schedules_manager_update_guard" on public."medication_schedules" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "medication_schedules_mng_delete" on public."medication_schedules" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "medication_schedules_mng_insert" on public."medication_schedules" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "medication_schedules_mng_update" on public."medication_schedules" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "medication_schedules_select" on public."medication_schedules" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."medications" enable row level security;
create policy "medications_manager_delete_guard" on public."medications" as restrictive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "medications_manager_insert_guard" on public."medications" as restrictive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "medications_manager_update_guard" on public."medications" as restrictive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "medications_mng_delete" on public."medications" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "medications_mng_insert" on public."medications" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "medications_mng_update" on public."medications" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
create policy "medications_select" on public."medications" as permissive for select to "authenticated"
  using (is_family_member(family_id));
alter table public."member_badges" enable row level security;
create policy "member_badges_delete" on public."member_badges" as permissive for delete to "authenticated"
  using (can_manage_family(family_id));
create policy "member_badges_insert" on public."member_badges" as permissive for insert to "authenticated"
  with check (can_manage_family(family_id));
create policy "member_badges_select" on public."member_badges" as permissive for select to "authenticated"
  using (is_family_member(family_id));
create policy "member_badges_update" on public."member_badges" as permissive for update to "authenticated"
  using (can_manage_family(family_id))
  with check (can_manage_family(family_id));
alter table public."member_locations" enable row level security;
create policy "member_locations_delete" on public."member_locations" as permissive for delete to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "member_locations_insert" on public."member_locations" as permissive for insert to "authenticated"
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
create policy "member_locations_select" on public."member_locations" as permissive for select to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR (family_role(family_id) IS DISTINCT FROM 'guest'::member_role))));
create policy "member_locations_self_delete_guard" on public."member_locations" as restrictive for delete to "authenticated"
  using (is_self_member(member_id));
create policy "member_locations_self_insert_guard" on public."member_locations" as restrictive for insert to "authenticated"
  with check (is_self_member(member_id));
create policy "member_locations_self_update_guard" on public."member_locations" as restrictive for update to "authenticated"
  using (is_self_member(member_id))
  with check (is_self_member(member_id));
create policy "member_locations_update" on public."member_locations" as permissive for update to "authenticated"
  using ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))))
  with check ((is_family_member(family_id) AND (is_self_member(member_id) OR can_manage_family(family_id))));
alter table public."moment_activations" enable row level security;
create policy "moment_activations_insert" on public."moment_activations" as permissive for insert to public
  with check (is_family_member(family_id));
create policy "moment_activations_select" on public."moment_activations" as permissive for select to public
  using (is_family_member(family_id));
create policy "moment_activations_update" on public."moment_activations" as permissive for update to public
  using (is_family_member(family_id));
do $c$ declare n int; begin select count(*) into n from pg_policies where schemaname='public' and tablename = any(array['household_info','immunizations','independence_milestones','invest_holdings','invest_orders','journey_events','kid_progress','location_events','marketplace_follows','marketplace_handoffs','marketplace_listing_shares','marketplace_offers','marketplace_orders','marketplace_questions','marketplace_reports','marketplace_reviews','marketplace_saves','meal_nutrition','meal_vote_ballots','meal_vote_options','meal_votes','medical_profiles','medication_doses','medication_schedules','medications','member_badges','member_locations','moment_activations']::text[]); if n <> 136 then raise exception 'part 3: expected 136 policies, found %', n; end if; end $c$;
commit;
