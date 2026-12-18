# Call, text and email screening by each member's bot

Each family member has their own bot with its own phone number and email
address. The bot screens calls, texts and email the way an assistant would:
scams end, people the family knows get through, everything else becomes a
message, and anything a parent should handle for a teen or child goes to a
parent through the Chief of Staff.

This builds on Guardian (`lib/guardian/*`), which already answered calls to a
member's Guardian number, screened them with AI, detected scams, took voicemail,
screened texts and escalated emergencies.

## What a member chooses

**Known contacts reach me directly** (`guardian_member_profiles.known_contacts_reach_directly`, default on).

| | On (default) | Off |
| --- | --- | --- |
| Known contacts | Ring the phone / reach the inbox as usual | Screened by the bot first |
| Everyone else | Screened by the bot | Screened by the bot |
| Phone setup | Forward calls when busy, unanswered or unreachable | Forward every call |

Adults and caregivers set it for themselves (`guardian_set_my_known_contacts_preference`).
A parent sets it for teens and children, plus one teen-only control:
**Unknown callers may reach {teen}** (`teen_unknown_callers_may_connect`, default off).
Children never get unknown callers.

## Who a screened call, text or email reaches

`lib/guardian/handoff.ts` (`decideHandoff`) decides it, the same way for every
channel:

1. A scam ends. A teen's or child's scam attempt is reported to the parents.
2. An emergency is escalated to the parents (existing Guardian escalation).
3. A parent matter for a teen or child (medical, dental, school, billing, legal,
   government, safety, or the screening AI saying a parent is needed) goes to a
   parent: on a call, the bot dials the first parent with a phone and the
   Chief of Staff note says who is calling, about whom and why.
4. A child never gets an unknown caller: the bot keeps a message and the
   parents see it.
5. A teen gets an unknown caller only if a parent allowed it.
6. A call the member should take rings their phone, unless the call came from
   that phone (it forwards to the bot, or the bot's own ring came back
   unanswered). Ringing it again would loop the caller, so the bot keeps an
   urgent message and tells them now.
7. Everything else is a message, and a child's parents see it too.

## Setting up the phone

Phones can't hand a call to an app to answer, so the phone's own carrier
forwarding sends calls to the bot's number. Settings › Guardian shows the codes
as tap-to-dial links for the member's bot number (`lib/guardian/forwarding.ts`).

| Carrier | When busy | When unanswered | When unreachable | Every call | Undo |
| --- | --- | --- | --- | --- | --- |
| AT&T, Cricket, Consumer Cellular | `**67*N#` | `**61*N#` | `**62*N#` | `**21*N#` | `##67#` `##61#` `##62#` `##21#` |
| T-Mobile, Metro, Mint, Ultra | `**67*N#` | `**61*N#` | `**62*N#` | `**21*N#` | as above |
| Verizon | `*90N` | `*92N` | none | `*72N` | `*73` |
| Boost Mobile | none | none | none | `*72N` | `*73` |

`N` is the bot's 10-digit US number. Source: a published carrier code table
(support.800.com), checked December 2026. Carriers change these, so the
settings card tells people to test by calling from another phone.

### What phones allow

- **iPhone (calls):** no app may answer a call. Live Voicemail answers before
  forwarding, so it has to be off. Silence Unknown Callers sends unknown
  numbers to voicemail, which forwarding then sends to the bot. That needs a
  test on a real phone per carrier before we promise it.
- **Android (calls):** an app with the call screening role
  (`CallScreeningService`) can reject, silence or hide a call, but cannot
  answer it or hear it; only the default phone app can. A future Bubaly
  Android app can reject unknown callers so forwarding sends them to the bot
  straight away instead of after the rings.
- **iPhone (texts):** a Message Filter extension sees SMS and MMS from unknown
  senders only (not contacts, not iMessage). It can file them as junk or
  promotions, itself or by asking our server. It can't read contacts' texts,
  forward or reply.
- **Android (texts):** only the default SMS app can read every text. A
  screening app would have to become the default SMS app.
- **Texts and email to the bot's own number and address** are screened in
  full on our side, whatever the phone allows.

## Phone providers and costs (US, December 2026)

The product owner chose Twilio, with demo numbers for now. Nothing has been
bought. The Twilio hookup is built and stays off until the owner adds the keys
and turns purchases on: see
[TWILIO_SETUP_FOR_BOT_NUMBERS.md](TWILIO_SETUP_FOR_BOT_NUMBERS.md) for the
exact steps and the prices Guardian actually pays (speech recognition,
voices, recording, texts and texting registration).

| Option | Number | Calls | Notes |
| --- | --- | --- | --- |
| Twilio (what Guardian already uses) | $1.15/month | $0.0085/min in, $0.014/min out; ConversationRelay voice AI $0.07/min | $15 trial credit; Guardian's code already speaks its webhooks |
| Telnyx | $1.00/month | about $0.06/min all-in for voice AI | Cheapest per minute; would need an adapter |
| Vapi / Retell / Bland | own or provider number | about $0.08–0.12/min | Hosted voice agents; less control over the screening rules |

A family of four with 100 screened minutes per member per month costs roughly
$5 in numbers plus $10–35 in minutes on Twilio, depending on how much the AI
talks. Model calls are extra.

## Legal points

- **Recording consent.** About a dozen US states need everyone on a call to
  agree to recording. Every screening greeting and voicemail prompt now opens
  with "This call may be recorded and transcribed.", and a family's own
  greeting can't remove it.
- **Saying it's an AI.** The bot already says it is an AI assistant and never
  claims to be a person.
- **Calling and texting out.** Outbound robocalls and marketing texts fall
  under the TCPA. The bot only answers and calls family members back, so keep
  it that way.
- **Children's data.** Screening a child's calls stores their messages and
  callers' details. Keep it inside the family, and let parents see and delete
  it.

## Not done yet

- **Texts for teens.** A text to a member's bot now alerts only the right
  person, under the same rules as calls (`lib/guardian/sms-routing.ts`). One
  difference: a teen sees an unknown sender's text only when "unknown callers
  may reach me" is on; otherwise the parents are told.
- **Who can read a text's body.** Only notifications are routed. The stored
  text keeps its existing access rules.
- **Email.** `screenInboundEmail` is ready for the email-linking work to call
  once a member's mailbox is linked.
- **Model choice.** Guardian's screening calls Anthropic or OpenAI keys
  directly. Moving it to Bubaly_Bot's own engine is a separate change.
