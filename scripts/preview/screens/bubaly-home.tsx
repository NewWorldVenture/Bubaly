// The Bubaly Bot home (/home, components/bubaly-home/bubaly-home.tsx) inside
// the signed-in frame (AskBubalyProvider + AppShell), fed FIXTURE data shaped
// like lib/bubaly-home/load.ts's (harness/fixtures/bubaly-home.ts: the Rivera
// family on a Saturday). BubalyHome and TodayRail are async server components
// that are pure given their props, so harness/server-tree.ts renders them
// before React sees the tree.
import { AppShell } from '@/components/app/app-shell';
import { AskBubalyProvider } from '@/components/bubaly-bot/ask-bubaly-provider';
import { BubalyHome } from '@/components/bubaly-home/bubaly-home';
import type { BubalyEngine } from '@/lib/bubaly-bot/types';
import { defineScreen, type FixtureHandler } from '../harness/define-screen';
import { homeApi, homeApp, homeData } from '../harness/fixtures/bubaly-home';
import { supabaseEmpty } from '../harness/fixtures/supabase';
import { resolveServerTree } from '../harness/server-tree';

export function homeInShell(engine: BubalyEngine) {
  return () => resolveServerTree(
    <AskBubalyProvider engine={engine}>
      <AppShell>
        <BubalyHome data={homeData({ engine })} />
      </AppShell>
    </AskBubalyProvider>,
  );
}

export function homeApiFor(extra: Record<string, FixtureHandler> = {}): Record<string, FixtureHandler> {
  return { 'GET /api/services/descriptions': { json: {} }, ...extra, ...homeApi(), ...supabaseEmpty() };
}

export default defineScreen([
  {
    name: 'home-desktop',
    description: 'New /home in the app frame: Bubaly greeting, composer with suggestions, Needs your OK, Working on, Done for you, Today and Family rail',
    element: homeInShell('family'),
    frame: 'none',
    pathname: '/home',
    app: homeApp,
    viewports: ['desktop'],
    api: homeApiFor(),
  },
  {
    name: 'home-desktop-full',
    description: 'New /home on desktop, the whole page scrolled out',
    element: homeInShell('family'),
    frame: 'none',
    pathname: '/home',
    app: homeApp,
    viewports: ['desktop'],
    themes: ['light'],
    fullPage: true,
    api: homeApiFor(),
  },
  {
    name: 'home-phone',
    description: 'New /home on a phone: greeting, status chips, composer and suggestions, bottom tabs with the Bubaly button',
    element: homeInShell('family'),
    frame: 'none',
    pathname: '/home',
    app: homeApp,
    viewports: ['phone'],
    api: homeApiFor(),
  },
  {
    name: 'home-phone-chip-sheet',
    description: 'Phone: the "Needs your OK" chip tapped, its bottom sheet open',
    element: homeInShell('family'),
    frame: 'none',
    pathname: '/home',
    app: homeApp,
    viewports: ['phone'],
    api: homeApiFor(),
    async play(root, { click, waitFor }) {
      const chip = [...root.querySelectorAll('[role="group"] button')].find((b) => b.textContent?.includes('Needs your OK'));
      click(chip ?? null);
      await waitFor('[role="dialog"]');
    },
  },
]);
