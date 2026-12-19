# Runbook — linked accounts (Google + Microsoft, read-only calendar and email)

Each family member can link their own Google and Microsoft accounts, personal
and work, several per person, so their own Bubaly bot can **read** their
calendar and email. Nothing is ever written to a linked account. The scopes are
set in `lib/linked-accounts/purposes.ts`.

| Provider | Scopes requested |
|---|---|
| Google | `calendar.readonly`, `gmail.readonly`, `openid`, `email` |
| Microsoft (Graph, delegated) | `Calendars.Read`, `Mail.Read`, `User.Read`, `offline_access`, `openid`, `email`; authority `common` |

Facts below were read on the official pages listed in **Sources** on
2026-12-18. Anything marked **(not confirmed)** was not stated on an official
page I could read; check it in the console when you get there.

---

## The short version: what is free and what costs money

| Item | Free? | Notes |
|---|---|---|
| Google calendar only (`calendar.readonly`, a *sensitive* scope) | **Free** | Google's sensitive-scope verification has no fee. Takes up to ~10 days. |
| Google Gmail (`gmail.readonly`, a *restricted* scope), app public and verified | **Not free** | Needs restricted-scope verification **plus a yearly third-party security assessment (CASA)**. Google charges nothing, but you pay the assessor lab. Third-party price lists put a Tier 2 / AL1 assessment at roughly **US$675–855 per year** (TAC Security list, via a lab blog — not a Google number). Repeats **every 12 months**. |
| Google Gmail, app left in **Testing** | **Free** | Max **100 test users** you add by email; every link **expires after 7 days** and must be reconnected; "unverified app" warning. |
| Google Gmail, app **In production but unverified** | **Free** | Anyone can try, behind the "unverified app" warning, but only **100 new users for the lifetime of the Google Cloud project** (cannot be reset), shared by every client in that project. |
| Microsoft app registration, secrets, Graph permissions | **Free** | Needs a Microsoft Entra tenant that you own (see M1). |
| Microsoft publisher verification | **Free** (Microsoft charges nothing) | But needs a verified **Microsoft AI Cloud Partner Program** account for a business, with business-registration documents. Optional. |
| Microsoft personal accounts (outlook.com, hotmail.com, live.com) | **Free** | Work without verification (see M-notes). |

**Recommendation for "free only":**
1. Google: verify for `calendar.readonly` (free). Keep Gmail reading to a small,
   invited group — either the app stays in **Testing** with up to 100 named
   testers (weekly reconnect), or you accept the 100-lifetime-user cap. Do
   **not** submit `gmail.readonly` for verification unless you are ready to pay
   for CASA every year.
2. Microsoft: register the app (free). Personal Microsoft accounts work for
   everyone. Work accounts usually need the employer's admin to approve (see
   **Work accounts**).

---

## Google — step by step

Everything happens in Google Cloud Console in the **same project** that holds
the existing **Bubaly Calendar Synch** client (`GOOGLE_SYNC_CLIENT_ID`). See
`docs/runbooks/google-oauth-production.md` for the clients, redirect URIs and
error table; this runbook only adds what linked accounts need.

### G1. Check the redirect URI (no change expected)

1. Vercel → Project → Settings → Environment Variables → Production: note the
   exact value of `GOOGLE_SYNC_REDIRECT_URI`.
2. Google Cloud Console → **APIs & Services → Credentials → Bubaly Calendar
   Synch**: confirm that exact value (byte for byte — `www.` or not, no trailing
   slash) is under **Authorized redirect URIs**. The repo's examples use
   `https://www.bubaly.com/api/sync/google/callback`; if production uses
   `https://bubaly.com/...` instead, register that one. Linked accounts reuse
   this redirect URI, so nothing new is needed if it is already there.

### G2. Turn on the APIs

**APIs & Services → Library**: make sure **Google Calendar API** and **Gmail API**
are both **Enabled** in this project.

### G3. Branding (needed for any verification) — your own steps

**Google Auth Platform → Branding** (older console: OAuth consent screen):

1. App name: Bubaly. User support email: an address you read.
2. App logo: optional. Adding one can trigger brand review; leave it off if you
   want the fastest path (not confirmed whether it is still required).
3. **Application home page**: `https://bubaly.com` (must be public, not behind
   sign-in).
4. **Privacy policy**: `https://bubaly.com/privacy` — same domain as the home
   page.
5. **Terms of service**: `https://bubaly.com/terms`.
6. **Authorized domains**: `bubaly.com`.
7. **Google Search Console**: verify ownership of `bubaly.com` with a Google
   account that is an Owner or Editor of this Cloud project
   (https://search.google.com/search-console → Add property → Domain → add the
   DNS TXT record it shows). Free.

### G4. Privacy policy content (must be done before verification)

`/privacy` does not yet mention reading Gmail, Google Calendar or Outlook mail,
and does not carry Google's Limited Use statement. Before submitting:

- Say what Bubaly reads (calendar events; email headers/previews), why (the
  member's own bot uses it to help that member), where it is stored, how to
  unlink, and that nothing is written, sold or used for ads.
- Add the Limited Use line Google suggests: *"Bubaly's use of information
  received from Google APIs will adhere to the Google API Services User Data
  Policy, including the Limited Use requirements."*
- Google's Workspace data policy forbids using this data to train or improve a
  general AI/ML model (a model just for that one user's own feature is allowed).
  Email/calendar text is sent to the bot's model provider (OpenRouter) to answer
  that member only — say so, and make sure no provider setting allows training on
  it (not confirmed per provider).

### G5. Data access (scopes)

**Google Auth Platform → Data Access → Add or remove scopes**: add
`.../auth/calendar.readonly` and `.../auth/gmail.readonly` (plus `openid`,
`email`). The console labels them; `gmail.readonly` is **Restricted** (Gmail
scope docs). Google's Calendar docs do not label `calendar.readonly`; the
existing sync runbook and the console treat it as **Sensitive** (not confirmed
on a docs page).

### G6. Choose the publishing path for Gmail

**Google Auth Platform → Audience.**

**Option A — Testing (free, small group).**
1. Publishing status: **Testing**. User type: **External**.
2. **Test users → Add users**: add each family member's Google address
   (max **100**). Only these accounts can link.
3. Expect: an "unverified app" warning on consent (testers click through), and
   **every link expires 7 days after consent** because these are not basic
   identity scopes. The app shows a reconnect prompt.
4. Note: Testing applies to the **whole project**, so the existing two-way
   calendar sync and Google sign-in on this project are limited the same way.
   If those must stay public, use Option B or C.

**Option B — In production, unverified (free, capped).**
1. Publishing status: **In production**.
2. Anyone can link, behind the "unverified app" warning, until **100 new users
   in total for the project's lifetime** have consented; then new users are
   refused. The cap cannot be reset.
3. No 7-day expiry.
4. Google may block unverified access to restricted scopes for some accounts
   (for example Workspace accounts whose admin blocks unverified apps)
   (not confirmed for personal Gmail).

**Option C — In production, verified (calendar free; Gmail paid yearly).**
1. Publish branding (G3), then **Verification Center → Prepare for verification**.
2. For each scope, justify it and explain why a narrower scope won't work.
3. Record a demo video (English): full sign-in and consent flow, the consent
   screen showing "Bubaly", the browser address bar showing the client ID, and
   each feature that uses each scope. Upload to YouTube as **Unlisted**.
4. **Calendar only** (sensitive): free; brand check takes minutes to 2–3
   business days; scope review up to ~10 days.
5. **With Gmail** (restricted): review can take several weeks, then Google's
   Trust & Safety team asks for a **CASA security assessment** by an approved
   third-party lab, because Bubaly stores/processes the data on its servers.
   **You pay the lab.** It must be redone **at least every 12 months**. Google's
   FAQ mentions a "free tier 2 assessment" but gives no eligibility; a lab blog
   lists paid Tier 2/AL1 at about US$675–855 and Tier 3/AL2 at about US$5,400
   (not Google figures; not confirmed).
6. Cheaper split (needs a small code change, ask engineering first): verify
   calendar in this project, and put Gmail in a **separate Google Cloud project**
   that stays in Testing. The second project needs its own client and its own
   env vars.

### G6a. Chosen setup (2026-12-18): Gmail in its own Testing project

The owner picked the free test group. To keep Google sign-in and two-way
calendar sync public on the main project, Gmail links use a **second Google
Cloud project** that stays in **Testing**. The code supports this already
(`GOOGLE_LINK_EMAIL_CLIENT_ID` / `_SECRET`): a Google link that includes email
goes to that client; a calendar-only link stays on the main sync client.

1. Google Cloud Console → project picker → **New project**, for example
   `bubaly-email-test`. Free; no billing account needed.
2. **APIs & Services → Library**: enable **Gmail API** and **Google Calendar
   API** in the new project (a Gmail link also asks for calendar when the
   person ticks both).
3. **Google Auth Platform → Branding**: app name `Bubaly`, a support email you
   read, authorized domain `bubaly.com`.
4. **Audience**: User type **External**, publishing status **Testing**. Under
   **Test users → Add users**, add each person's Google address (100 at most).
5. **Data Access**: add `.../auth/gmail.readonly`, `.../auth/calendar.readonly`,
   `openid`, `email`.
6. **Clients → Create client** → type **Web application**, name `Bubaly email
   links`. Under **Authorized redirect URIs** add exactly the production value of
   `GOOGLE_SYNC_REDIRECT_URI` (the same callback the main client uses).
7. Copy the client ID and secret into Vercel (Production) as
   `GOOGLE_LINK_EMAIL_CLIENT_ID` and `GOOGLE_LINK_EMAIL_CLIENT_SECRET`, then
   redeploy.

What people see:

- The Google card on `/dashboard/linked-accounts` says Gmail is open to a small
  invited test group and that the link is renewed weekly.
- Google shows its "unverified app" screen; testers press **Continue**.
- Someone not on the test-user list is stopped on Google's own page; if Google
  sends them back, the page suggests asking to be added or linking calendar
  only.
- Each Gmail link shows "Renew by <day>" and a **Renew** button; after 7 days
  the bot's reads for that account report "reconnect" until it is renewed.

To leave the test group later (paid verification), point these two variables at
the verified client. While they are unset, Google links are calendar only and
the page says Gmail is not open yet.

### G7. Env vars in Vercel (Production)

Already present for calendar links:

- `GOOGLE_SYNC_CLIENT_ID`
- `GOOGLE_SYNC_CLIENT_SECRET`
- `GOOGLE_SYNC_REDIRECT_URI`
- `SYNC_TOKEN_KEY` (required; tokens are encrypted with it)

Added for the Gmail test group (G6a):

- `GOOGLE_LINK_EMAIL_CLIENT_ID`
- `GOOGLE_LINK_EMAIL_CLIENT_SECRET`

Then run `npm run verify:oauth` against production values and redeploy if
anything changed.

---

## Microsoft — step by step

### M1. Get an Entra tenant you own (free)

A new app must be registered inside a Microsoft Entra directory (tenant); a
plain outlook.com account with no directory cannot register one (stated by a
Microsoft Q&A moderator, "since June 2024" — not confirmed on a docs page).

- Use a tenant that belongs to **you / Bubaly** — **never your employer's**.
- If you have none: sign in to https://portal.azure.com with your Microsoft
  account and create a tenant (**Microsoft Entra ID → Manage tenants →
  Create**; menu names not confirmed), or sign up for an Azure free account.
  Azure sign-up may ask for a card to verify identity; app registrations
  themselves are free (not confirmed whether a card is always required).

### M2. Register the app

1. Sign in to https://entra.microsoft.com (role: at least Application
   Developer) and switch to your tenant (gear icon → Directories).
2. **Entra ID → App registrations → New registration.**
3. Name: `Bubaly`.
4. **Supported account types**: *Any Entra ID Tenant + Personal Microsoft
   accounts* (older label: *Accounts in any organizational directory and
   personal Microsoft accounts*).
5. Redirect URI: platform **Web**, value exactly the production value of
   `MICROSOFT_SYNC_REDIRECT_URI` (normally
   `https://bubaly.com/api/sync/microsoft/callback`; the repo examples use
   `https://www.bubaly.com/...` — match production byte for byte).
6. **Register.** Copy **Application (client) ID** from Overview.
7. You cannot move the app to another tenant later.

To add or fix the redirect later: app → **Authentication → Add Redirect URI →
Web**.

### M3. Client secret

1. App → **Certificates & secrets → Client secrets → New client secret.**
2. Description: `vercel-production`. Expiry: max **24 months**; Microsoft
   recommends under 12 months. Put a calendar reminder a few weeks before it
   ends — when it expires every Microsoft link stops refreshing.
3. Copy the **Value** (not the Secret ID) straight into Vercel. It is never
   shown again. Never paste it into a chat or a ticket.

### M4. API permissions

App → **API permissions → Add a permission → Microsoft Graph → Delegated
permissions**, then tick:

- `Calendars.Read`, `Mail.Read`, `User.Read` (usually already there),
  `offline_access`, `openid`, `email`.
- Only if you also want the existing **two-way** Outlook sync: `Calendars.ReadWrite`
  and `Tasks.ReadWrite` (the sync adapter's default scopes).

Do **not** press "Grant admin consent" for your own tenant unless you want to;
it only affects your tenant. Each member consents for themselves.

### M5. Branding (recommended, free)

App → **Branding & properties**: Home page `https://bubaly.com`, Terms
`https://bubaly.com/terms`, Privacy `https://bubaly.com/privacy`, logo
optional. Publisher domain: set to `bubaly.com` if you add and DNS-verify that
domain in your tenant (**Entra ID → Domain names → Add custom domain**).

### M6. Publisher verification (optional, free, needs a business)

Gives the blue "verified" badge and lets users in stricter work tenants consent.
Microsoft charges nothing, but you need:

- A **Microsoft AI Cloud Partner Program** account (Partner Center) for your
  **organization**, fully verified (legal business name, address, business
  registration number, documents; usually 3–5 business days). Whether an
  individual without a registered business can do this is **not confirmed** —
  the docs are written for organizations.
- The app registered with a **work or school** account in a tenant linked to
  that partner account (not a personal Microsoft account), a publisher domain
  that is not `*.onmicrosoft.com`, and an admin who signs in with MFA.
- Then: app → **Branding & properties → Add Partner ID to verify publisher**.

### M7. Env vars in Vercel (Production)

- `MICROSOFT_SYNC_CLIENT_ID` — new
- `MICROSOFT_SYNC_CLIENT_SECRET` — new
- `MICROSOFT_SYNC_REDIRECT_URI` — already set; must match M2 exactly
- `MICROSOFT_SYNC_TENANT` — optional; leave unset or `common`
- `SYNC_TOKEN_KEY` — already required

Never set any of these to an empty value; delete instead. Redeploy after
changing env vars (existing builds keep the old values).

### M-notes

- **Personal Microsoft accounts** are not governed by any company's consent
  policy; the user sees the consent screen (with "unverified" shown) and can
  accept (not confirmed on an official page that no extra block applies).
- `Mail.Read` and `Calendars.Read` are permissions a user *may* consent to
  themselves — but see Work accounts below.

---

## Work accounts

**Microsoft 365 (work/school).** Microsoft's default for new tenants — "Let
Microsoft manage your consent settings" — lets users consent to most
permissions **except** mail and calendar ones, including `Mail.Read` and
`Calendars.Read`. So in most companies a member linking a work account will see
**"Need admin approval"**, whether or not Bubaly is publisher-verified. Tenants
using the stricter "verified publishers only" setting also need M6. Tenants on
the older "allow user consent for apps" setting let users consent themselves.

**Google Workspace (work/school).** The company's admin decides in **Admin
console → Security → API controls → App access control**. Admins can trust,
limit or block an app, block unconfigured third-party apps, and restrict
high-risk Gmail scopes. If blocked, the user is told the app is blocked and can
request access; the admin sees it under **Apps pending review**. An unverified
app is also more likely to be blocked.

**If an employer blocks it:**
1. Tell the member it is their employer's rule, not a Bubaly fault. Bubaly
   cannot and must not get around it.
2. The member can ask IT to approve "Bubaly" (Microsoft: admin consent for the
   app; Google: mark Bubaly as Trusted or Limited in API controls). Many
   employers will say no to third-party mail access — that is expected.
3. Otherwise link personal accounts only. Calendar-only linking may still be
   refused at work, because calendar permissions are on Microsoft's blocked list
   too.
4. Do not ask anyone to forward work mail to a personal account to get around
   a block; that usually breaks company policy.

---

## Order of operations

1. G1–G5 (redirect check, APIs, branding, Search Console, privacy text, scopes).
2. G6a: the separate Testing project for Gmail (chosen), with its two env vars.
3. M1–M5, then M7 env vars in Vercel; redeploy.
4. `npm run verify:oauth`.
5. Link one personal Google and one personal Microsoft account end to end
   (see `docs/runbooks/LB-006-provider-callback-smoke.md`).
6. Optional later: Google calendar verification (free); Microsoft publisher
   verification (free, needs a business).

---

## Sources (read 2026-12-18)

- Gmail scopes (gmail.readonly = Restricted): https://developers.google.com/workspace/gmail/api/auth/scopes
- Restricted scope verification (CASA, 12-month reassessment, exceptions): https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- Sensitive scope verification (branding, privacy policy, Search Console, demo video, up to 10 days): https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
- Manage app audience (100 test users, 7-day expiry, 100-user lifetime cap): https://support.google.com/cloud/answer/15549945
- Unverified apps: https://support.google.com/cloud/answer/7454865
- Verification FAQ (Google charges no fee; developer pays assessor; yearly): https://support.google.com/cloud/answer/13463817
- Security assessment (annual): https://support.google.com/cloud/answer/13465431
- Google API Services User Data Policy (Limited Use): https://developers.google.com/terms/api-services-user-data-policy
- Workspace API user data policy (AI/ML training rule, disclosure): https://developers.google.com/workspace/workspace-api-user-data-developer-policy
- Workspace admin app access control: https://knowledge.workspace.google.com/admin/apps/control-which-third-party-and-internal-apps-access-google-workspace-data
- Workspace app access requests: https://knowledge.workspace.google.com/admin/apps/review-and-manage-third-party-app-access-requests
- Third-party CASA price list (not Google): https://deepstrike.io/blog/google-casa-security-assessment-2025
- Entra app registration: https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app
- Redirect URIs: https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-redirect-uri
- Client secret (24-month max): https://learn.microsoft.com/en-us/graph/auth-register-app-v2
- App consent policies (Microsoft-managed default excludes Mail.Read, Calendars.Read): https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies
- User consent settings: https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent
- Publisher verification (free; requirements): https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview
- Mark app as publisher verified: https://learn.microsoft.com/en-us/entra/identity-platform/mark-app-as-publisher-verified
- Partner Center enrollment: https://learn.microsoft.com/en-us/partner-center/account-settings/create-account
- Graph list events permissions (personal accounts supported): https://learn.microsoft.com/en-us/graph/api/user-list-events
