# Mobile Production-Readiness — TODO / Issue Tracker

The short rules every new screen follows are in `MOBILE_RULES.md`.

Actionable backlog for the mobile audit mission. Pairs with `MOBILE_PROGRESS.md`
(status + weighting) and `MOBILE_AUDIT.md` (route inventory). **A resuming bot
should read all three, then pick the top OPEN item.** Every fix ships as one commit
with a guard test and a `MOBILE_PROGRESS.md` bump — see the working agreement at the
bottom of `MOBILE_PROGRESS.md`.

Branch: **`main`** (fleet-shared — rebase before every push). Commit tag scheme:
`M-###`. IDs are stable; do not renumber.

Legend: severity — P1 (blocks mobile use) / P2 (degrades) / P3 (polish).

---

## ✅ DONE (verified, on main)

| ID | Phase | Summary | Commit |
|----|-------|---------|--------|
| M-001 | 8 | Full-height surfaces `100vh`→`dvh` (controls no longer behind browser chrome) | `92af7096` |
| M-002 | 7 | iOS/iPadOS zoom-on-focus: force ≥16px inputs on touch (`!important` + coarse pointer) | `60741b61` |
| M-003 | 4 | Horizontal-overflow sweep — found compliant; ratcheted (tables stay scroll-wrapped) | `1e5d5cd5` |
| M-004 | 6 | Labeled 4 icon-only buttons; inbox archive made touch-visible + bigger target | `ded0e179` |
| M-005 | 6 | Hover-reveal row actions made touch-visible across 10 modules (was invisible on phones) | `d678557f` |
| M-006 | 7 | 29 money/decimal `type=number` inputs got `inputMode="decimal"` (iOS decimal keypad) across 19 modules | `67acb018` |
| M-007 | 11/8 | Overlay/shell audit — shared Modal (bottom-sheet/dvh/safe-area/focus-trap) + app-shell (pb-24, safe-bottom nav) verified excellent; ratcheted | `0c00ff0b` |
| M-009 | 2/23 | Playwright mobile device matrix stood up (iphone-se/iphone/pixel/ipad × mobile+overflow+public specs; 225 tests); WebKit→Chromium fix for sandbox/CI | `2bcc974e` |
| M-010 | 16 | PWA update prompt — RegisterSW detects a new SW + shows a mobile-safe "new version → Reload" banner; SW/manifest verified | (this commit) |
| M-012 | 11 | Hand-rolled full-screen overlays now lock background scroll on mobile (shared `useLockBodyScroll` hook applied to camera, command bar, exit-intent, paywall, app-lock, account-closed) | `57142f32` |
| M-013 | 6 | Dialog a11y semantics (`role="dialog"`+`aria-modal`+labelled heading, ESC on dismissible) added to 4 hand-rolled overlays (exit-intent, app-lock, guardian rules-editor + contact-editor) so mobile VoiceOver/TalkBack announce them | `cd945c1d` |
| M-014 | 8 | Landscape safe-area: the edge-to-edge full-screen **camera** now pads left/right insets too (`--safe-left`/`--safe-right`), so the top-bar + shutter controls clear the side notch when a phone is held in landscape | `d13f0c88` |
| M-015 | 7 | Mobile keyboards for the guardian **contact editor** (non-module, missed by M-006): phone→`type=tel`+`inputMode=tel`, email→`type=email`+`inputMode=email`+`autoCapitalize=none`, name→`autoComplete=name` | `b2948d10` |
| M-016 | 8 | **Messages** chat panel now subtracts the mobile bottom-nav footprint (`-4rem-var(--safe-bottom)`, `lg:` restores desktop) so the composer clears the fixed nav — **Chromium-verified** (Playwright fixture, iPhone/Pixel/SE + landscape). Resolves the messages half of M-011 | `0226fa50` |
| M-017 | 8 | **Concierge** chat panel same fix (inline `calc(100dvh-140px)` → `h-[calc(100dvh-140px-4rem-var(--safe-bottom))] lg:h-[…140px]`) — **Chromium-verified** with the `.module-main/.module-page` wrappers modelled. **Fully closes M-011** | `70dfc4c3` |
| M-018 | 8 | **Inbox + front-desk** mobile full-screen detail panels (`fixed inset-0 z-50`) padded only `pt-[safe-top]`; completed the safe-area padding on all four sides (`pb`/`pl`/`pr` + `lg:` resets) so the inbox reply composer clears the home indicator and landscape side notches don't clip | `fd024466` |
| M-019 | 6 | Blog article **Share bar**: 8 icon share targets (32px `h-8 w-8`) + Copy-link (~28px) grow to a ≥44px square on touch (`coarse:min-h-11 coarse:min-w-11`); added `coarse:min-w-11` utility. Public blog/marketing surface (parallel bot) | `66c842b6` |
| M-020 | perf | Gallery/feed grid thumbnails (photos, memories, social-feed) get `loading="lazy" decoding="async"` so a phone stops eager-loading every below-the-fold image on open (mobile data + first-paint). Lightbox active image + upload blob previews deliberately left eager | (agent-05) |
| M-021 | 6 | Marketing **site-header** control cluster (ThemeToggle 32px, menu button 40px, Log in / Get Started pills 32px) grows to ≥44px on touch (`coarse:min-h-11`/`-w-11`). Public marketing surface (parallel bot) | `ff874c48` |
| M-022 | 8/6 | In-app **Blog launcher** modal: panel `h-[88vh]` → `h-[88dvh]` (fits the visible mobile viewport so the header/Close clear the URL bar) + Close / Open-in-new-tab controls (icon-only on mobile) grow to ≥44px on touch. Blog feature component (parallel bot) | `5bbeb24c` |
| M-024 | 6 | Blog **engagement CTAs**: Save (♥) pill (~36px) + Subscribe card button (~40px) grow to ≥44px tall on touch (`coarse:min-h-11`). Completes the blog/marketing touch-target sweep. Blog feature components (parallel bot) | `19738aa0` |
| M-027 | 3 | Blog article **Related Articles** now render on mobile/tablet (`lg:hidden` inline section) — were `hidden lg:block` sidebar-only, so phones got no related-article links. Public blog surface (parallel bot) | `2f0b3374` |
| M-029 | 3 | Blog article **Table of Contents** now on mobile — native `<details>` collapsible ToC (`lg:hidden`, shared h2 anchors, 44px links) — was `hidden lg:block` sidebar-only. Public blog surface (parallel bot) | `af0c11ca` |
| M-038 | 6 | Pricing **billing-period toggle** (Monthly/Yearly, ~36px) grows to ≥44px tall on touch (`coarse:min-h-11`) — a key conversion control. Public marketing surface (parallel bot) | `f9c9fade` |
| M-039 | 3 | **Legal pages** (privacy/terms/cookies/acceptable-use) get a mobile Table of Contents — native `<details>` collapsible ToC (`lg:hidden`, shared section anchors, 44px links) via their shared `legal.tsx` layout — was `hidden lg:block` sidebar-only. Public marketing surface (parallel bot) | (this commit) |
| M-040 | native | **iOS bundle-id collision fixed.** The Capacitor shell and the Expo companion both declared `com.bubaly.bubaly`. One bundle id binds to one App Store Connect record, and on a device the second install *replaces* the first — so neither could be TestFlighted alongside the other, and nothing surfaced the clash until submission. Expo companion → `com.bubaly.companion` (iOS + Android). Guard `tests/mobile-bundle-id-distinct.test.ts` (3) | (this commit) |
| M-042 | 2/23 | **Authed journey now runs at phone viewport (closes M-009a).** `authenticated.spec.ts` only ever ran under the desktop `chromium` project, so the signed-in app — where the bottom tab bar, safe areas and full-height panels live — was never exercised at a real phone viewport. The `iphone` project's `testMatch` now includes it. Validated against a real isolated Supabase (docker + `supabase start -x edge-runtime`, 252 migrations): journey green at 393×852 in 5.5s; full `--project=iphone` run 55/55 | (this commit) |
| M-041 | 16 | **iOS PWA launch screens.** An installed home-screen PWA launched on a blank white screen — no `apple-touch-startup-image` existed, and iOS only accepts an exact device-pixel match. Added 11 generated launch images covering every current iPhone (`public/launch/*`, from `scripts/generate-icons.mjs`), the media queries that select them (`lib/pwa/launch-screens.ts` → `app/layout.tsx`), and the legacy `apple-mobile-web-app-capable` meta (pre-15.4 iOS opened the icon in a browser tab). A root `/apple-touch-icon.png` was tried and **reverted**: it is byte-identical to `icons/icon-180.png`, which trips the duplicate-image guard in `audit-marketing-assets.mjs`, and iOS only scans the root when a page ships no `<link rel="apple-touch-icon">` — `app/layout.tsx` emits that on every route. Guard `tests/mobile-ios-launch-screens.test.ts` (5) | (this commit) |
| M-043 | 6/11 | **Chat composer stays reachable on phones.** On `/dashboard/assistant` the docked composer scrolled behind the fixed tab bar once a thread grew, and the quick-capture button floated over Send. The composer is now sticky above the tab bar (`lg:bottom-0` on desktop), Send and the suggestion chips are 44px on touch, and quick capture hides on the chat screen below `lg` (its C shortcut still works). Guard `tests/mobile-phone-ready-pass.test.ts` | (this commit) |
| M-044 | 3/6 | **Bot Studio on phones.** The heading, intro and kicker used fixed light-page colours and were near invisible on the dark default; they now follow the theme. The preview is smaller on phones, Save / Skip stay pinned to the bottom of the form, and `/bot-studio` pads for the notch and home indicator. Guard as above | (this commit) |
| M-045 | 6 | **`coarse:` helpers that did nothing.** `coarse:h-8`, `coarse:w-8` and `coarse:min-h-9` were used but never defined, so those controls stayed small on touch. Fixed to defined helpers; new `touch-hit-44` grows a small checkbox or switch's hit area without changing its look. Guard fails on any undefined `coarse:` class | (this commit) |
| M-046 | 3/6/13 | **Public pages and sign-in.** Footer links were 10px text and about 12px tall on every public page; now 14px and 44px on touch. Cookie banner is compact on phones, clears the home indicator and has 44px buttons. Theme toggle, Back to home, Forgot password and Continue without email are 44px on touch. The header logo asked for a 3840px file (no `sizes`); now `sizes="128px"` | (this commit) |
| M-048 | 6 | **Every button and link is 44px on touch.** A sweep found 145 buttons and links across 123 files with a fixed height of 20–40px and no touch escape (menu button, modal close, admin sidebar, settings, auto, home and many module rows). Each now carries `coarse:min-h-11` (plus `coarse:min-w-11` for square icons); desktop looks the same. Guard scans every `<button>`, `<a>`, `<Link>` and `<IntentLink>` | (this commit) |
| M-047 | 6/7 | **Family setup wizard.** Colour swatches, steppers, remove buttons, Add a person / Invite by email, Skip links, Show PIN and toast Dismiss are 44px on touch. Name fields autofill (`given-name`, `family-name`), the invite email gets no auto-capitals, PIN fields get the digit keypad and no autofill | (this commit) |

Guard tests include `tests/mobile-overlay-scroll-lock.test.ts` (7),
`tests/mobile-overlay-dialog-a11y.test.ts` (5),
`tests/mobile-landscape-safe-area.test.ts` (2),
`tests/mobile-contact-input-keyboard.test.ts` (2),
`tests/mobile-chat-panel-height.test.ts` (2),
`tests/mobile-concierge-panel-height.test.ts` (3),
`tests/mobile-fullscreen-panel-safe-area.test.ts` (2), and
`tests/mobile-gallery-lazy-images.test.ts` (4) alongside the prior mobile guards.

> **Parallel-bot note:** M-012 was done concurrently with agent-05's M-006/M-007.
> It is **file-disjoint** and **complementary** to M-007: agent-05's M-007 audited
> overlay **safe-area / focus-trap** and found the shared `Modal` excellent, but the
> six hand-rolled full-screen overlays that bypass `Modal` still lacked the
> **background scroll-lock** that `Modal` bakes in — M-012 closes exactly that gap.
> (Renumbered from a transient M-011 to avoid colliding with agent-05's M-011
> chat-panel item.)

---

## 🔜 OPEN — do these next (priority order)

### ✅ M-005 (P1) — DONE (agent-05) — Hover-reveal controls are invisible/unreachable on touch
**Resolved.** All 10 modules with truly-hidden `opacity-0 group-hover:opacity-100`
row actions (billing, briefing, care, files-hub, grocery, notes, photos, shopping,
timetable, trips) transformed to `opacity-100 sm:opacity-0 sm:group-hover:opacity-100
focus-visible:opacity-100` — visible on touch, hover-reveal on mouse, keyboard-
reachable. No `hidden group-hover:` remained (inbox was fixed in M-004). Guard
`tests/mobile-hover-reveal.test.ts` forbids regression. The `opacity-70/80
group-hover:opacity-100` hits (no `opacity-0` base) were left — they are already
visible on touch and just brighten on hover (not a defect).

<details><summary>Original description (for reference)</summary>

The `opacity-0 group-hover:opacity-100` and `hidden group-hover:flex` pattern hides
row actions until mouse-hover — but **touch devices have no hover**, so these
controls never appear on a phone/tablet (edit, delete, archive, favorite, drag,
etc. become unusable). M-004 fixed the inbox archive as the template:
`flex sm:hidden sm:group-hover:flex` (shown on touch, hover-reveal only at `sm+`),
or add `focus-visible:opacity-100` for opacity-based ones, or just show them on
touch via `sm:opacity-0 sm:group-hover:opacity-100`.

**Concrete targets** (grep: `opacity-0 group-hover:opacity-100` / `hidden group-hover:`):
- `components/modules/billing-module.tsx:1468`
- `components/modules/briefing-module.tsx:168`
- `components/modules/care-module.tsx:245`
- `components/modules/files-hub-module.tsx:210` (+ `:214`)
- `components/modules/grocery-module.tsx:244`
- `components/modules/notes-module.tsx:280` (+ `:338`)
- `components/modules/photos-module.tsx:332`
- `components/modules/shopping-module.tsx:191` (+ `:289`)
- `components/modules/timetable-module.tsx:173`
- …plus ~20 `group-hover:opacity-100` usages (agents, assistant, calm, family,
  habits, journal, life-events, locator, meals, messages, pets, reminders,
  routines-panel, command-center, admin/marketing). Verify each is an
  **interactive control** (button/link) before changing — some are purely
  decorative (a chevron that also has a visible affordance) and can stay.
- Re-scan to confirm none remain unreached on touch; add a guard that forbids a
  bare `opacity-0 group-hover:opacity-100` on a `<button>`/`<a>` without a
  `focus-visible`/touch-visible escape hatch.

### ✅ M-006 (P2) — DONE (agent-05) — Field-level mobile keyboard audit (Phase 7)
- ✅ **Money/decimal keypad (agent-05):** all 29 `type="number"` inputs with a
  decimal step (`0.01`/`0.1`/`any`) or `0.00` placeholder across 19 modules now
  carry `inputMode="decimal"` so iOS surfaces the decimal point (cents). Guard
  `tests/mobile-numeric-inputmode.test.ts`. `type="number"` already yields a numeric
  keypad, so integer count/year inputs were intentionally left (no defect).
- ✅ **Search keyboard:** `inputMode="search"` + `enterKeyHint="search"` added to
  the 10 search boxes (files-hub, knowledge-base, weather, photos, social-feed,
  front-desk, inbox, shopping, marketplace, recipes). Guard
  `tests/mobile-search-inputmode.test.ts`.

### ✅ M-007 (P2) — DONE (agent-05) — Overlay/drawer safe-area + keyboard (Phase 11/8)
**Audited; system is excellent, ratcheted.** The shared `components/ui/modal.tsx`
is a proper mobile **bottom sheet**: `items-end sm:items-center`, `rounded-t-3xl`,
`max-h-[85dvh]`, `pb-[max(1rem,env(safe-area-inset-bottom))]`, focus trap + restore,
ESC, body scroll-lock, `aria-modal`. The app-shell reserves `<main pb-24 lg:pb-8>`
for the fixed mobile bottom tab bar, which itself uses `safe-bottom`; FABs use
`bottom-[calc(...+var(--safe-bottom))]`. Guard
`tests/mobile-overlay-safe-area.test.ts` (6) locks these in. Only 1 shared overlay
primitive (Modal) — the ad-hoc `fixed inset-0` panels (front-desk/inbox/messages)
already carry `pt-[var(--safe-top)]` + internal `overflow-y-auto`.

### ✅ M-011 (P2) — DONE — full-height chat panels vs the mobile bottom nav
**Fully resolved** — both chat panels now clear the fixed mobile bottom tab bar, each
**verified in real Chromium** (Playwright, faithful fixtures of the app-shell chrome +
each panel's wrappers, across iPhone/Pixel/SE portrait + landscape; bug reproduced on
all, fix cleared on all):
- ✅ **Messages (M-016):** `h-[calc(100dvh-var(--topbar-height)-1rem-4rem-var(--safe-bottom))] lg:h-[calc(100dvh-var(--topbar-height)-1rem)]`. Guard `tests/mobile-chat-panel-height.test.ts`.
- ✅ **Concierge (M-017):** inline `calc(100dvh - 140px)` → `h-[calc(100dvh-140px-4rem-var(--safe-bottom))] lg:h-[calc(100dvh-140px)]`, modelling the `.module-main/.module-page` wrappers in the fixture. Guard `tests/mobile-concierge-panel-height.test.ts`.

Key lesson (locked in both guards): the calc must subtract the **real**
`var(--safe-bottom)`, not a flat constant — a `-5rem` guess left the composer behind
the nav on a taller-home-indicator phone.

### 🟡 M-008 (P2) — Tablet layouts don't waste space (Phase 9) — HUB-GRID SLICE DONE
- ✅ **Family-hub pair grids (M-035, `agent-fable-opus`, reclaimed per §0):** the 7
  two-card grids on health/emergency/school/sports/COO×2/CFO split at `md:` now
  (was `lg:` — iPad portrait stacked them single-column). Guard
  `tests/mobile-tablet-hub-grids.test.ts`.
- ✅ Verified non-defects: `lg:grid-cols-[1fr_340px]` sidebar rails correctly stay
  lg-gated (340px rail doesn't fit at 768px); guardian/kids/reports `max-w-2xl`
  surfaces are deliberate reading-width columns.
- 🔜 Remaining: full per-route iPad portrait/landscape walkthrough (best done in
  the M-009 device matrix once authed journeys unlock).

### 🟡 M-009 (P1 infra) — Playwright mobile matrix (Phase 2/23) — MATRIX UP; journeys remain
- ✅ **Device matrix stood up (agent-05):** `playwright.config.ts` now has 4 emulated
  mobile projects — `iphone-se` (iPhone SE), `iphone` (iPhone 14 Pro), `pixel`
  (Pixel 7), `ipad` (iPad gen 7) — running the viewport-relevant specs
  (`mobile|overflow|public`). New `tests/e2e/mobile.spec.ts` asserts per-device:
  viewport-meta `viewport-fit=cover`, no horizontal overflow, and **no focusable
  input < 16px** (runtime iOS-zoom guard). `--list` → 225 tests / 5 projects.
- ✅ **(a) authed critical journey at phone viewport — DONE (M-042).** The old
  blocker ("needs CI Supabase creds") was stale: the CI `e2e` job provisions its
  own isolated Supabase, but `authenticated.spec.ts` only ran under the desktop
  `chromium` project because the mobile projects' `testMatch` excluded it. The
  `iphone` project now matches `/(mobile|overflow|public|authenticated)\.spec\.ts/`,
  so the signed-in journey — sign-in → onboarding wizard → dashboard → Quick
  capture → task persisted → RLS authority probes — runs at 393×852 on every PR.
  One phone, not all 8: the journey is the slowest spec and the matrix already
  multiplies. **Validated locally against a real isolated Supabase** (docker +
  `supabase start -x edge-runtime`, all 252 migrations applied): the journey
  passed at iPhone viewport in 5.5s, and the full `--project=iphone` run was
  55/55 green. No mobile defect surfaced in the authed app — the M-004…M-039
  touch-target, safe-area and panel-height work holds up at phone width under a
  real browser;
 (b) ✅ landscape + dark-mode variants — DONE (M-036, `agent-fable-opus`): iphone/ipad-landscape + pixel-dark projects, 275 tests/8 projects, 39 assertions executed live green;
  (c) wire the mobile projects into CI — ✅ **DONE**: `run-e2e.mjs` runs all projects with no filter, so the CI `e2e` job (PR + push to main) now executes the mobile matrix as a gate. Running the full matrix needs a
  `next build` + server (~5 min) — kicked once for evidence.

### ✅ M-010 (P2) — DONE — PWA update UX + offline states (Phases 16/17)
- ✅ Visible "new version" prompt: shipped earlier (see MOBILE_PROGRESS M-010 —
  RegisterSW banner + hourly update poll).
- ✅ Offline fallback: `/offline` prerendered + SW navigation fallback (kept,
  guarded).
- ✅ **No caching of authenticated responses (M-023, `agent-fable-opus`):** the SW
  was caching EVERY navigation (authed HTML persisted after logout, served
  offline on shared devices) + precached `/dashboard`. Now public-shell-allowlist
  only; `bubaly-v4` bump purges the old cache. Guard
  `tests/mobile-sw-auth-cache.test.ts` (5).
- Long-running request timeout messaging is app-level fetch error handling,
  covered by module error states (not SW scope).

---

## Notes for the next bot
- **Do not** add a global `overflow-x: hidden` (masks real bugs, breaks sticky) —
  see M-003.
- **Do not** weaken RLS/auth/validation to make a mobile check pass.
- Verify with `tsc --noEmit` + `eslint <changed>` + a focused guard test; run
  `next build` for anything touching layout/CSS. tsc on this repo takes ~2–4 min —
  give it time, it is not hung.
- Keep each increment small and shippable; update `MOBILE_PROGRESS.md` % from
  **verified** work only, never estimate.
