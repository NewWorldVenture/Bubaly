# Competitor feature map

What nine family apps offer, where Bubaly already covers it in code, and how
Bubaly should do the rest — bot first: the family tells its Chief of Staff or
their own bot, and the bot does the work, rather than the family filling in a
screen.

Researched 18 December 2026 from each product's own public pages, its App
Store listing and press coverage. No accounts were opened and nothing behind a
sign-in was read. Every description is in our own words. Where a public page
did not say something clearly, the row says **unconfirmed**. Prices are what
those pages showed on that day and change often; they are here only so the map
reads in context, not as a pricing input.

Status: **yes** — Bubaly has it in code today; **partial** — some of it, or it
exists but is not yet hooked up (a demo phone provider, a manual list where the
competitor automates); **no** — nothing yet. "Open PR" means a draft pull
request in this repository already covers the gap.

## The nine, in a line each

| Product | Shape | What it leads with |
| --- | --- | --- |
| Cozi | Phone and web app; free with ads, two paid tiers | Shared colour-coded calendar, shopping and to-do lists, recipe box; AI import of schedules and meal planning on the top tier |
| Ohai | Phone app plus text and email to an assistant | Send it a text, email, screenshot or voice note and it becomes events, tasks and reminders; morning summary; Instacart hand-off |
| Nori (SuperNori) | Wall screen plus phone and web app; free base, paid agent | An agent that plans meals, sends lists to grocery apps, places phone calls, has its own email and browser, keeps a family document library, controls lights and thermostats |
| Skylight | Wall calendar and frame plus phone app; paid Plus tier | Calendar on a screen, chore chart with stars, meal planning, photo screensaver; AI import from email, photos and PDFs |
| Hearth | Large wall display plus companion app; paid membership for the AI helper | Kid routines with streaks, chores and stars, meals by person, lists, profiles with emergency info; AI helper that asks before adding |
| FamilyWall | Phone and web app; free with a premium tier | Calendar, lists, recipes, messaging, photo gallery and contact directory free; budget, documents, timetables, location with arrival alerts, audio and video messages on premium |
| TimeTree | Phone and web app; free with ads, premium | Several shared calendars per person, a comment thread on each event, memos and to-dos, shared albums per group |
| OurHome | Phone app | Chores with points (and point deductions), rewards to claim, grocery and household-needs lists. **Unconfirmed** whether it is still actively developed — the newest public review we found is from 2021 |
| Maple | Phone app; paid tiers | An assistant that plans meals, builds grocery lists, sorts schedules and summarises school email; a family inbox that turns mail into tasks; chore tracker |

## Feature by feature

Paths are relative to the repository root. `D/` stands for
`app/(app)/dashboard/`.

### Calendar and getting events in

| Feature | Who has it | Bubaly code | Status | Bot-first, better |
| --- | --- | --- | --- | --- |
| Shared calendar, colour per person, day/week/month | All nine | `D/calendar/page.tsx`, `components/modules/calendar-module.tsx`, `lib/services/calendar` | yes | Already bot-reachable through the assistant's calendar tools (`lib/ai/tools/calendar.ts`). |
| Two-way sync with Google, Outlook, Apple | Cozi, Ohai, Skylight (Plus), Hearth, FamilyWall (premium), TimeTree | `lib/sync/providers/google.ts`, `microsoft.ts`, `apple.ts`; `D/sync/accounts/[provider]/page.tsx`; `app/api/google/calendar/*` | yes | Open PR #1240 links several personal and work accounts per person, read-only. Better: the member's bot watches every linked calendar and only asks when something clashes. |
| Subscribe to a school or sports calendar by link | Cozi, Hearth, FamilyWall (premium), Skylight | `D/sync/feeds/actions.ts`, `app/api/calendar/sync/route.ts` | yes | Open PR #1260 (school calendar finder): the family names the school, the bot finds and adds the calendars. Nobody else finds the feed for you. |
| Publish the family calendar out to other apps | Cozi | `app/api/sync/feeds/[token]/route.ts` | yes | — |
| Forward an email, PDF or flyer photo → events | Cozi (top tier), Ohai, Nori, Skylight (Plus), Hearth (membership), Maple | Flyer and document reading in `app/api/ai/flyer/route.ts`, `components/modules/scan-module.tsx`; family address inbound mail in `app/api/contact-center/email/route.ts` | partial | Open PRs #1252 (one-tap photo capture), #1262 (deliver mail sent to family bubaly.com addresses), #1224 (each member's bot gets its own address and number). Better: a member forwards to *their own* bot's address, so the event lands on the right person without asking whose it is. |
| AI asks before adding what it read | Hearth | Approvals in `lib/services/approvals`, `D/approvals-actions.ts` | yes | Open PR #1257 ranks approval by how reversible the step is, so trivial adds do not nag. |
| Several separate calendars per person (work, club, family) | TimeTree | One family calendar with per-member filters (`calendar-module.tsx`) | partial | Open PR #1244 (linked families) covers the cross-household case. Remaining gap below. |
| Comment thread on an event | TimeTree | — | no | See further gaps. |
| Calendar search | Cozi (paid) | `D/search/page.tsx`, `lib/services/search` | yes | Ask the bot "when is the dentist" — already works through the assistant. |
| Several reminders per event; change alerts | Cozi (paid), Ohai, TimeTree | `lib/services/reminders`, `app/api/cron/notifications/route.ts`, `lib/server/push.ts` | yes | Open PR #1229 (per-person briefings) folds changes into each member's morning note instead of one alert per edit. |
| Recurring and alternating weekly timetables | FamilyWall (premium) | `D/timetable/page.tsx`, `components/modules/timetable-module.tsx` | yes | — |
| Birthdays and celebrations | Cozi (paid) | `D/celebrations/page.tsx`, `components/modules/celebrations-module.tsx` | yes | The bot proposes the gift and the card a week out (`D/wishlists`). |

### Lists, chores and rewards

| Feature | Who has it | Bubaly code | Status | Bot-first, better |
| --- | --- | --- | --- | --- |
| Shared grocery and shopping lists, offline | Cozi, FamilyWall, Hearth, OurHome, Skylight, Ohai, Maple | `D/grocery/page.tsx`, `lib/services/groceries`, `app/offline/page.tsx` | yes | — |
| Send the list to Instacart | Ohai, Nori | Store search links in `lib/grocery/retailers.ts` | partial | Open PR #1258 sends the whole list as one Instacart shopping-list page. |
| Agent buys the groceries, with approval | Nori | Purchase approvals in `lib/services/purchases`, `D/assistant/purchases/[approvalId]/page.tsx`, `lib/ai/tools/purchases.ts` | partial | Keep the parent's tap as the only way money moves; the bot prepares the cart and the receipt. |
| To-do lists with assignment and priority | All nine | `D/todos/page.tsx`, `lib/services/tasks` | yes | — |
| Chores per person, repeating, check-off | Cozi, Hearth, Skylight (Plus), OurHome, Maple | `D/chores/page.tsx`, `lib/chores/logic.ts`, `lib/chores/server.ts` | yes | Photo proof of a done chore already exists (`lib/chores/proof-submit.ts`). |
| Stars or points, rewards to redeem | Hearth, Skylight (Plus), OurHome | `D/rewards/page.tsx`, `components/modules/rewards-module.tsx` | yes | — |
| Points taken away for behaviour | OurHome | `D/behavior/page.tsx` | partial | Bubaly logs behaviour but does not subtract points; we think that is the right default — see open questions. |
| Kid routines with steps, icons and streaks | Hearth | `components/modules/routines-panel.tsx`, streaks in `lib/chores/logic.ts` | partial | Routine steps exist inside the calendar module; there is no picture-led kid view of a routine. The kid's own bot (open PR #1237) can walk them through it out loud. |
| Kids add requests to a list | Hearth | Kids area `app/(app)/kids/page.tsx` | partial | **Unconfirmed** that kids can add to the shared grocery list from their view; worth checking. |
| Wish lists | FamilyWall | `D/wishlists/page.tsx` | yes | — |
| Household-needs list with urgency | OurHome | `D/inventory/page.tsx`, `lib/services/inventory` | yes | — |

### Meals

| Feature | Who has it | Bubaly code | Status | Bot-first, better |
| --- | --- | --- | --- | --- |
| Recipe box, recipe to list | Cozi, FamilyWall | `D/recipes/page.tsx`, `lib/services/meals/index.ts` (`createRecipe`, `listRecipes`) | yes | — |
| Import a recipe from a web page | FamilyWall | Recipes keep a source link (`source_url` in `lib/services/meals/index.ts`) | partial | **Unconfirmed** that Bubaly reads the recipe from the page; the bot should, from a pasted link. |
| Weekly meal plan | Cozi, Skylight, Hearth, FamilyWall (premium), Nori, Ohai, Maple | `D/meals/page.tsx`, `lib/meals/planner.ts`, `lib/meals/week.ts` | yes | — |
| AI meal plan from size, budget and allergies | Cozi (top tier), Skylight (Plus), Nori, Ohai, Maple | `app/api/ai/meals/plan/route.ts`, `lib/meals/planner-inputs.ts`, `app/api/ai/pantry-chef/route.ts` | yes | Plan around the calendar — a late practice night gets a fifteen-minute meal (`lib/meals/week-context.ts`). |
| AI recipe creator | Cozi (top tier), Skylight (Plus) | `D/recipes/discover/actions.ts` | yes | — |
| Meals assigned to a person (who cooks) | Hearth | Meal slots in `lib/services/meals/index.ts` | **unconfirmed** | Check whether a slot names a cook; if not, the bot can ask on the week's plan. |

### Messages, people and documents

| Feature | Who has it | Bubaly code | Status | Bot-first, better |
| --- | --- | --- | --- | --- |
| Family messaging | FamilyWall, TimeTree (per event) | `D/messages/page.tsx`, `components/modules/messages-module.tsx` | yes | Open PR #1253: each member's bot listens in the family chat and acts for its own member. |
| Audio and video messages | FamilyWall (premium) | Voice notes are transcribed (`lib/ai/voice.ts`, `lib/voice/mic-flow.ts`); **unconfirmed** that a voice message is kept and played back in the chat | partial | — |
| Assistant you text or email | Ohai, Nori, Maple | Family address inbound mail (`app/api/contact-center/email/route.ts`), SMS (`app/api/contact-center/sms/route.ts`), WhatsApp (`app/api/guardian/inbound/whatsapp/route.ts`), in-app chat (`app/api/ai/chat`) | partial | Open PRs #1224 (an address and number per member's bot) and #1262 (mail delivery). Phone numbers are demo until a provider is chosen. |
| Agent places phone calls | Nori (add-on) | Call briefs and review in `lib/concierge-calls/brief.ts`, `D/concierge-calls/actions.ts` | partial | No live phone provider yet. Open PR #1245 screens incoming calls, texts and email per member, with parent hand-off. |
| Agent has its own web browser | Nori (add-on) | — | no | Not planned on free services; listed below. |
| Contact directory (sitter, grandparents) | FamilyWall | `D/contacts/page.tsx`, `components/modules/contacts-module.tsx` | yes | — |
| Family documents in folders | FamilyWall (premium), Nori | `D/documents/page.tsx`, `lib/services/documents`, `D/paperwork`, `D/binder` | yes | — |
| Pull key facts out of email | Ohai, Nori, Maple | `D/inbox/page.tsx`, `lib/contact-center/inbound-mail.ts` | partial | Open PR #1240 (read-only Google and Microsoft linking) widens what the bots can read, with consent. |
| Shared photo gallery; photos on events | FamilyWall, TimeTree, Skylight | `D/photos/page.tsx`, `components/modules/photos-module.tsx` | yes | — |
| Notes and memos without a date | TimeTree, Maple | `D/notes/page.tsx` | yes | — |
| Edit or delete what the AI remembers | Ohai | `components/settings/ai-memory.tsx`, `D/memories/page.tsx` | yes | Open PR #1228 scopes memory per member, with consent. |
| Profiles with emergency info (allergies) | Hearth | `D/family-emergency/page.tsx`, `D/medical/page.tsx` | yes | — |
| Take everything with you when you leave | Not checked for the nine (their export terms sit behind sign-in or in help pages we did not read) | `lib/privacy/export.ts`, `lib/privacy/export-areas.ts` — this PR | yes | — |

### Sharing beyond the household

| Feature | Who has it | Bubaly code | Status | Bot-first, better |
| --- | --- | --- | --- | --- |
| Share with caregivers outside the home | Hearth, Ohai | `D/family-access/page.tsx`, `D/grandparent-portal/page.tsx` | yes | Open PRs #1256 (helpers for a set time) and #1238 (guest passes for new families). |
| Circles across households (co-parents, grandparents) | Ohai | — | no | Open PR #1244: linked families whose Chiefs of Staff plan together, consent only. |
| Up to 12 members on one account | Cozi | Family members in `app/(app)/family`; **unconfirmed** whether Bubaly caps the count | yes | — |

### Screens and devices

| Feature | Who has it | Bubaly code | Status | Bot-first, better |
| --- | --- | --- | --- | --- |
| Wall or kitchen display mode | Skylight, Hearth, Nori (all sell hardware) | `app/(app)/display/page.tsx`, `lib/display/tiles.ts`, `lib/display/ambient.ts`, `lib/display/wake-lock.ts` | yes | Runs on any tablet the family already owns — no device to buy. |
| Photo screensaver when idle | Skylight (Plus) | `lib/display/imagery.ts` | **unconfirmed** | Check that idle mode cycles family photos, not stock imagery. |
| Privacy wallpaper, bedtime dim | Hearth | — | no | Small; listed below. |
| Weather on the screen | Hearth | `D/weather/page.tsx`, `components/modules/weather-module.tsx` | yes | — |
| Voice input | TimeTree, Nori, Ohai | `D/voice/page.tsx`, `lib/hooks/use-voice.ts` | yes | — |
| Smart home control (lights, thermostat) | Nori | Device list only (`components/modules/devices-module.tsx`, table `smart_devices`) | partial | Bubaly records devices but does not switch them; listed below. |
| Character themes for kids | Skylight (licensed characters) | — | no | Not worth licensing; kid's bot persona (open PR #1237) does the same job. |

### Getting started and leaving

| Feature | Who has it | Bubaly code | Status | Bot-first, better |
| --- | --- | --- | --- | --- |
| Try before signing up | Not seen on the nine's public pages | — | open PR | #1235 (try Bubaly before signing up), #1234 (keep the preview after signup). |
| Switch from another app | (none of the nine offers an importer on its public pages) | `D/migrate/page.tsx` | partial | Open PR #1263: switch from any family app — guided steps, paste anything, keep in sync. |
| Fast setup | Hearth, Skylight (device-led) | `app/onboarding` | partial | Open PR #1259: one or two taps, with "finish later" everywhere. |
| Plain, single price | Most have a free tier plus one or two paid tiers | `app/(marketing)/pricing` | open PR | #1233 (clearer pricing). |
| Morning summary | Ohai | `D/briefing/page.tsx`, `lib/briefing/build.ts` | yes | Open PR #1229: one briefing per person, from stored data. |

## Further gaps nobody is building yet

None of these is covered by an open PR or a helper in flight as of this
writing.

1. **A comment thread on each event** (TimeTree). Bot-first: the event's thread
   is where a member's bot posts "I can't drive Thursday" and the other bots
   pick it up — no separate chat to search.
2. **A picture-led kid routine view with streaks** (Hearth). Routine steps exist
   in `components/modules/routines-panel.tsx`; a kid-sized, icon-first view, and
   the kid's bot reading the next step aloud, would close it.
3. **Several calendars per person** (TimeTree) — a member's work or club
   calendar kept apart from the family one, with the bot deciding what crosses
   over.
4. **Real smart-home control** (Nori). Today `smart_devices` is a list. A free
   route exists for families who already run a home hub with a local API;
   nothing should ship that needs a paid service.
5. **Recipe import from a pasted web link** (FamilyWall) — the bot reads the
   page and fills the recipe; **unconfirmed** whether part of this exists.
6. **Display privacy wallpaper and bedtime dim** (Hearth) for
   `app/(app)/display`.
7. **Playable voice and video messages in the family chat** (FamilyWall
   premium), if they are not already kept — **unconfirmed**.
8. **Agent web browsing on the family's behalf** (Nori) — left out on purpose
   for now: it needs a paid browser service and careful consent rules.

## Sources

Public pages read on 18 December 2026:

- Cozi — feature overview: https://cozi.com/feature-overview
- Ohai — how it works: https://www.ohai.ai/how-it-works/
- Nori — TechCrunch launch coverage, 8 December 2026: https://techcrunch.com/2026/12/08/nori-launches-an-ai-agent-to-help-families-manage-their-everyday-lives/
- Skylight — Calendar Plus page: https://myskylight.com/products/calendar-skylight-plus ; T3 on the Sidekick assistant: https://t3.com/home-living/smart-home/skylight-adds-an-ai-sidekick-to-its-smart-calendars-and-it-can-plan-your-weekly-meals
- Hearth — features page: https://www.hearthdisplay.com/pages/features
- FamilyWall — App Store listing: https://apps.apple.com/app/id496889629 ; premium help article: https://support.familywall.com/en/support/solutions/articles/47001239196-what-is-included-in-familywall-premium-
- TimeTree — App Store listing: https://apps.apple.com/app/952578473
- OurHome — parent review, April 2021: https://www.littledayout.com/parent-review-ourhome-app-for-home-organisation-and-behaviour-management/
- Maple — App Store listing: https://apps.apple.com/us/app/-/id1551070188
- Category context — Fast Company on family "chief of staff" apps: https://fastcompany.com/91599193/ai-wants-to-become-your-familys-chief-of-staff-should-you-let-it
