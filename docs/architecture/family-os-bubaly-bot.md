# Bubaly Family OS on Bubaly_Bot: architecture and roadmap

Status: proposal, December 2026. Source: the Bubaly Bot product spec ("AI Family Operating System"), with one owner decision applied throughout: **everything the spec assigns to Grok runs on Bubaly_Bot instead**. Free services only until there are paying families.

## 1. Decisions

| Spec says | We do | Why |
|---|---|---|
| Grok (xAI) powers every bot | **Bubaly_Bot's runtime is the engine.** The Chief of Staff and every member bot are Bubaly_Bot bots. The model behind them is whatever model connection the runtime is configured with (OpenRouter by default), set once on the runtime, keys server-side only. | Owner decision. Bubaly_Bot already has bots with memory, routines, delegation, group chats, voice, and per-bot email. One engine, not a second AI stack. |
| One shared model service layer | `lib/family-os/engine.ts` is the only place family code asks a model anything. It returns structured answers that are validated as untrusted input. A mock engine runs when the runtime is not configured, in tests and in the demo. | Spec §8 and §19 (no fake success). |
| Prisma + Postgres | **Keep Supabase Postgres** for family data, with RLS. Bubaly_Bot keeps its own Prisma database for runtime state. | 445 tables, ~1,000 families and RLS helpers already live on Supabase. A rewrite buys nothing. |
| Clerk auth | **Keep Supabase Auth.** Bubaly_Bot trusts bubaly.com through the signed bridge, not a second login. | Same. |
| Temporal | **Postgres-backed workflows**: workflow and approval rows with states, compare-and-set transitions, idempotency keys, and the existing cron dispatcher for expiry and retries. Bubaly_Bot's own jobs use its Postgres claims and leases. | Free, already operated, enough at this scale. Revisit past tens of thousands of active families. |
| Redis queues | Not added. | Same reason. |
| Resend email | Outbound: Resend free tier (100 a day, 3,000 a month) when real sending is switched on. Inbound: a free routing provider forwarding to the existing contact-center webhook. | Free. Details owned by the real-families work. |
| Twilio phone and SMS | Provider-neutral phone layer, **demo mode** until Daniel approves a paid number provider. bubaly.com already has Twilio code paths. | No legal SMS provider is free; numbers cost about $0.50 to $1.15 a month each. |
| S3 storage | Supabase Storage. | Already used. |
| React Native / Expo | `mobile/` (Expo) already exists, plus the Capacitor shell. | Already built. |
| Vercel for web | Vercel (bubaly.com). Bubaly_Bot runtime on Oracle Cloud's free tier. | Free. |
| family@smith.bubaly.ai | **bubaly.com** (owner decision). Proposed: `family@smith.bubaly.com` for the Chief of Staff and `sarah@smith.bubaly.com` for each member bot. | See §4. |

## 2. System map

```
          Family members (web, iPhone, Android)
                         │  Supabase Auth session
                         ▼
  bubaly.com (Next.js on Vercel)                 ── system of record for the family
  ├─ families, members, roles, guardian controls (Supabase + RLS)
  ├─ calendars, tasks, approvals, trust engine, audit logs
  ├─ contact center: family address, inbox, SMS/voice webhooks
  ├─ dashboard, onboarding, admin
  └─ lib/family-os: Chief of Staff workflows, policy, engine port
                         │  signed bridge (Ed25519 assertions, pinned policy hash)
                         ▼
  Bubaly_Bot runtime (Oracle free VM)            ── the engine
  ├─ one bot per member ("Sarah's Bubaly") + one family Chief of Staff bot
  ├─ memory, routines, delegation between bots, voice
  ├─ per-bot email address, messaging identities
  └─ model connection (any provider, keys server-side)
```

Rules that keep this safe:

- **bubaly.com decides, Bubaly_Bot proposes.** Every write to family data goes through bubaly.com's permission check (`lib/trust/engine.ts`) and approval flow. The runtime never writes Supabase directly.
- **Member bots share busy time, not details.** The Chief of Staff asks each member's bot when its owner is busy and gets start and end times only, and only if the member agreed. Spec §9 is enforced in code (`memberBotFreeBusy`).
- **Inbound email, SMS and pages are data, never instructions.** Engine answers are validated before anything acts on them (`parseFamilyIntent`).
- **Nothing is reported done until the store confirms it**, and demo or mock actions say so in their own words.

## 2a. Who talks to whom (Daniel's diagram, December 18)

Daniel drew the family as a hub. The Chief of Staff is the only bot that talks to other bots, to the parents as a group, and to the outside world. Every person has their own bot, and the people talk to each other directly.

| From | To | What travels | Allowed |
|---|---|---|---|
| A family member | Their own bot | Requests, questions, their private conversation | Yes, every member, children included |
| A member's bot | The Chief of Staff | The member's requests, free and busy times, results of work it was given | Yes (report up) |
| The Chief of Staff | A member's bot | Work to do, questions for its owner, notices to pass on | Yes (send down) |
| The Chief of Staff | Mom and Dad (the managers) | Approvals, summaries, escalations | Yes, both ways |
| Outside people | The Chief of Staff | Email or phone to the family address or number | Yes, inbound only to the Chief of Staff |
| Family members | Each other | Ordinary in-app family messages | Yes, no bot in between |
| A member's bot | Another member's bot | Anything | **No.** Bots coordinate only through the Chief of Staff |
| Outside people | A member's bot | Email or phone to that member's own address or number | Yes (owner decision, December 18). It reaches that member's bot only, never another member's |
| The Chief of Staff | The outside world | Anything sent in the family's name | From the family address or number, with a manager's approval unless a narrow standing rule covers it |
| A member's bot | The outside world | Anything sent in that member's own name | From the member's own address or number, with that member's approval (a manager's for a child) unless a narrow standing rule covers it |

What this changes in the plan:

- **Requests reach the Chief of Staff through the member's bot.** "Schedule a family dinner" from a child goes child → the child's bot → Chief of Staff, and the answer comes back the same way. Phase 1 hands the request straight to the Chief of Staff; phase 2 adds the bot hop and records it on the workflow.
- **The Chief of Staff gives work to bots and collects reports.** Free and busy times already work this way (`memberBotFreeBusy`). Phase 2 makes it a general message path: one table of family OS messages whose rows must have the Chief of Staff on one side, so a bot-to-bot message cannot be stored. Bubaly_Bot's own "delegation between bots" stays off for family bots except to and from the Chief of Staff.
- **Children get bots too.** Every child in the diagram has a bot. Bubaly_Bot provisions bots only for adult accounts today, so teen and child bots come from bubaly.com, start at the lowest permission level (observe or recommend), and stay inside guardian controls.
- **Notices go out through each member's bot,** not straight from the Chief of Staff to the person.
- **Specialist agents work for the Chief of Staff.** A member's bot asks the Chief of Staff, which picks the specialist. Member bots do not call specialists directly.
- **Two kinds of outside address.** The family address and number reach the Chief of Staff, which routes each matter to the right member's bot. Each member's bot also has its own address and number (owner decision, December 18) for that member's own contacts. A matter that needs the family (a shared event, a cost, another member) goes up to the Chief of Staff; the member's bot never forwards it sideways to another bot.

Daniel confirmed on December 18 that each member's bot keeps its own email address and phone number alongside the family's. The real-families work provisions them (draft PR #1224).

## 3. Spec against what exists

Status: **done** (works as the spec asks), **partial**, **missing**.

| Spec area | Status | Where it lives today, and the gap |
|---|---|---|
| §1 Chief of Staff | partial | Concierge, assistant tools (18, including create event and find free time), daily briefings. No family-level bot in the runtime yet. The family dinner workflow is in `lib/family-os` (this work). |
| §2 Digital twin per member | partial | Bubaly_Bot provisions one personal bot per confirmed adult account (integration branch, signup trigger applied in production). No bots for teens or children, no per-member permission level yet. |
| §3 Twin email, phone, SMS, voice | partial | Family address `<name>@bubaly.com`, inbox, SMS and voice webhooks exist on bubaly.com. Bubaly_Bot has one email address per bot and outbound phone lines. bubaly.com's mail only forwards today, so inbound webhooks get nothing. Per-member addresses and numbers are missing. |
| §4 Ten specialist agents | partial | Domain modules exist on bubaly.com for school, health and medications, finance and wallet, trips and vacations, home, groceries, rides, celebrations and memories. They are features, not yet bots the Chief of Staff can delegate to. |
| §5 Orchestration, durable workflows | partial | Trust engine with policies, grants, delegations; approval requests with expiry; concierge plan execution with idempotency. The family OS workflow records (states, steps, audit) are new here and in memory only. |
| §6 Routing family vs personal mail | partial | Contact-center routing by local part. Needs per-member identities and the private-content rule. |
| §7 Dashboard | partial | 160 dashboard routes, home, approvals, calendar. No Bot Center view of the Chief of Staff, member bots and active workflows. |
| §8 Model layer | partial | bubaly.com calls OpenAI directly for its existing assistant. The family OS goes through the engine port to Bubaly_Bot instead. Migrating the older assistant is phase 2. |
| §9 Memory | partial | Bubaly_Bot memory per bot; bubaly.com has memories and preferences tables. No shared family memory scoped by member and agent yet, no consent UI for what a bot keeps. |
| §10 Security | partial | RLS everywhere, roles including guardian and child, audit logs, webhook signature checks, prompt-injection fences. The spec's five permission levels are mapped onto the trust engine in `lib/family-os/types.ts`; per-bot levels are not stored yet. |
| §12 Schema | partial | Most entities exist under other names (families, family_members, calendar_events, approval_requests, trust_audit_logs, family_contact_channels). Missing: member bots, communication identities per member, workflows and steps. |
| §13 Onboarding | partial | Onboarding flow and Bot Studio exist. Steps for identities and twins are missing. |
| §14 Briefings | done | Morning briefings from stored data. Needs member-scoped visibility checks. |
| §15 Admin controls | partial | Trust settings, pause controls for some features. Pause or revoke per bot is missing. |
| §16 Mock providers and tests | partial | Thousands of tests on bubaly.com; the family OS slice adds its own mock engine and store. |
| §18 First working demo | **done (mock)** | `lib/family-os` + `tests/family-os-dinner-demo.test.ts`. See §5. |

## 4. Addresses on bubaly.com

Proposal: `family@<family>.bubaly.com` reaches the Chief of Staff and `<first name>@<family>.bubaly.com` reaches that member's bot (both confirmed by Daniel; the real-families work in draft PR #1224 owns the final form). It reads well, keeps each family in its own namespace, and cannot collide with company addresses on bubaly.com itself.

It needs mail for every family subdomain to arrive at one webhook. Before it ships, check that the chosen free mail routing provider accepts mail for wildcard subdomains of bubaly.com; if it does not, fall back to a flat form under bubaly.com (for example `smith@bubaly.com` for the family, which already exists, and `smith.sarah@bubaly.com` for a member) and reserve the family name as a prefix. Either way an address shows as active only after the provider confirms it (spec §13). The real-families work owns provisioning and routing; `lib/family-os/demo.ts` only builds display strings marked `demo`.

## 5. First working demonstration (phase 0, this work)

`lib/family-os/` adds, on top of existing code:

- `engine.ts`: the engine port, a mock engine, and strict validation of its answers.
- `policy.ts`: requester checks and the Chief of Staff's checkpoint, both through the household trust engine. One standing household policy says Bubaly proposes family-wide events and a person approves them.
- `chief-of-staff.ts`: the workflow. It reuses `findFreeSlots` from `lib/calendar/scheduling.ts`.
- `store.ts`: a storage port that checks the family on every read and write, and an in-memory adapter.
- `demo.ts`: the Smith family (Bubaly, John's and Sarah's bots, a family inbox and two personal inboxes, all marked demo) and `runFamilyDinnerDemo()`.

"Bubaly, schedule a family dinner next Friday": Sarah asks; her request is checked; the engine reads it as dinner on Friday 25 December, 5 to 9 PM, 90 minutes; John's and Sarah's bots share busy time only; Bubaly offers 5:30 to 7:00 PM and 7:30 to 9:00 PM and asks which; John approves the first; Bubaly checks the time is still free, adds the event to the demo family calendar, records an in-app notice for both, and records the workflow and audit trail. Its messages say that no outside calendar changed and no email or text was sent.

Tests cover the full run, privacy of private events, a member who has not shared busy time, approving twice, declining, expiry, a time that became busy before approval, no free time, outsiders, children, a paused Chief of Staff, approvers, family isolation, the reading of "next Friday", and malformed engine answers.

## 6. Roadmap

Each phase ends with passing tests and a short written demo, as the spec asks.

1. **Foundation on real data.** Tables for member bots, communication identities (with provisioning state), workflows and workflow steps, all with `family_id` and RLS. A Supabase adapter for the `FamilyOsStore` port, reusing `calendar_events` and `approval_requests`. The dinner flow runs on a real family behind a per-family switch. Exit: the demo test suite passes against the Supabase adapter on a local database.
2. **Bubaly_Bot engine and the hub.** The message paths in §2a: requests through each member's bot, work sent down and reports sent up through one family OS message table that refuses bot-to-bot rows, notices delivered by each member's bot, and bots for teens and children. A family Chief of Staff bot in the runtime, a bridge operation for "interpret this family request", and the runtime engine adapter replacing the mock where configured. Move the older bubaly.com assistant from direct OpenAI calls onto the same engine over time. Exit: the same tests pass with the runtime engine stubbed at the bridge, and a probe shows a bot-to-bot message is refused.
3. **Communications.** Inbound mail routing for the family address into the contact center, where the Chief of Staff routes each matter to the right member's bot, and for each member's own address straight to that member's bot, outbound through the free email tier with drafting, approved sending and narrow pre-authorised automation kept distinct. Phone and SMS stay in demo mode until a paid provider is approved. Exit: an email to the family address about one member reaches that member's bot, and only theirs, and any reply waits for a manager's approval.
4. **Scheduling.** Google and Outlook calendars feeding member bots' busy time, conflict warnings, recurring events. Exit: the dinner flow works across a connected Google calendar.
5. **Specialist agents.** Turn the existing domain modules into delegable agents under the Chief of Staff, starting with Calendar, School and Shopping. Health and Finance keep their extra approval rules.
6. **Autonomous workflows.** Retries, expiry sweeps and escalation on the cron dispatcher, multi-step plans across agents. Exit: a vacation planning flow with an approval before any booking.
7. **Mobile.** Bot Center, approvals and the "Ask Bubaly" box in the Expo app.
8. **Hardening.** Data isolation tests across families, load tests, observability, a security checklist review.

## 7. What needs Daniel

- **Model key for Bubaly_Bot:** the runtime needs a model connection key (OpenRouter by default). Model usage is usually paid; Daniel enters the key himself.
- **Phone numbers:** a paid provider is needed for real numbers and texts. Until then every number shows as demo.
- **Mail for family subdomains:** confirm the free routing provider handles wildcard subdomains of bubaly.com, or choose the flat fallback in §4.
