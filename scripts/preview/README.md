# Preview screenshots of signed-in screens

Branch previews are off on Vercel, and the real signed-in app needs a live
session and database. This harness renders signed-in screens locally from
**fixture data** and saves PNGs for the owner to review before anything goes
live. Every PNG has a strip at the bottom that reads
`PREVIEW · FIXTURE DATA — <screen> · <viewport> · <theme>`, and the output
folder gets a `manifest.json` that says the same.

```bash
node scripts/preview/shoot.mjs                       # every screen
node scripts/preview/shoot.mjs bot-chat ai-orb       # by screen name or screens/ file name
node scripts/preview/shoot.mjs bot-chat --viewport phone --theme dark
node scripts/preview/shoot.mjs --out /tmp/shots      # default: ../preview-out next to the repo, or $PREVIEW_OUT
npm run preview:shoot -- bot-chat                    # same thing through npm
```

Options: `--viewport phone|desktop` and `--theme light|dark` (repeatable),
`--no-label` (no strip, for pixel comparisons only), `--keep-build` (leave the
bundle in /tmp to inspect).

Each screen is shot at:

| viewport | size | device scale |
|---|---|---|
| phone | 390 × 844, touch, mobile | 2 |
| desktop | 1440 × 900 | 1 |

in both the `light` and `dark` themes (the `<html>` class the app uses, plus the
matching `prefers-color-scheme`), with animations finished and the caret hidden.
Files are named `<screen>.<viewport>.<theme>.png`.

## Adding a screen: one file

Create `scripts/preview/screens/<something>.tsx`:

```tsx
import { BubalyConversation } from '@/components/bubaly-bot/conversation';
import { defineScreen } from '../harness/define-screen';
import { supabaseEmpty, supabaseTable } from '../harness/fixtures/supabase';

export default defineScreen({
  name: 'home-conversation',                 // unique; becomes the file name
  description: 'New home, Bubaly conversation with two turns',
  element: <BubalyConversation engine="personal" variant="home" memberName="Maya" />,
  pathname: '/home',                         // what usePathname() returns
  api: {                                     // what same-origin fetches answer
    'GET /api/bot/chat': { json: { lines: [/* … */] } },
    'POST /api/ai': { sse: [/* events in the shape lib/ai/assistant-engine.ts sends */] },
    ...supabaseTable('calendar_events', [/* rows */]),
    ...supabaseEmpty(),                      // every other table: no rows
  },
});
```

Export an array from `defineScreen([...])` for several states of the same
component (empty, loading, error, full). That is the whole change: no
registration elsewhere. Then run `node scripts/preview/shoot.mjs home-conversation`.

What a screen can set (all optional except `name` and `element`; types and
comments in `harness/define-screen.ts`):

- `element`: a React element, or a function returning one (it may be async:
  call a server component that is pure given its props, e.g.
  `element: () => HomeHero({ name: 'Maya' })`).
- `api`: fixtures keyed `"METHOD /path"` or `"/path"` (any method); a trailing
  `*` matches a prefix. A value is `{ status, json | text | sse, headers, delayMs }`
  or a function of `{ method, url, body, headers, call }` that returns one
  (`call` counts earlier calls, for "first loading, then done").
  Unmatched same-origin requests answer 404 and are listed as problems.
  Requests to any other origin are refused, both in the page and by Playwright.
- `app`: overrides on the signed-in context `useApp()` returns. The default is
  `harness/fixtures/app.ts` (the Rivera family; viewer Maya, a parent; Sam and Leo).
- `pathname`, `search`: what `usePathname()` / `useSearchParams()` return.
- `env`: extra `NEXT_PUBLIC_*` values (feature switches), set before any app module loads.
- `frame`: `'column'` (default, centred like the app's main column) or `'none'`
  (bare page, for full screens and fixed UI like the orb or bottom tabs).
- `viewports`, `themes`: limit which shots are taken.
- `fullPage`: capture the whole scrollable page.
- `waitFor`: a CSS selector that must exist before the shot.
- `play(root, { fill, click, waitFor, sleep, viewport })`: runs in the browser
  after the first render, to type, press or open a sheet before the shot
  (see `screens/bot-chat.tsx` and `screens/ai-orb.tsx`).

Browse the screens by hand: run with `--keep-build`, then serve the kept folder
with any static server; its root page lists every screen, and
`?screen=<name>&theme=dark` opens one with its fixtures (they are installed in
the page, so they work there too).

## How it works

- `shoot.mjs` bundles `harness/entry.tsx` and every `screens/*.tsx` with Vite
  (Rolldown + Oxc, already in node_modules; about 7 s; a whole run peaks under
  2 GB including Chromium), with
  `@/` mapped to the repo root.
- CSS is the real `app/globals.css` through the app's own `tailwind.config.ts`
  (PostCSS + Tailwind 3 + autoprefixer), so tokens, dark theme and utilities
  match production. Inter comes from the machine's fonts, as in production.
- The bundle is served to headless Chromium from memory on
  `https://preview.local` (no port is opened); files under `public/` are served too.
- Stand-ins, only inside the bundle: `next/navigation` (router records
  navigations), `next/link` (plain anchor), `next/dynamic` (React.lazy),
  `next/image` (plain img), `server-only` (empty), `next/headers` (throws, as
  outside a request: `getTranslations()` falls back to en-US),
  `components/app/app-context` (fixture `useApp()`), the shell's server actions
  (`app/(app)/actions.ts`, `app/(app)/dashboard/navigation-actions.ts`: nothing
  saved, nothing done), and `node:crypto`/`path`/`fs`/`stream` for server
  helpers that client modules import but do not call (`createHash` returns a
  placeholder digest, not a real hash).
- Providers around every screen: the real `LocaleProvider` with the full en-US
  catalogue (family zone America/New_York) and the real `ToastProvider`.
- `process.env` reads go to a window object (`harness/env.ts`): Supabase points
  at `/__supabase` on the page's origin, answered by the screen's fixtures;
  the anon key is a placeholder string, not a key.
- Nothing under `app/`, `components/` or `lib/` imports this folder, and it is
  not part of `next build`, the unit tests or CI.

## Limitations

- Async server components that are pure given their props (BubalyHome,
  TodayRail) render through `harness/server-tree.ts`:
  `element: () => resolveServerTree(<BubalyHome data={data} />)` awaits every
  async component in the tree before React sees it (see `screens/bubaly-home.tsx`).
- Async server components that read cookies, headers, the session or the
  database (most `app/(app)/**/page.tsx` files) cannot render. Render the client
  components they hand data to, with that data as fixtures, or call a server
  component that is pure given its props through `element: () => …`.
- No real app shell: the authenticated layout (sidebar, top bar, bottom tabs) is
  a server layout. Render shell components directly with `frame: 'none'` if a
  screen needs them.
- Server actions (`'use server'` functions) are not wired: calling one fails.
  Stub the `fetch` it would make where the component uses an API route instead.
- Supabase realtime sockets are not stubbed; they fail quietly.
- Only the en-US catalogue is loaded.

## The browser

`npx playwright install --only-shell chromium` once. Where the Playwright CDN is
blocked (as in the agents' sandbox, where `PLAYWRIGHT_DOWNLOAD_HOST` points
nowhere), download the same build from Google's Chrome for Testing bucket and
unzip it where Playwright looks:

```bash
npx playwright install --dry-run --only-shell chromium   # names the version and the install location
v=149.0.7827.55                                          # "Chrome Headless Shell <version>"
dir=/opt/pw-browsers/chromium_headless_shell-1228        # "Install location"
curl -o /tmp/shell.zip https://storage.googleapis.com/chrome-for-testing-public/$v/linux64/chrome-headless-shell-linux64.zip
mkdir -p "$dir" && unzip -q /tmp/shell.zip -d "$dir" && touch "$dir/INSTALLATION_COMPLETE"
```
