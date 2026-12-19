// Bubaly Bot conversation states on the new /home, the Ask Bubaly sheet over
// another page, and the signed-in shell (sidebar, top bar, bottom tabs).
// Every answer below is FIXTURE data: /api/ai streams scripted SSE events in
// the shape lib/ai/result-cards.ts parses, /api/bot/* answer scripted JSON.
import { AppShell } from '@/components/app/app-shell';
import { AskBubalyProvider } from '@/components/bubaly-bot/ask-bubaly-provider';
import type { BubalyEngine } from '@/lib/bubaly-bot/types';
import { defineScreen, type FixtureHandler, type PlayTools } from '../harness/define-screen';
import { homeApp } from '../harness/fixtures/bubaly-home';
import { SamplePage } from '../harness/fixtures/sample-page';
import { supabaseEmpty } from '../harness/fixtures/supabase';
import { resolveServerTree } from '../harness/server-tree';
import { homeApiFor, homeInShell } from './bubaly-home';

const ev = (event: Record<string, unknown>) => JSON.stringify(event);

/** One streamed reply: the words in a few deltas, then what it did, then done. */
function reply(text: string, extras: Record<string, unknown>[] = []): string[] {
  const words = text.split(/(?<=\. )/);
  return [
    ...words.map((part) => ev({ type: 'delta', text: part })),
    ...extras.map(ev),
    ev({ type: 'done', content: text, persisted: true, requestId: null }),
  ];
}

const recitalReply = reply(
  'Leo’s recital is at 5:30 PM at Maple Hall, about 20 minutes away, so leave by 5:05. I added three things to get done before you go.',
  [
    { type: 'action', name: 'todos.create', ok: true, summary: 'Added 3 to-dos for the recital' },
    { type: 'card', card: {
      kind: 'task_group', title: 'Before Leo’s recital', subtitle: null, href: '/dashboard/todos',
      tasks: [
        { id: 'fixture-todo-1', title: 'Iron Leo’s white shirt', assignee: 'Maya', due: 'Today 4:00 PM', done: false },
        { id: 'fixture-todo-2', title: 'Pack the sheet music folder', assignee: 'Leo', due: 'Today 4:30 PM', done: false },
        { id: 'fixture-todo-3', title: 'Pick up flowers for Leo', assignee: 'Maya', due: 'Today 5:00 PM', done: false },
      ],
    } },
  ],
);
const groceryReply = reply(
  'Done. Juice boxes and a birthday card are on the shopping list.',
  [
    { type: 'action', name: 'grocery.addItems', ok: true, summary: 'Added 2 items to the shopping list' },
    { type: 'card', card: {
      kind: 'grocery_list', title: 'Shopping list', subtitle: null, list_id: 'fixture-list', href: '/dashboard/grocery',
      items: [
        { name: 'Juice boxes', quantity: '1 pack of 10', category: 'Drinks', checked: false },
        { name: 'Birthday card', quantity: null, category: 'Other', checked: false },
      ],
      skipped: [], in_pantry: [],
    } },
  ],
);

/** /api/ai answers in order: the recital question, then the shopping list. */
const familyStream: FixtureHandler = ({ call }) => ({ sse: call === 0 ? recitalReply : groceryReply });

async function waitForText(root: HTMLElement, text: string, { sleep }: PlayTools, timeoutMs = 6000) {
  const start = Date.now();
  while (!(root.ownerDocument.body.textContent ?? '').includes(text)) {
    if (Date.now() - start > timeoutMs) throw new Error(`play: "${text}" did not appear`);
    await sleep(50);
  }
}

async function twoTurns(root: HTMLElement, tools: PlayTools) {
  const { click, fill, sleep } = tools;
  const chip = [...root.querySelectorAll('ul[aria-label] button')].find((b) => b.textContent?.includes('Get ready for'));
  click(chip ?? null);
  await waitForText(root, 'Pack the sheet music folder', tools);
  await sleep(200);
  fill(root.ownerDocument.querySelector('[data-testid="bubaly-composer-input"]'), 'Add juice boxes and a birthday card for Grandma to the shopping list');
  await sleep(100);
  click(root.ownerDocument.querySelector('[data-testid="bubaly-conversation"] button[type="submit"]'));
  await waitForText(root, 'Birthday card', tools);
  await sleep(400);
}

/** Any page inside the frame, with the Ask Bubaly provider the app frame puts around it. */
function pageInShell(engine: BubalyEngine) {
  return () => resolveServerTree(
    <AskBubalyProvider engine={engine}>
      <AppShell>
        <SamplePage />
      </AppShell>
    </AskBubalyProvider>,
  );
}

function openAskBubaly(root: HTMLElement) {
  root.ownerDocument.defaultView?.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
}

const botChatEmpty = { 'GET /api/bot/chat': { json: { lines: [] } } } satisfies Record<string, FixtureHandler>;

export default defineScreen([
  {
    name: 'home-conversation',
    description: 'New /home after two questions to the family assistant: replies with what Bubaly did and result cards (to-dos, shopping list)',
    element: homeInShell('family'),
    frame: 'none',
    pathname: '/home',
    app: homeApp,
    api: homeApiFor({ 'POST /api/ai': familyStream }),
    play: twoTurns,
  },
  {
    name: 'home-meet',
    description: 'New /home for a member whose own bot is not named yet: Meet your bot (name + look) above the composer',
    element: homeInShell('personal'),
    frame: 'none',
    pathname: '/home',
    app: homeApp,
    api: homeApiFor({
      // The studio still carries the default name, so the home offers to meet the bot.
      'GET /api/bot/studio': { json: { profile: { name: 'Bubaly Bot', symbol: 'spark', palette: 'violet' } } },
      ...botChatEmpty,
    }),
    waitFor: '[aria-labelledby$="-title"] input[type="text"]',
  },
  {
    name: 'home-personal',
    description: 'New /home answered by the member’s own bot (already named "Juniper"), one exchange in the thread',
    element: homeInShell('personal'),
    frame: 'none',
    pathname: '/home',
    app: homeApp,
    api: homeApiFor({
      'GET /api/bot/studio': { json: { profile: { name: 'Juniper', symbol: 'leaf', palette: 'teal' } } },
      'GET /api/bot/chat': { json: { lines: [
        { id: 'fixture-1', role: 'member', text: 'Remind me what Leo needs for the recital', createdAt: '2026-12-19T18:00:00.000Z' },
        { id: 'fixture-2', role: 'bot', text: 'His white shirt, the black folder with the sheet music, and water. I’ll nudge you at 4:30 to get him dressed.', createdAt: '2026-12-19T18:00:06.000Z' },
      ] } },
    }),
    waitFor: '[data-testid="bubaly-bot-turn"]',
  },
  {
    name: 'home-offline',
    description: 'New /home when no assistant can answer: a calm offline card with links to the rest of the app',
    element: homeInShell('offline'),
    frame: 'none',
    pathname: '/home',
    app: homeApp,
    api: homeApiFor(),
  },
  {
    name: 'ask-sheet',
    description: 'Ask Bubaly opened from the Calendar page (Ctrl/Cmd+K or the Bubaly tab): drawer on desktop, bottom sheet on phones',
    element: pageInShell('family'),
    frame: 'none',
    pathname: '/dashboard/calendar',
    app: homeApp,
    api: { 'GET /api/services/descriptions': { json: {} }, ...supabaseEmpty() },
    async play(root, { waitFor, sleep }) {
      openAskBubaly(root);
      await waitFor('[data-ask-bubaly-sheet] [data-testid="bubaly-composer-input"]');
      await sleep(300);
    },
  },
  {
    name: 'ask-sheet-reply',
    description: 'Ask Bubaly sheet over the Calendar page after one question, with a result card',
    element: pageInShell('family'),
    frame: 'none',
    pathname: '/dashboard/calendar',
    app: homeApp,
    api: { 'GET /api/services/descriptions': { json: {} }, 'POST /api/ai': { sse: recitalReply }, ...supabaseEmpty() },
    async play(root, tools) {
      const { waitFor, fill, click, sleep } = tools;
      openAskBubaly(root);
      const input = await waitFor('[data-ask-bubaly-sheet] [data-testid="bubaly-composer-input"]');
      await sleep(200);
      fill(input, 'Help me get ready for Leo’s recital tonight');
      await sleep(100);
      click(root.ownerDocument.querySelector('[data-ask-bubaly-sheet] button[type="submit"]'));
      await waitForText(root, 'Pack the sheet music folder', tools);
      await sleep(400);
    },
  },
  {
    name: 'shell',
    description: 'The signed-in frame around a page: sidebar and Ask Bubaly bar on desktop, bottom tabs with the raised Bubaly button on phones',
    element: pageInShell('family'),
    frame: 'none',
    pathname: '/dashboard/calendar',
    app: homeApp,
    api: { 'GET /api/services/descriptions': { json: {} }, ...supabaseEmpty() },
  },
  {
    name: 'shell-more',
    description: 'Phone: the More tab opened, the full navigation drawer',
    element: pageInShell('family'),
    frame: 'none',
    pathname: '/dashboard/calendar',
    app: homeApp,
    viewports: ['phone'],
    api: { 'GET /api/services/descriptions': { json: {} }, ...supabaseEmpty() },
    async play(root, { click, waitFor }) {
      const more = [...root.ownerDocument.querySelectorAll('nav button[aria-haspopup="dialog"]')].find((b) => b.textContent?.includes('More'));
      click(more ?? null);
      await waitFor('[role="dialog"][aria-modal="true"]');
    },
  },
]);
