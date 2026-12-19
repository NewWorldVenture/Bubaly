# Real phone numbers for each member's bot (Twilio)

Every family member has their own bot with its own phone number
(`guardian_member_profiles.guardian_phone`). Until the steps below are done,
those numbers are demo numbers typed in by hand, and the Guardian settings page
says so: "Bot numbers are demo numbers until Twilio is set up."

Once they are done, a parent opens **Guardian → Settings → Real phone numbers
for bots**, optionally types an area code, and presses **Get a real number**.
Bubaly buys a US local number on your Twilio account, points its calls at
`/api/guardian/inbound/voice` and its texts at `/api/guardian/inbound/sms`,
and saves it on that member's bot. **Release this number** gives it back.

Nothing in this document is done by the app or by Claude. Every step is yours,
because each one opens an account, accepts terms or starts spending money.

## How the app keeps spending under control

- **Two switches.** Twilio keys alone buy nothing. Purchases also need
  `GUARDIAN_BOT_NUMBER_PURCHASES=on` (exactly `on`). Releasing a number only
  needs the keys, so you can always stop spending.
- **One number per member**, and at most 8 bought numbers per family
  (change with `GUARDIAN_BOT_NUMBERS_PER_FAMILY`). Remember that it is your
  Twilio account paying for every family on the platform.
- **Only parents and adults** of the member's own family can buy or release.
- **No double purchases.** Every purchase is written to the Guardian audit log
  before it is made. If Twilio's answer is lost, the app asks Twilio whether
  the number now belongs to the account and keeps it instead of buying another,
  also on the parent's next click. A number that was bought but could not be
  saved is released straight away.
- **No accidental releases.** Only a number Bubaly bought for that member can be
  released. Your main `TWILIO_PHONE_NUMBER`, a family's Contact Center number
  and any number typed in by hand are never given back by this button. A number
  leaves the bot only after Twilio confirms it is gone.
- The number's label in the Twilio console is `Bubaly bot <first 8 characters
  of the member id>`, never a person's name.

## Steps, in order

### 1. Create the Twilio account

Sign up at twilio.com. You get a trial account.

### 2. Upgrade from trial (required)

In the Twilio Console, click the **Trial** banner or **Upgrade your account**,
create a profile, add your address, payment details and a starting balance.

Why: on a trial account "you can call or message only verified recipients",
up to 5 of them, and inbound calls to a trial number must come from a caller ID
verified in that account
([trial guide](https://www.twilio.com/docs/usage/tutorials/how-to-use-your-free-trial-account);
[changelog, Oct 3 2023](https://www.twilio.com/en-us/changelog/inbound-calls-to-trial-accounts-must-use-verified-callerid)).
A grandparent, school or stranger calling a bot number would simply not get
through. A2P 10DLC texting registration (step 6) also needs a paid account.

### 3. Buy the main number

Console → **Phone Numbers → Buy a number**, one US local number with Voice and
SMS. This is `TWILIO_PHONE_NUMBER`: the number Guardian sends parents' alert
texts and alert calls from. The app counts Twilio as configured only when the
SID, the token and this number are all set.

Copy the **Account SID** and **Auth Token** from the Console's account page.

### 4. Add the environment variables in Vercel (Production)

Vercel → the Bubaly project → **Settings → Environment Variables**, scope
**Production**:

| Name | Value |
|---|---|
| `TWILIO_ACCOUNT_SID` | the Account SID (starts with `AC`) |
| `TWILIO_AUTH_TOKEN` | the Auth Token (secret) |
| `TWILIO_PHONE_NUMBER` | the main number in E.164, e.g. `+1` and ten digits |
| `GUARDIAN_BOT_NUMBER_PURCHASES` | `on` |
| `GUARDIAN_BOT_NUMBERS_PER_FAMILY` | optional, default 8 |

Also check `NEXT_PUBLIC_APP_URL` is the exact public address Twilio will call
(for example `https://www.bubaly.com`). The webhook addresses given to Twilio,
and the address each webhook's signature is checked against, are both built
from it. If they differ, Twilio's requests are refused with 401.

A safer order: add the three Twilio keys first, redeploy, confirm the settings
page still says the numbers are demo numbers and its Configuration checklist
shows three ticks, then add `GUARDIAN_BOT_NUMBER_PURCHASES=on` and redeploy
again.

### 5. Redeploy

Vercel applies environment variables only to new deployments: **Deployments →**
the latest production deployment **→ Redeploy**.

### 6. Register for US texting (A2P 10DLC)

Texts sent from a US local (10DLC) number need an approved A2P 10DLC campaign:
"Twilio blocks messages to U.S. numbers when you send from a +1 10DLC number"
without one ([error 30034](https://www.twilio.com/docs/api/errors/30034)).

In the Console's messaging compliance section: register your **brand** (the
business sending the texts), then a **campaign** describing the messages and
how people consent, then add the numbers to the campaign's **Messaging
Service** sender pool ([10DLC overview](https://www.twilio.com/en-us/phone-numbers/a2p-10dlc)).
Twilio estimates "under one week" for campaign approval.

What this means for Bubaly today:

- Guardian's outbound texts (alerts to parents) go from `TWILIO_PHONE_NUMBER`,
  so that number must be in the campaign before alert texts will arrive.
- Bot numbers mostly **receive** texts. Twilio's pages I read say outbound
  10DLC texts are blocked without registration; they do not say inbound is.
  If a bot number should ever send texts, add it to the Messaging Service
  sender pool too. **The app does not add newly bought numbers to a Messaging
  Service yet**; that is a manual step (or future work).

### 7. Test

1. As a parent, open **Guardian → Settings**. The card "Real phone numbers for
   bots" says "Twilio charges about $1.15 a month per number, plus call
   minutes."
2. Press **Get a real number** for one member (optionally with an area code).
   The toast says "{name}'s bot now answers on {number}."
3. In the Twilio Console under **Phone Numbers → Active numbers**, the number is
   labelled `Bubaly bot …`, with its voice webhook on
   `…/api/guardian/inbound/voice` and its messaging webhook on
   `…/api/guardian/inbound/sms`, both `POST`.
4. Call the number from a phone that is not the member's own. The bot answers
   and screens the call. Text it; the text appears in Guardian.
5. If calls fail, open the Console's **Monitor → Logs → Errors** (debugger). A
   401 from our webhook usually means `NEXT_PUBLIC_APP_URL` does not match the
   address Twilio called.

### 8. Switching purchases off, and releasing numbers

- **Stop new purchases:** set `GUARDIAN_BOT_NUMBER_PURCHASES` to anything other
  than `on` (or delete it) and redeploy. Numbers already bought keep working
  and keep billing.
- **Release a number:** in Guardian settings, press **Release this number** on
  that member and confirm. This works while the Twilio keys are set, whether
  purchases are on or off. Billing for that number stops; Twilio may give it
  to someone else.
- **Released in the Twilio console instead?** Press **Release this number** in
  Bubaly afterwards: the app sees the account no longer owns it and clears it
  from the bot.
- **Removing the Twilio keys** stops all Guardian calls and texts, including
  the screening of every bot number, and does not release anything. Release
  numbers first if you want the bills to stop.
- Consider a usage alert in the Twilio Console so a spike reaches you. I did
  not check the current menu name for it.

## What Twilio charges (US)

Read on Twilio's own pages on Dec 17–18, 2026. Prices change; check the linked
page before relying on a figure.

| What Guardian uses | Price | Source |
|---|---|---|
| Local phone number | **$1.15 per month** each | [Voice pricing, US](https://www.twilio.com/en-us/voice/pricing/us) ("current as of December 2026") |
| Inbound call to a local number | $0.0085 per minute | same |
| Outbound call leg (a screened call put through to the member's phone, alert calls to parents) | $0.0140 per minute | same |
| Speech recognition, `<Gather input="speech">` (each screening turn) | $0.02 per use (Twilio's default provider) | same |
| Text-to-speech, `<Say>` with `Polly.Joanna-Neural` | $0.0032 per 100 characters ("Premium Neural"); billed in 100-character blocks, minimum one block | same, and [Text-to-Speech docs](https://www.twilio.com/docs/voice/twiml/say/text-speech) |
| Voicemail recording, `<Record>` | $0.0025 per minute, plus $0.0005 per minute per month stored | Voice pricing, US |
| Voicemail transcription | $0.0500 per minute, **not used**: Guardian records voicemail without asking Twilio to transcribe | Voice pricing, US |
| SMS, local number | $0.0083 per segment, outbound and inbound | [SMS pricing, US](https://www.twilio.com/en-us/sms/pricing/us) ("current as of November 2026") |
| Carrier fees per SMS segment | out: AT&T $0.0035, T-Mobile $0.0045, Verizon $0.005, US Cellular $0.005, others $0.0042; in: AT&T $0.0035, T-Mobile $0.0025, US Cellular $0.0025 | same |
| Failed message processing | $0.001 per failed message | same |
| A2P 10DLC brand registration (one-time) | Sole Proprietor $4.50, Low Volume Standard $4.50, Standard $46 (includes secondary vetting) | [A2P 10DLC fees](https://support.twilio.com/hc/en-us/articles/1260803965530-Pricing-and-Fees-for-A2P-10DLC-Service) ("New Fees implemented August 1, 2025") |
| A2P 10DLC campaign vetting | $15 per campaign | same |
| A2P 10DLC campaign, monthly | Standard $10, Low-volume mixed $1.50, Sole Prop $2 | same |

A rough example, from the figures above: a 3-minute call where the bot asks
three questions (~600 characters spoken) and then puts the caller through for
the last minute costs about 3 × $0.0085 + 3 × $0.02 + 6 × $0.0032 + 1 ×
$0.0140 ≈ **$0.12**, on top of the number's $1.15 a month.

### What I could not confirm on Twilio's site

- That `Polly.Joanna-Neural` is billed at the "Premium Neural" rate. The pricing
  page lists Premium Neural voices without naming Amazon Polly; the
  Text-to-Speech docs class Polly `-Neural` voices as type "Neural" but the
  part I read did not list Joanna-Neural itself. The mapping is my inference.
- What counts as one "use" of speech recognition (the pricing page does not
  define it). Guardian makes one `<Gather input="speech">` per screening turn.
- The A2P 10DLC fee page is on support.twilio.com, which Twilio says is being
  retired; the help.twilio.com copy did not render for me. The figures could
  not be cross-checked there.
- Whether inbound texts to an unregistered 10DLC number are filtered.
- The exact Console menu names, which Twilio changes from time to time.
