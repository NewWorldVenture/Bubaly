// lib/privacy/export-areas.ts — "take everything with you": every family table
// the export carries beyond its twelve service-built sections, and every family
// table it leaves out on purpose, with the reason.
//
// Importable from the browser (no 'server-only'): it is a catalogue, not a
// reader. lib/privacy/export-area-reader.ts reads it on the server.
//
// WHO GETS WHAT. Every read goes through the CALLER's own Supabase client, so
// row-level security applies underneath exactly as it does on the module's own
// page. On top of that, each area states the rule the app itself applies, and
// the reader enforces it in code rather than trusting a policy that may be
// wider than the screen (0438 found exactly that for medical profiles):
//
//   family        what the module's own page shows the caller (RLS decides);
//   manager       parents and adults only — every other role has the area
//                 withheld, and the file says so;
//   managerOrOwn  a parent or adult gets the whole family's rows; anyone else
//                 gets only the rows that are theirs (health, sleep, locations,
//                 wallet, schoolwork, ...), which is what "children view their
//                 own info" means on the health page;
//   own           only the caller's own rows, for every role, parents included:
//                 a member's journal goes to that member and nobody else.
//
// A guest additionally never receives a table on GUEST_WITHHELD_TABLES (the
// account holder's ROLE-SCOPE-001 list, 0509), whatever the area's rule.
//
// WHAT NEVER LEAVES. A column whose name says it holds a secret (a token, a
// password, a key, a hash, an encrypted value) is dropped from every row by
// `isSecretColumn`, and the tables that exist only to hold secrets are on
// EXPORT_LEFT_OUT under `secrets` and are never read at all.
//
// THE GUARD. tests/a-family-can-take-everything-with-them.test.ts reads
// lib/database.types.ts and fails when a table with a `family_id` is in
// neither EXPORT_AREAS, a core section (EXPORT_CORE_SECTION_TABLES) nor
// EXPORT_LEFT_OUT. A module added tomorrow has to decide on the day it ships.
// The only tables named nowhere here are AUTHZ-020's sixteen, which no code
// writes and which may not be named in lib/ at all
// (tests/authz-020-unreferenced-tables-stay-unreferenced.test.ts): nothing of
// a family's is in them to export.

/** How the caller's own rows are recognised in a table. */
export type ExportOwner = { column: string; by: 'member' | 'user' };

export type ExportAccess = 'family' | 'manager' | 'managerOrOwn' | 'own';

export type ExportAreaTable = {
  table: string;
  /** Overrides the area's rule for this one table. */
  access?: ExportAccess;
  /** The column that names whose row it is. Needed by `managerOrOwn` and `own` unless `via` is given. */
  owner?: ExportOwner;
  /**
   * The table's rows belong to rows of an earlier table in the same area
   * (`medication_schedules.medication_id` → `medications`). When the caller
   * only gets their own rows, this table is read for those parents only.
   */
  via?: { column: string; parent: string };
  /** Only rows where this column equals this value (checked-off grocery items). */
  where?: { column: string; value: string | boolean };
  /** Columns left out of every row of this table, beyond the secret columns. */
  drop?: readonly string[];
  /** Rows where `when` is true keep their place but lose these columns (an alarm code's value). */
  redactWhen?: { when: string; columns: readonly string[] };
  /** The column pages are ordered by; tables without an `id` name theirs. */
  order?: string;
};

export type ExportArea = {
  key: string;
  access: ExportAccess;
  tables: readonly ExportAreaTable[];
};

const MEMBER: ExportOwner = { column: 'member_id', by: 'member' };
const own = (column = 'member_id', by: ExportOwner['by'] = 'member'): ExportOwner => ({ column, by });

/**
 * The areas, in file order (after the twelve core sections). Each key is also
 * the file's section key and the README's label key (`exportReadme.area.<key>`).
 */
export const EXPORT_AREAS: readonly ExportArea[] = [
  {
    key: 'lists', access: 'family', tables: [
      { table: 'todo_lists' },
      { table: 'reminder_lists' },
      { table: 'family_reminders' },
      { table: 'reminders' },
      { table: 'notes' },
      // The groceries section carries the open list; this is the rest of it.
      { table: 'grocery_items', where: { column: 'is_checked', value: true } },
    ],
  },
  {
    key: 'calendarExtras', access: 'family', tables: [
      { table: 'routine_templates' },
      { table: 'routine_template_items' },
      { table: 'event_rsvps' },
      // A private calendar feed's address works for anyone who holds it.
      { table: 'calendar_feeds', drop: ['url'] },
      { table: 'departure_plans' },
      { table: 'family_dates' },
      { table: 'family_routines' },
    ],
  },
  {
    key: 'chores', access: 'family', tables: [
      { table: 'chores' },
      { table: 'chore_assignments' },
      { table: 'chore_submissions' },
      { table: 'chore_disputes' },
      { table: 'chore_approval_events' },
      { table: 'chore_ai_validations' },
    ],
  },
  {
    key: 'rewards', access: 'family', tables: [
      { table: 'rewards' },
      { table: 'reward_redemptions' },
      { table: 'family_currencies' },
      { table: 'currency_transactions' },
      { table: 'economy_rewards' },
      { table: 'economy_redemptions' },
      { table: 'kid_progress' },
      { table: 'member_badges' },
    ],
  },
  {
    key: 'meals', access: 'family', tables: [
      { table: 'meals' },
      { table: 'meal_plans' },
      { table: 'meal_votes' },
      { table: 'meal_vote_options' },
      { table: 'meal_vote_ballots' },
      { table: 'family_recipes' },
      { table: 'pantry_items' },
      { table: 'leftover_inventory' },
      { table: 'meal_nutrition' },
      { table: 'family_favorites' },
      { table: 'dining_out' },
    ],
  },
  {
    key: 'health', access: 'managerOrOwn', tables: [
      { table: 'medical_profiles', owner: MEMBER },
      { table: 'medications', owner: MEMBER },
      { table: 'medication_schedules', via: { column: 'medication_id', parent: 'medications' } },
      { table: 'medication_doses', owner: MEMBER },
      { table: 'appointments', owner: MEMBER },
      { table: 'health_providers', owner: MEMBER },
      { table: 'health_visits', owner: MEMBER },
      { table: 'health_metrics', owner: MEMBER },
      { table: 'health_goals', owner: MEMBER },
      { table: 'immunizations', owner: MEMBER },
      { table: 'symptom_logs', owner: MEMBER },
      { table: 'nutrition_logs', owner: MEMBER },
      { table: 'workout_logs', owner: MEMBER },
      { table: 'care_log', owner: MEMBER },
      { table: 'vacation_medical_information', owner: MEMBER },
    ],
  },
  {
    key: 'sleep', access: 'managerOrOwn', tables: [
      { table: 'sleep_logs', owner: MEMBER },
      { table: 'sleep_checkins', owner: MEMBER },
      { table: 'bedtime_routines', owner: MEMBER },
    ],
  },
  {
    key: 'journal', access: 'own', tables: [
      { table: 'journal_entries', owner: MEMBER },
    ],
  },
  {
    key: 'growth', access: 'managerOrOwn', tables: [
      { table: 'behavior_logs', owner: MEMBER },
      { table: 'screen_time_entries', owner: MEMBER },
      { table: 'screen_time_limits', owner: MEMBER },
      { table: 'habits', owner: MEMBER },
      { table: 'habit_logs', owner: MEMBER },
      { table: 'independence_milestones', owner: MEMBER },
    ],
  },
  {
    key: 'schoolwork', access: 'managerOrOwn', tables: [
      { table: 'homework_assignments', owner: MEMBER },
      { table: 'grades', owner: MEMBER },
      { table: 'game_results', access: 'family' },
    ],
  },
  {
    key: 'locations', access: 'managerOrOwn', tables: [
      { table: 'family_places', access: 'family' },
      { table: 'member_locations', owner: MEMBER },
      { table: 'location_events', owner: MEMBER },
      { table: 'safety_check_ins', owner: MEMBER },
      { table: 'driving_trips', owner: MEMBER },
    ],
  },
  {
    key: 'emergency', access: 'manager', tables: [
      { table: 'family_emergency_contacts' },
      { table: 'family_emergency_plans' },
      { table: 'emergency_sessions' },
    ],
  },
  {
    key: 'wallet', access: 'managerOrOwn', tables: [
      { table: 'child_wallets', owner: MEMBER },
      { table: 'wallet_buckets', via: { column: 'child_wallet_id', parent: 'child_wallets' } },
      { table: 'wallet_transactions', via: { column: 'child_wallet_id', parent: 'child_wallets' } },
      { table: 'wallet_rules', via: { column: 'child_wallet_id', parent: 'child_wallets' } },
      { table: 'wallet_goals', via: { column: 'child_wallet_id', parent: 'child_wallets' } },
      { table: 'allowance_rules', via: { column: 'child_wallet_id', parent: 'child_wallets' } },
      { table: 'pay_handles', via: { column: 'child_wallet_id', parent: 'child_wallets' } },
      { table: 'gift_links', via: { column: 'child_wallet_id', parent: 'child_wallets' } },
      { table: 'gift_payments', via: { column: 'child_wallet_id', parent: 'child_wallets' } },
      { table: 'invest_holdings', via: { column: 'child_wallet_id', parent: 'child_wallets' } },
      { table: 'invest_orders', via: { column: 'child_wallet_id', parent: 'child_wallets' } },
      { table: 'family_wallets', access: 'manager' },
      { table: 'parent_approvals', access: 'manager' },
    ],
  },
  {
    key: 'cards', access: 'managerOrOwn', tables: [
      { table: 'wallet_cards', owner: MEMBER },
      { table: 'wallet_passes', owner: MEMBER },
      { table: 'wallet_rewards', owner: MEMBER },
    ],
  },
  {
    key: 'money', access: 'manager', tables: [
      { table: 'financial_accounts' },
      { table: 'budgets' },
      { table: 'bills' },
      { table: 'savings_goals' },
      { table: 'subscriptions_tracked' },
      { table: 'utility_bills' },
      { table: 'expense_splits' },
      { table: 'expense_split_shares' },
      { table: 'tax_documents' },
      { table: 'babysitter_payments' },
      { table: 'renewals' },
    ],
  },
  {
    key: 'insurance', access: 'manager', tables: [
      { table: 'insurance_policies' },
      { table: 'family_insurance_policies' },
      { table: 'auto_insurance_policies' },
      { table: 'home_warranties' },
    ],
  },
  {
    key: 'paperwork', access: 'manager', tables: [
      { table: 'paperwork_items' },
    ],
  },
  {
    key: 'home', access: 'family', tables: [
      { table: 'homes' },
      { table: 'home_assets' },
      { table: 'maintenance_tasks' },
      { table: 'home_contractors' },
      { table: 'home_service_records' },
      { table: 'home_projects' },
      { table: 'project_materials' },
      { table: 'project_quotes' },
      { table: 'smart_devices' },
      { table: 'home_security_events' },
      // Rows marked sensitive (an alarm code, the wifi key) keep their label;
      // their value stays in the app.
      { table: 'household_info', redactWhen: { when: 'is_sensitive', columns: ['value', 'note'] } },
    ],
  },
  {
    key: 'inventory', access: 'family', tables: [
      { table: 'home_locations' },
      { table: 'inventory_items' },
      { table: 'inventory_moves' },
      { table: 'declutter_zones' },
      { table: 'declutter_missions' },
      { table: 'declutter_sessions' },
      { table: 'wardrobe_items' },
      { table: 'outfits' },
      { table: 'outfit_logs' },
    ],
  },
  {
    key: 'moving', access: 'manager', tables: [
      { table: 'moves' },
      { table: 'move_tasks' },
      { table: 'move_boxes' },
    ],
  },
  {
    key: 'pets', access: 'family', tables: [
      { table: 'pets' },
      { table: 'pet_care_records' },
    ],
  },
  {
    key: 'vehicles', access: 'family', tables: [
      { table: 'vehicles' },
      { table: 'auto_service_records' },
      { table: 'vehicle_inspections' },
      { table: 'rental_cars' },
      { table: 'rides' },
      { table: 'vehicle_registrations', access: 'manager' },
      { table: 'driver_licenses', access: 'managerOrOwn', owner: MEMBER },
    ],
  },
  {
    key: 'travel', access: 'family', tables: [
      { table: 'trips' },
      { table: 'trip_items' },
      { table: 'trip_plans' },
      { table: 'trip_memories' },
      { table: 'vacation_members' },
      { table: 'vacation_itinerary_days' },
      { table: 'vacation_itinerary_items' },
      { table: 'vacation_flights' },
      { table: 'vacation_transportation' },
      { table: 'vacation_lodging' },
      { table: 'vacation_activities' },
      { table: 'vacation_reservations' },
      { table: 'vacation_budgets' },
      { table: 'vacation_expenses' },
      { table: 'vacation_packing_lists' },
      { table: 'vacation_packing_items' },
      { table: 'vacation_ai_conversations' },
      { table: 'vacation_ai_messages', via: { column: 'conversation_id', parent: 'vacation_ai_conversations' } },
      { table: 'vacation_documents', access: 'managerOrOwn', owner: MEMBER },
      { table: 'vacation_emergency_contacts', access: 'manager' },
      { table: 'weekend_plans' },
      { table: 'weekend_feeds' },
    ],
  },
  {
    key: 'people', access: 'family', tables: [
      { table: 'family_contacts' },
      { table: 'contact_interactions' },
      { table: 'babysitter_profiles' },
      { table: 'family_tree_nodes' },
      { table: 'play_dates' },
      { table: 'wishlist_items' },
      // Helper passes (a babysitter, a grandparent, a tutor, a house sitter)
      // are a parent's or adult's to make and to read, with what the helper
      // asked and what happened on the visit. The link itself is stored only
      // as a hash, which never leaves; the family's code word stays in the
      // app, whose own page tells a parent only that one was set.
      { table: 'helper_passes', access: 'manager', drop: ['code_word'] },
      { table: 'helper_pass_events', access: 'manager' },
      { table: 'helper_pass_questions', access: 'manager' },
    ],
  },
  {
    key: 'relationship', access: 'manager', tables: [
      { table: 'relationship_profile' },
      { table: 'relationship_dates' },
      { table: 'relationship_gift_ideas' },
    ],
  },
  {
    key: 'photos', access: 'family', tables: [
      { table: 'family_albums' },
      { table: 'family_photos' },
      { table: 'family_memories' },
      { table: 'family_milestones' },
      { table: 'family_announcements' },
      { table: 'announcement_reads' },
    ],
  },
  {
    // Row-level security keeps a conversation to the people in it, so the
    // caller's file holds the threads they can open in the app and no others.
    key: 'messages', access: 'family', tables: [
      { table: 'family_conversations' },
      { table: 'family_messages' },
      // What a member's bot did in a conversation (the note it left is a chat
      // message above). The people in the conversation see these in the thread.
      { table: 'family_chat_bot_actions' },
    ],
  },
  {
    key: 'decisions', access: 'family', tables: [
      { table: 'family_polls' },
      { table: 'family_poll_options' },
      { table: 'family_poll_votes' },
      { table: 'family_decisions' },
      { table: 'decision_options' },
      { table: 'watchlist_titles' },
      { table: 'watchlist_votes' },
      { table: 'watch_sessions' },
    ],
  },
  {
    key: 'goals', access: 'family', tables: [
      { table: 'goals' },
      { table: 'life_event_plans' },
      { table: 'life_event_plan_items' },
      { table: 'prep_plans' },
      { table: 'prep_plan_steps' },
      { table: 'opportunities' },
    ],
  },
  {
    key: 'learning', access: 'managerOrOwn', tables: [
      { table: 'career_profiles', owner: MEMBER },
      { table: 'job_applications', via: { column: 'profile_id', parent: 'career_profiles' } },
      { table: 'resume_versions', via: { column: 'profile_id', parent: 'career_profiles' } },
      { table: 'language_goals', owner: MEMBER },
      { table: 'language_sessions', via: { column: 'goal_id', parent: 'language_goals' } },
      { table: 'vocab_cards', via: { column: 'goal_id', parent: 'language_goals' } },
      { table: 'library_feeds', access: 'family' },
      { table: 'library_progress', access: 'own', owner: own('user_id', 'user') },
    ],
  },
  {
    // A person's own conversations with Bubaly, and what they said to it aloud.
    // Their own bot too: its settings and sharing consent, and the messages
    // between them, their bot and the Chief of Staff (family OS).
    key: 'assistant', access: 'own', tables: [
      { table: 'ai_conversations', owner: own('user_id', 'user') },
      { table: 'ai_messages', via: { column: 'conversation_id', parent: 'ai_conversations' } },
      { table: 'voice_commands', owner: MEMBER },
      { table: 'ai_feedback', owner: MEMBER },
      { table: 'family_os_member_bots', owner: MEMBER },
      { table: 'family_os_messages', owner: MEMBER },
      // Where they muted their bot or switched it off in the family chat.
      { table: 'family_chat_bot_settings', owner: MEMBER },
      // What their digital twin remembers that they own; the search vector is
      // recomputed, so it stays out.
      { table: 'member_memories', owner: own('owner_member_id'), drop: ['embedding'] },
    ],
  },
  {
    key: 'assistantActivity', access: 'family', tables: [
      { table: 'agent_activity' },
      { table: 'autopilot_suggestions' },
      { table: 'approval_requests' },
    ],
  },
  {
    // The household's own phone line and mailbox, the calls Bubaly placed or
    // screened, and Guardian. A guest never receives these (0509).
    key: 'inbox', access: 'manager', tables: [
      { table: 'family_contact_channels', order: 'family_id' },
      { table: 'front_desk_settings', order: 'family_id' },
      { table: 'family_inbox_messages' },
      { table: 'family_communications' },
      { table: 'call_logs' },
      { table: 'concierge_sessions' },
      { table: 'concierge_plans' },
      { table: 'concierge_plan_actions' },
      { table: 'concierge_calls' },
      { table: 'guardian_contacts' },
      { table: 'guardian_member_profiles' },
      { table: 'guardian_routing_rules' },
      { table: 'guardian_communications' },
      { table: 'guardian_screening_sessions' },
      { table: 'guardian_suggestions' },
      { table: 'guardian_escalations' },
    ],
  },
  {
    key: 'social', access: 'manager', tables: [
      { table: 'social_accounts' },
      { table: 'social_access_permissions' },
      { table: 'social_settings' },
      { table: 'social_posts' },
      { table: 'social_post_variants' },
      { table: 'social_post_targets' },
      { table: 'social_schedules' },
      { table: 'social_media_library' },
      { table: 'social_content_templates' },
      { table: 'social_calendar_items' },
      { table: 'social_reader_sources' },
    ],
  },
  {
    // The family's own listings, shop and saved searches. Orders, offers and
    // reviews are shared with another family and are listed under `otherFamilies`.
    key: 'marketplace', access: 'family', tables: [
      { table: 'marketplace_listings' },
      { table: 'marketplace_price_history' },
      { table: 'marketplace_stores' },
      { table: 'marketplace_follows' },
      { table: 'marketplace_saves' },
      { table: 'marketplace_saved_searches' },
      { table: 'marketplace_collections' },
      { table: 'marketplace_collection_items' },
    ],
  },
  {
    // How the household has Bubaly set up: who may do what, what the assistant
    // may do on its own, which apps are connected (never their keys).
    key: 'settings', access: 'manager', tables: [
      { table: 'family_ai_settings', order: 'family_id' },
      { table: 'trust_policies' },
      { table: 'permission_grants' },
      { table: 'trust_delegations' },
      { table: 'family_dashboard_settings', order: 'family_id' },
      { table: 'dashboard_layouts' },
      { table: 'display_layouts' },
      { table: 'family_app_installs' },
      { table: 'family_connections' },
      { table: 'network_consent', order: 'family_id' },
      { table: 'weather_locations' },
      { table: 'family_onboarding' },
      { table: 'sync_accounts' },
      { table: 'sync_connections' },
      { table: 'sync_calendars' },
      { table: 'sync_reminder_lists' },
    ],
  },
  {
    key: 'membership', access: 'manager', tables: [
      { table: 'subscriptions' },
      { table: 'loyalty_accounts' },
      { table: 'loyalty_transactions' },
      { table: 'loyalty_redemptions' },
      { table: 'referral_codes' },
    ],
  },
];

/**
 * The tables the export leaves out on purpose, grouped by why. The group keys
 * are what the file carries as `notIncluded`, and each has a plain-language
 * reason in the README (`exportReadme.leftOut.<key>`).
 */
export const EXPORT_LEFT_OUT: Readonly<Record<string, readonly string[]>> = {
  // Passwords, sign-in details, connection keys and the links that work for
  // whoever holds them. Never read, for any role.
  secrets: [
    'family_credentials', 'child_logins', 'sync_tokens', 'social_account_tokens', 'assistant_links',
    'assistant_link_events', 'push_devices', 'invites',
  ],
  // The card processor's records of cards, cardholders and payouts. The
  // family's own spending is in `wallet` and `money`.
  paymentProcessor: [
    'stripe_connected_accounts', 'stripe_financial_accounts', 'stripe_cardholders', 'stripe_issuing_cards',
    'stripe_authorizations', 'billing_customers', 'checkout_sessions',
  ],
  // Rows two families share: an order, an offer, a review, a question, a
  // marketplace circle. Copying them would hand over the other family's side.
  otherFamilies: [
    'marketplace_bids', 'marketplace_offers', 'marketplace_negotiations', 'marketplace_matches', 'marketplace_reports',
    'marketplace_questions', 'marketplace_orders', 'marketplace_handoffs', 'marketplace_reviews',
    'marketplace_circle_members', 'marketplace_circle_blocks', 'marketplace_listing_shares',
  ],
  // Copies of what lives in another service the family connected (a Google or
  // Microsoft calendar, social feeds, podcast feeds, local event listings). The
  // originals stay with that service.
  copiesFromConnectedApps: [
    'sync_calendar_events', 'sync_reminders',
    'sync_external_mappings', 'social_feed_items', 'social_comments', 'social_messages', 'social_reader_items',
    'library_items', 'weekend_events', 'weekend_searches',
  ],
  // Scores, summaries and suggestions Bubaly worked out from the rest of the
  // file. They are recomputed, not something the family wrote.
  computed: [
    'home_briefs', 'daily_insights', 'family_signals', 'family_stress_signals',
    'workload_snapshots', 'family_operating_index', 'family_food_scores', 'reasoning_snapshots', 'twin_simulations',
    'family_digital_twin_profiles', 'family_knowledge_nodes', 'family_knowledge_edges', 'graph_entities', 'graph_edges',
    'money_timeline_insights', 'vacation_travel_scores', 'vacation_weather_snapshots', 'vacation_ai_recommendations',
    'trust_scores', 'family_ai_recommendations', 'moment_activations', 'network_contributions',
  ],
  // Bubaly's own bookkeeping: audit trails, job queues, delivery receipts,
  // error logs, usage counters and the steps behind an assistant's answer.
  systemRecords: [
    'finance_transaction_operation_receipts', 'family_model_dirty', 'onboarding_imports', 'onboarding_progress',
    'activation_events', 'experience_audits', 'journey_events', 'dashboard_layout_events', 'notifications',
    'ai_requests', 'ai_request_context', 'ai_plans', 'ai_plan_steps', 'ai_run_events', 'ai_tool_calls',
    'audit_logs', 'trust_audit_logs', 'wallet_audit_logs', 'guardian_audit_log', 'social_audit_logs',
    'vacation_confirmation_imports',
    'compliance_disclosures', 'routine_runs', 'family_automation_runs', 'move_date_recalculations',
    'home_ai_logs', 'auto_ai_logs', 'sync_jobs', 'sync_job_runs', 'sync_webhook_events',
    'sync_provider_errors', 'sync_conflicts', 'sync_audit_logs',
    'social_publish_jobs', 'social_publish_results', 'social_analytics_snapshots', 'social_ai_generations',
    'social_webhook_events', 'social_provider_errors', 'social_usage_events',
    'feedback_ideas', 'support_tickets', 'reviews', 'crm_contacts', 'affiliate_referrals',
  ],
};

/** The group names the file carries as `notIncluded`, in file order. */
export const EXPORT_LEFT_OUT_GROUPS: readonly string[] = Object.keys(EXPORT_LEFT_OUT);

/**
 * ROLE-SCOPE-001 (supabase/reserved/0509): the tables a guest does not read.
 * The export applies it in code so a guest's file never depends on whether
 * the migration has been applied yet.
 */
export const GUEST_WITHHELD_TABLES: ReadonlySet<string> = new Set([
  'member_locations', 'location_events', 'safety_check_ins', 'driving_trips', 'family_places', 'home_locations',
  'allowance_rules', 'babysitter_payments', 'billing_customers', 'bills', 'budgets',
  'child_wallets', 'family_wallets', 'financial_accounts',
  'expense_splits', 'expense_split_shares',
  'gift_payments', 'pay_handles', 'invest_holdings', 'invest_orders',
  'loyalty_accounts', 'loyalty_transactions',
  'money_timeline_insights', 'savings_goals', 'subscriptions_tracked', 'transactions', 'utility_bills',
  'stripe_authorizations', 'stripe_cardholders', 'stripe_connected_accounts', 'stripe_financial_accounts', 'stripe_issuing_cards',
  'wallet_audit_logs', 'wallet_buckets', 'wallet_cards', 'wallet_goals', 'wallet_passes', 'wallet_rewards', 'wallet_rules', 'wallet_transactions',
  'medications', 'medication_schedules', 'medication_doses', 'health_providers',
  'insurance_policies', 'family_insurance_policies', 'auto_insurance_policies',
  'care_log', 'behavior_logs', 'vacation_medical_information',
  'guardian_communications', 'guardian_audit_log', 'guardian_contacts', 'guardian_escalations',
  'guardian_member_profiles', 'guardian_routing_rules', 'guardian_screening_sessions', 'guardian_suggestions',
  'family_inbox_messages',
]);

/**
 * Whether a column holds a secret by its name: a token, password, passcode,
 * PIN, key, hash, salt, signature, encrypted value or provider session id.
 * Matched on whole underscore-separated words, so `is_pinned`,
 * `idempotency_key` and `token_count`-free names survive while
 * `access_token_enc`, `token_hash`, `phone_number_sid` and `secret` do not.
 */
const SECRET_WORDS = new Set([
  'token', 'tokens', 'secret', 'secrets', 'password', 'passcode', 'passphrase', 'pin', 'apikey', 'hash', 'salt',
  'enc', 'encrypted', 'ciphertext', 'iv', 'nonce', 'otp', 'credential', 'credentials', 'signature', 'cookie', 'sid',
]);
const SECRET_PHRASES = ['api_key', 'private_key', 'auth_code', 'access_code', 'recovery_code'];

export function isSecretColumn(column: string): boolean {
  const name = column.toLowerCase();
  if (SECRET_PHRASES.some((phrase) => name === phrase || name.startsWith(`${phrase}_`) || name.endsWith(`_${phrase}`) || name.includes(`_${phrase}_`))) return true;
  return name.split('_').some((word) => SECRET_WORDS.has(word));
}

/** Every table an area reads, in file order. */
export function areaTables(): string[] {
  return EXPORT_AREAS.flatMap((area) => area.tables.map((t) => t.table));
}
