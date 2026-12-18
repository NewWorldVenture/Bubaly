# Mobile rules

Short rules for every screen on bubaly.com, signed in or not. The longer story
of how we got here is in `MOBILE_TODO.md` and `MOBILE_PROGRESS.md`; the native
shells are in `mobile.md`. Guard tests live in `tests/mobile-*.test.ts`.

## Sizes to check

- Phones: **360**, **390** and **430** px wide (small Android, iPhone, iPhone Pro Max).
- Tablets: **768** and **1024** px, portrait and landscape.
- Tailwind breakpoints: `sm` 640, `md` 768, `lg` 1024. Below `lg` the signed-in
  app shows the fixed bottom tab bar (4rem plus `var(--safe-bottom)`).
- Nothing may scroll sideways at 360. Don't hide it with a global
  `overflow-x: hidden`; fix the element (usually a missing `min-w-0` or `break-all`).

## Tap targets

- Every button, link and control is at least **44 x 44 px on touch**.
- Use the touch-only helpers from `app/globals.css` so desktop keeps its dense look:
  `coarse:min-h-11`, `coarse:min-w-11`, `coarse:min-h-12`, `coarse:opacity-100`
  and the plain class `touch-hit-44`, which acts only on touch (grows the tappable area of a small round checkbox or
  switch without changing how it looks).
- `coarse:` is **not** a Tailwind variant. Only the classes defined in
  `globals.css` work; `coarse:h-11` or `coarse:px-2` silently do nothing. A guard
  test fails on any undefined `coarse:` class.
- Text links in a list or row: `inline-flex items-center coarse:min-h-11`.
- Icon buttons: `h-9 w-9 coarse:min-h-11 coarse:min-w-11` (or the shared `Button`,
  which already does this for every size).

## Text

- Body text at least 14px on phones; 12px (`text-xs`) is the floor for anything
  people need to read. 10–11px is for desktop-only decoration (`lg:text-[11px]`).
- Inputs are 16px on touch so iOS doesn't zoom (globals enforce it).
- Text set on the page background follows the theme (`rgb(var(--fg))`,
  `rgb(var(--muted))`); never a fixed light-page colour, dark is the default.

## Spacing and safe areas

- Page padding 16–20px on phones (`px-4`/`px-5`).
- Anything fixed or full-screen pads with `var(--safe-top)`, `var(--safe-bottom)`,
  `var(--safe-left)`, `var(--safe-right)`.
- Heights use `dvh`, never `vh`. Full-height panels in the app subtract the tab
  bar below `lg`: `h-[calc(100dvh-...-4rem-var(--safe-bottom))] lg:h-[calc(100dvh-...)]`.
- Floating buttons (quick capture, AI orb) sit above the tab bar and hide on
  screens where they would cover the main action, such as the chat composer.

## Forms

- Real keyboard types: `type="email"` with `autoCapitalize="none"` and
  `autoCorrect="off"`; `type="tel"` with `autoComplete="tel"`;
  `inputMode="numeric"` (plus `pattern="[0-9]*"`) for digits; `inputMode="decimal"`
  for money; `autoComplete="one-time-code"` on sign-in codes.
- Name the autofill: `given-name`, `family-name`, `name`, `email`. Use
  `autoComplete="off"` for someone else's details and for PINs.
- `enterKeyHint` says what Enter does (`next`, `send`, `done`, `search`).
- On phones a chat textarea's Enter adds a line; the Send button sends.

## Component patterns

- **Chat composer:** sticky at the bottom of the thread, above the tab bar
  (`sticky bottom-[calc(4rem+var(--safe-bottom))] lg:bottom-0`), on the page
  background, Send button at least 44px.
- **Primary action on a long form:** sticky at the bottom on phones with
  `var(--safe-bottom)` padding, so Save is always in reach.
- **Banners and toasts:** compact on phones, above the tab bar, buttons 44px tall,
  two main buttons share one row (`flex-1 sm:flex-none`).
- **Tabs and chips:** `coarse:min-h-11`; scroll sideways inside their own row
  rather than wrapping into a tall block.
- **Tables:** on phones, narrow the columns (`w-24 px-2 sm:w-28 sm:px-3`) or turn
  rows into cards; never make the page scroll sideways.
- **SVG diagrams:** labels at least 12px on phones and an invisible hit circle of
  at least 28px radius around each tappable dot.
- **Images:** always `width`/`height` or `fill` plus `sizes` that match how big the
  image is drawn; otherwise Next serves the largest file.
- **Sharing:** prefer `navigator.share` on phones with a copy-to-clipboard fallback.

## Checking a change

- Run the focused guard test, `tsc --noEmit` and eslint on changed files.
- Look at the screen at 390 px with touch on (Playwright `iphone` and `pixel`
  projects, or DevTools device mode with a touch device, which turns on
  `pointer: coarse`).
