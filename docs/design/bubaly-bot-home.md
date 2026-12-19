# Bubaly Bot first: the signed-in app

Owner: Account A, redesign thread (2026-12-19). Daniel asked for a world-class
signed-in interface with Bubaly Bot as the centerpiece and as little friction as
possible.

## The idea

Signing in opens a conversation, not a dashboard. Bubaly Bot greets the member,
says in one line what needs them, and the composer is already focused. Everything
else (today, approvals, what Bubaly is doing, the family's bots) is context around
that conversation, one tap away, never a wall of cards.

Principles:
1. One place to ask. Every page can open the same Bubaly conversation
   (Ctrl/Cmd+K, or the Bubaly button), already knowing which page you were on.
2. Zero setup friction. A member with no bot yet meets it inline on home (name +
   look), never on a separate page first.
3. Show only what changes what you do next: things needing your OK, what is next
   today, what Bubaly is doing. Everything else stays behind "More".
4. Real data only. No sample text, no fake numbers. Empty states say what to ask.
5. Phones first (docs/MOBILE_RULES.md when present on main, see PR #1273):
   44px targets, composer above the bottom tabs, nothing scrolls sideways.

## Layout

Desktop (lg+): existing sidebar (simplified), centre column max-w-3xl with the
hero + conversation, right rail (xl+) with Today and the family's bots.

Hero: Bubaly avatar (components/app/ai-orb.tsx look), greeting by name and time
of day, one status line built from real counts ("2 things need your OK, next:
Soccer at 5:30"), large composer (text, mic, photo), 3-5 suggestion chips built
from real data.

Below the hero: the live conversation (most recent turns), then "Needs your OK"
(inline approve/decline), "Bubaly is working on", "Done for you".

Phone: chat-first full height. Status chips scroll horizontally under the
greeting and open bottom sheets. Composer pinned above the bottom tabs. Bottom
tabs: Home, Calendar, centre Bubaly button, Lists, More.

## Engine

`lib/bubaly-bot/engine.ts` decides which engine answers:
- `personal`: the member's own bot through `/api/bot/chat` when
  `readBotChatState()` is `ready` (bot bridge, OpenRouter free tier).
- `family`: the family assistant through `POST /api/ai` (SSE, result cards).
- `offline`: neither is available; the UI says so plainly and still links to
  the rest of the app.

## Shared component contract (do not change without the redesign thread)

```ts
// components/bubaly-bot/conversation.tsx  ('use client')
export type BubalyEngine = 'personal' | 'family' | 'offline';
export type BubalyConversationProps = {
  engine: BubalyEngine;
  variant: 'home' | 'sheet';          // home = full column, sheet = drawer/bottom sheet
  memberName?: string | null;          // first name for the greeting placeholder
  botName?: string | null;             // the member's bot name, default "Bubaly"
  pageContext?: string | null;         // e.g. "Calendar" when opened from a page
  suggestions?: { label: string; prompt: string }[];
  autoFocus?: boolean;
  className?: string;
};
export function BubalyConversation(props: BubalyConversationProps): JSX.Element;

// components/bubaly-bot/meet-your-bot.tsx  ('use client')
export type MeetYourBotProps = { memberName?: string | null; onReady?: (botName: string) => void };
export function MeetYourBot(props: MeetYourBotProps): JSX.Element;

// components/bubaly-bot/ask-bubaly-provider.tsx  ('use client')
// Context so any page can open the sheet: useAskBubaly().open(prompt?)
export function AskBubalyProvider(props: { engine: BubalyEngine; children: React.ReactNode }): JSX.Element;
export function useAskBubaly(): { open: (prompt?: string) => void; close: () => void; isOpen: boolean };
```

Translation keys live under `bubalyHome.*`, `bubalyBot.*` and `bubalyShell.*`.
Add them to `lib/i18n/messages/en-US.json`; the translation pass fills the other
catalogues.

## Rollout

`/home` renders the new home; `/home?view=classic` keeps the old one for a
while. Land in pieces (production builds are near Vercel's memory limit), watch
each production deploy, and revert on failure.
