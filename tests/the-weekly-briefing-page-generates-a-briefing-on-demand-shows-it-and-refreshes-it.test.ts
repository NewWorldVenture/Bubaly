// components/modules/weekly-briefing-module.tsx — the Weekly AI Briefing page
// (/dashboard/weekly-briefing). With no briefing yet it shows a call to action
// whose button asks /api/ai/weekly-briefing for one; the briefing it gets back
// is drawn on the page and kept in sessionStorage for the family's day, and a
// Refresh button in the header asks for a new one.
//
// The REAL WeeklyBriefingModule, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the network (`fetch`), the locale
// provider (real en-US catalogue), the Button primitive (a plain <button>) and
// the browser's sessionStorage.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);

const { WeeklyBriefingModule } = await import('@/components/modules/weekly-briefing-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const NOW = new Date('2026-09-07T12:00:00Z');
const STORAGE_KEY = 'fos_weekly_briefing_2026-09-07';

function briefing(headline: string, extra: Record<string, unknown> = {}) {
  return {
    weekRange: 'Sep 7 – Sep 13',
    headline,
    summary: [`${headline} summary line`],
    recap: { choreCompletion: 73, wins: ['Lawn mowed'], misses: ['Gutters'], note: 'A decent week.' },
    dayByDay: [{ day: 'Monday', date: 'Sep 7', emoji: '🌤', load: 'heavy', events: [{ time: '9:00 AM', title: 'Dentist', member: 'Ada' }] }],
    highlights: [{ category: 'School', emoji: '🎒', items: ['Field trip Thursday'] }],
    conflicts: [{ description: 'Swim and piano overlap', suggestion: 'Move piano to 5pm' }],
    prepChecklist: [{ text: 'Sign the permission slip', for: 'Sam' }],
    weeklyScore: { overall: 81, categories: [{ label: 'Chores', score: 70, icon: '🧹' }], stressLevel: 'high', stressReason: 'Three late nights', focus: 'Sleep' },
    focusOfTheWeek: 'Early bedtimes',
    ...extra,
  };
}

type Reply = { status: number; body: unknown };
let replies: Reply[];
let pending: ((reply: Reply) => void) | null;
let fetchMock: ReturnType<typeof vi.fn>;
let store: Map<string, string>;

function respond(reply: Reply) {
  return {
    ok: reply.status >= 200 && reply.status < 300,
    status: reply.status,
    json: async () => reply.body,
  };
}

const page = (): ReactNode => render(h.hooks, createElement(WeeklyBriefingModule));
const buttons = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.type === 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.timeZone = 'UTC';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  replies = [];
  pending = null;
  store = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
  });
  fetchMock = vi.fn((_url: string, _init?: RequestInit) => {
    const next = replies.shift();
    if (next) return Promise.resolve(respond(next));
    return new Promise((resolve) => { pending = (reply) => resolve(respond(reply)); });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** The call to action's one button: the only button on the page before a briefing exists. */
function ctaButton(tree: ReactNode): Node {
  const all = buttons(tree);
  expect(all).toHaveLength(1);
  return all[0];
}

describe('the weekly briefing page', () => {
  it('CONTROL-E10A8B69E976 shows the generate call to action while there is no briefing, and swaps it for the briefing once one arrives', async () => {
    let tree = page();
    expect(has(tree, t('weeklyBriefing.weeklyAiBriefing'))).toBe(true);
    expect(has(tree, t('weeklyBriefingModule.lookBackAtHowLast'))).toBe(true);
    // No briefing yet: no header Refresh, no "Generated" stamp.
    expect(() => byName(tree, t('weeklyBriefing.refresh'), 'button')).toThrow();
    expect(has(tree, t('weeklyBriefing.generated'))).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    replies.push({ status: 200, body: { briefing: briefing('A busy week ahead'), generatedAt: '2026-09-07T15:30:00Z' } });
    await click(ctaButton(tree));
    tree = page();

    // The call to action is gone and the briefing is on the screen.
    expect(has(tree, t('weeklyBriefingModule.lookBackAtHowLast'))).toBe(false);
    const screen = text(tree);
    expect(screen).toContain('📅 A busy week ahead');
    expect(screen).toContain('A busy week ahead summary line');
    expect(screen).toContain('Sep 7 – Sep 13');
    expect(screen).toContain('Dentist');
    expect(screen).toContain('Swim and piano overlap');
    expect(screen).toContain('Move piano to 5pm');
    expect(screen).toContain('Sign the permission slip');
    expect(screen).toContain('Early bedtimes');
    expect(screen).toContain('73%');
    expect(screen).toContain(`${t('weeklyBriefingModule.stress.high')}: `);
    expect(screen).toContain(t('weeklyBriefingModule.load.heavy'));
    // Stamped in the family's zone (UTC here), whatever the machine's zone is.
    expect(screen).toContain(`${t('weeklyBriefing.generated')} Sep 7, 3:30 PM`);
  });

  it('CONTROL-6B27F7391224 the Generate button POSTs an empty request to the weekly briefing endpoint, is disabled while it runs, and caches the briefing for the day', async () => {
    let tree = page();
    const generate = ctaButton(tree);
    expect(generate.props.type).toBe('button');
    expect(generate.props.disabled).toBe(false);
    expect(has(tree, t('weeklyBriefing.analyzingLastWeekAndTheWeek'))).toBe(false);

    const running = click(generate);
    tree = page();
    // While the request runs: the button is disabled and the wait is explained.
    expect(ctaButton(tree).props.disabled).toBe(true);
    expect(has(tree, t('weeklyBriefing.analyzingLastWeekAndTheWeek'))).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/ai/weekly-briefing');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({});

    pending!({ status: 200, body: { briefing: briefing('Cached headline'), generatedAt: '2026-09-07T15:30:00Z' } });
    await running;
    await settle();
    tree = page();
    expect(has(tree, '📅 Cached headline')).toBe(true);
    expect(has(tree, t('weeklyBriefing.analyzingLastWeekAndTheWeek'))).toBe(false);

    // Kept under the family's day, and a fresh visit the same day reads it back
    // without asking the model again.
    expect(JSON.parse(store.get(STORAGE_KEY)!)).toEqual({ briefing: briefing('Cached headline'), at: '2026-09-07T15:30:00Z' });
    resetHookSlots(h.hooks);
    const revisit = page();
    expect(has(revisit, '📅 Cached headline')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-6B27F7391224 a failed Generate shows an error, re-enables the button and keeps the call to action', async () => {
    replies.push({ status: 500, body: {} });
    let tree = page();
    await click(ctaButton(tree));
    tree = page();
    expect(has(tree, t('weeklyBriefing.failedToGenerateWeeklyBriefing'))).toBe(true);
    expect(has(tree, t('weeklyBriefingModule.lookBackAtHowLast'))).toBe(true);
    expect(ctaButton(tree).props.disabled).toBe(false);
    expect(store.size).toBe(0);
  });

  it('CONTROL-4FECAB2FFDA2 the header Refresh button asks for a new briefing, is disabled while it runs, and replaces the one on screen', async () => {
    store.set(STORAGE_KEY, JSON.stringify({ briefing: briefing('Old headline'), at: '2026-09-07T08:05:00Z' }));
    let tree = page();
    expect(has(tree, '📅 Old headline')).toBe(true);
    expect(has(tree, `${t('weeklyBriefing.generated')} Sep 7, 8:05 AM`)).toBe(true);

    const refresh = byName(tree, t('weeklyBriefing.refresh'), 'button');
    expect(buttons(tree)).toEqual([refresh]);
    expect(refresh.props.disabled).toBe(false);

    const running = click(refresh);
    tree = page();
    expect(byName(tree, t('weeklyBriefing.refresh'), 'button').props.disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/ai/weekly-briefing');
    expect(init.method).toBe('POST');

    pending!({ status: 200, body: { briefing: briefing('New headline'), generatedAt: '2026-09-07T18:45:00Z' } });
    await running;
    await settle();
    tree = page();
    expect(has(tree, '📅 New headline')).toBe(true);
    expect(has(tree, 'Old headline')).toBe(false);
    expect(has(tree, `${t('weeklyBriefing.generated')} Sep 7, 6:45 PM`)).toBe(true);
    expect(byName(tree, t('weeklyBriefing.refresh'), 'button').props.disabled).toBe(false);
    expect(JSON.parse(store.get(STORAGE_KEY)!).briefing.headline).toBe('New headline');
  });

  it('CONTROL-4FECAB2FFDA2 a failed Refresh keeps the briefing already on screen and shows the error', async () => {
    store.set(STORAGE_KEY, JSON.stringify({ briefing: briefing('Kept headline'), at: '2026-09-07T08:05:00Z' }));
    replies.push({ status: 500, body: {} });
    let tree = page();
    await click(byName(tree, t('weeklyBriefing.refresh'), 'button'));
    tree = page();
    expect(has(tree, '📅 Kept headline')).toBe(true);
    expect(has(tree, t('weeklyBriefing.failedToGenerateWeeklyBriefing'))).toBe(true);
    expect(byName(tree, t('weeklyBriefing.refresh'), 'button').props.disabled).toBe(false);
  });
  it('CONTROL-E10A8B69E976 a refused Generate shows the reason the endpoint gave, not a generic failure', async () => {
    const tooMany = t('weeklyBriefing.tooManyWeeklyBriefingRequests');
    const notConfigured = t('ai.theAiEngineIsnT');
    replies.push({ status: 429, body: { error: tooMany } });
    let tree = page();
    await click(ctaButton(tree));
    tree = page();
    expect(has(tree, tooMany)).toBe(true);
    expect(has(tree, t('weeklyBriefing.failedToGenerateWeeklyBriefing'))).toBe(false);

    replies.push({ status: 503, body: { error: notConfigured, code: 'not_configured' } });
    await click(ctaButton(tree));
    tree = page();
    expect(has(tree, notConfigured)).toBe(true);
    expect(has(tree, tooMany)).toBe(false);
    expect(has(tree, t('weeklyBriefingModule.lookBackAtHowLast'))).toBe(true);
  });

  it('CONTROL-E10A8B69E976 a plan refusal shows the line the server wrote in the reader\'s language, and the translated Family+ line when it gave none', async () => {
    // The route translates its refusal for the reader (German here).
    const german = 'Das wöchentliche KI-Briefing ist eine Family+-Funktion.';
    replies.push({ status: 402, body: { error: german } });
    let tree = page();
    await click(ctaButton(tree));
    tree = page();
    expect(has(tree, german)).toBe(true);

    replies.push({ status: 402, body: null });
    await click(ctaButton(tree));
    tree = page();
    expect(has(tree, german)).toBe(false);
    expect(has(tree, t('weeklyBriefing.weeklyAiBriefingIsA'))).toBe(true);
  });
});
