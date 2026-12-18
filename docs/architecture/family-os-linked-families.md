# Linked families: Chiefs of Staff that plan together

Phase 2 of the family OS (see `family-os-bubaly-bot.md`). One family's Chief of
Staff works with another family's Chief of Staff, so a birthday party gets a
date, invitations, RSVPs, a potluck, a wish list and carpools without a round
of emails and calls. The same wire carries one narrow health fact, a daily
"did Dad take his medicine?", only when the person it is about turns it on.

Code: `lib/family-os/kin/`. Tables: `supabase/migrations/20261218190000_linked_families_plan_together.sql`.
Demo: `lib/family-os/kin/demo.ts` (three made-up families).

## Rules

1. **Only Chiefs of Staff talk across families.** A member bot never talks to
   another family, and never talks to another bot (the §2a hub rule). Each
   Chief of Staff asks its own members' bots and answers for its family.
2. **Linking takes a yes from both families.** A parent or adult makes a
   one-time code (`BUB-XXXX-XXXX-XXXX`, 7 days, stored only as a hash) and
   passes it on however they like. A parent or adult of the other family enters
   it. There is no directory and no search: nobody can find a family that did
   not give them a code. Limits: 5 open codes, 25 linked families.
3. **Each side sets what it shares, on its own side** (`KinGrant`):
   - `availability`: answers "which of these times work?" with works /
     doesn't work / unknown per time. Never titles, never who is busy, never why.
   - `invites`: accepts invitations.
   - `attendee_names`: an RSVP carries first names; without it, head counts only.
   - `autoAnswerAvailability`: answer date polls without asking a parent first.
4. **Either side can end the link, or block it**, at any time. Ending it ends
   every medicine check-in permission that rode on it.
5. **Each family writes only its own calendar.** The host's Chief of Staff
   puts the party on the host calendar; a guest family's Chief of Staff puts it
   on the guest calendar when that family's parent says yes.
6. **Everything that arrives is untrusted input.** Messages are parsed into a
   closed set of shapes (`protocol.ts`), text is length-capped and stripped of
   control and bidi characters, and anything else is dropped. Rate limits:
   200 messages and 20 polls or invitations per link per day; 12 medicine
   checks per person per day.

## The party, step by step

| Step | Who decides | What crosses |
|---|---|---|
| Find times the host family is free | Bubaly, from the host members' bots (busy time only) | nothing |
| Send the date poll | a host parent | title, candidate times, who it's for |
| Answer the poll | the guest family's Bubaly if allowed, otherwise a guest parent | works / doesn't / unknown per time |
| Lock the time | a host parent (Bubaly recommends the time that works for the most families) | the invitation, the potluck and wish lists |
| RSVP | a guest parent, for their own family only | yes/no/maybe, counts, names if allowed, a note, carpool seats and a rough area |
| Claim a dish or a gift | a guest parent | which item. The host sees who brings each dish, never who brings which gift |
| Carpools | a host parent asks Bubaly to match | "you could drive 2 from another family", no addresses |
| Reminders | the scheduler, 3 days and 1 day before | title and time |
| Cancel | a host parent | "cancelled" and a note |

Families not on Bubaly get a private invite link (`outside.ts`): a host parent
approves each one before it goes, the link works until a day after the party,
and the RSVP page shows only the party, never the family's other data.

## Medicine check-in

Asked for by Daniel: check with his dad's Chief of Staff that his dad took his
medicine, shared automatically only if authorized.

1. The asker requests access. Only their first name and what they call the
   person ("Dad") cross. The other family's adults are told.
2. **The person themselves turns it on**, for that one asker (a parent
   decides for a child or teen). Default off. A second asker from the same
   family has to be approved separately.
3. The asker checks. The answer is one of `taken`, `not_yet`, `unknown`, or
   `not_shared` when there is no permission. Never the medicine, the dose, the
   time, the condition or any other record.
4. Every check is logged where the person and their family's adults can see
   it. The person can turn it off at any time, from their access map too.

The yes/no comes from a `CareSource` (the person's own medicine log). Until a
log is connected, the honest answer is `unknown`.

## On the access map

`access.ts` is an access-map provider (contract from the member-management
work, `lib/access-map/types.ts`). On the extended ring it shows linked families
(parents change what's shared or end the link) and medicine permissions (the
person who gave one ends it; the person given one sees it, read-only). It joins
`ACCESS_PROVIDERS` once a Supabase-backed kin store is wired.

## What's left

- A Supabase adapter for `KinStore` (gift claims go to their own table; the
  "who did it" columns are nullable), and the screens and chat commands on top.
- A queue between the two halves of `network.ts` when families live on
  different servers. Today delivery is in-process.
- Removing a guest's calendar entry when the host cancels: the family OS store
  has no delete yet, so the guest family is told and removes it themselves.
- Compare-and-set on saving a shared event, for two answers landing at once.
