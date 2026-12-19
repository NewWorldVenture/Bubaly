// components/modules/readiness-module.tsx — ReadinessHorizons, the §51
// "are we ready?" section mounted on /dashboard/readiness. Each horizon card
// lists its gaps as links to the screen that closes them, and ends with a
// HandleItButton that files the card's sentence with Bubaly through the same
// POST /api/ai/requests path Ask Bubaly uses.
//
// The REAL ReadinessHorizons and HandleItButton, fed cards from the REAL
// assessReadiness engine, rendered with tests/helpers/module-harness.tsx. Only
// the module boundaries are replaced: the router, the toast, the translations
// and the network (`fetch`).
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { assessReadiness, overallReadiness, EMPTY_READINESS_SIGNALS, type ReadinessCard } from '@/lib/readiness/assess';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({ pushed: [] as string[] }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: (href: string) => { nav.pushed.push(href); }, refresh: () => {} }) }));

const { ReadinessHorizons } = await import('@/components/modules/readiness-module');

const t = (key: string) => translate(SOURCE_MESSAGES, key);

// Tomorrow: no dinner planned (one gap → meals). Week: two bills due (a gap →
// bills). Month: clear, so its button asks "Anything I am missing?".
const CARDS: ReadinessCard[] = assessReadiness({ ...EMPTY_READINESS_SIGNALS, dinnerPlannedTomorrow: false, billsDueWeek: 2 });
const card = (horizon: ReadinessCard['horizon']) => CARDS.find((c) => c.horizon === horizon)!;

type Reply = { status: number; body: unknown; headers?: Record<string, string> };
const requests: { url: string; init: RequestInit }[] = [];
let reply: Reply | (() => Promise<Reply>);

function respond(r: Reply): Response {
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json', ...(r.headers ?? {}) } });
}

function page() {
  return render(h.hooks, createElement(ReadinessHorizons, { cards: CARDS, overall: overallReadiness(CARDS), t }));
}

/** The card (the grid cell) whose heading is `title`. */
function cardNode(tree: ReturnType<typeof page>, title: string): Node {
  const found = nodes(tree).filter((n) => n.type === 'div' && String(n.props.className).startsWith('flex flex-col rounded-xl')
    && nodes(n.props.children as never).some((c) => c.type === 'h3' && text(c) === title));
  expect(found).toHaveLength(1);
  return found[0];
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  nav.pushed = [];
  requests.length = 0;
  reply = { status: 202, body: { requestId: 'r1', runId: 'run-1', planId: 'p1', outcome: 'plan', summary: 'ok', redirect: '/dashboard/concierge/runs/run-1' } };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return respond(typeof reply === 'function' ? await reply() : reply);
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the readiness horizons', () => {
  it('the fixture gives two cards with different gaps and one clear card', () => {
    expect(card('tomorrow').gaps.map((g) => g.href)).toContain('/dashboard/meals');
    expect(card('week').gaps.map((g) => g.href)).toContain('/dashboard/bills');
    expect(card('month').gaps).toHaveLength(0);
  });

  it('CONTROL-B458FB6E4FB2 each gap is a link, named by the gap, to the existing screen that closes it', () => {
    const tree = page();
    const links = nodes(tree).filter((n) => n.type === 'a');
    const gaps = CARDS.flatMap((c) => c.gaps);
    expect(gaps.length).toBeGreaterThanOrEqual(2);
    expect(links).toHaveLength(gaps.length);

    const dinner = card('tomorrow').gaps.find((g) => g.href === '/dashboard/meals')!;
    const bills = card('week').gaps.find((g) => g.href === '/dashboard/bills')!;
    const dinnerLink = byName(tree, dinner.label, 'a');
    const billsLink = byName(tree, bills.label, 'a');
    expect(dinnerLink.props.href).toBe('/dashboard/meals');
    expect(billsLink.props.href).toBe('/dashboard/bills');
    expect(dinnerLink).not.toBe(billsLink);

    // The link sits in its own card, under that card's heading.
    expect(nodes(cardNode(tree, card('tomorrow').title)).includes(dinnerLink)).toBe(true);
    expect(nodes(cardNode(tree, card('week').title)).includes(billsLink)).toBe(true);
    expect(nodes(cardNode(tree, card('month').title)).some((n) => n.type === 'a')).toBe(false);

    // Every link lands on a page that exists.
    for (const link of links) {
      const href = String(link.props.href);
      expect(href.startsWith('/dashboard/')).toBe(true);
      expect(existsSync(`app/(app)${href}/page.tsx`), href).toBe(true);
    }
    // A blocker reads as one, by colour, beside the label.
    const blocker = gaps.find((g) => g.severity === 'blocker');
    const anyGap = blocker ?? gaps[0];
    const dot = nodes(byName(tree, anyGap.label, 'a')).find((n) => n.type === 'span' && String(n.props.className).includes('rounded-full'))!;
    expect(String(dot.props.className)).toContain(anyGap.severity === 'blocker' ? 'bg-rose-400' : 'bg-amber-400');
  });

  it('CONTROL-F2CB65146EAE the handle-it button files the card\u2019s gap sentence with Bubaly, shows it is asking, and opens the run page', async () => {
    let release: (r: Reply) => void = () => {};
    reply = () => new Promise<Reply>((resolve) => { release = resolve; });
    let tree = page();

    // Named per card: a card with gaps offers to handle them; a clear card asks.
    const tomorrowButton = nodes(cardNode(tree, card('tomorrow').title)).find((n) => n.type === 'button')!;
    expect(text(tomorrowButton)).toBe(t('uiText.letBubalyHandleIt'));
    expect(tomorrowButton.props.type).toBe('button');
    const monthButton = nodes(cardNode(tree, card('month').title)).find((n) => n.type === 'button')!;
    expect(text(monthButton)).toBe(t('uiText.anythingIAmMissing'));
    expect(allByName(tree, t('uiText.letBubalyHandleIt'), 'button')).toHaveLength(2);
    expect(tomorrowButton.props.disabled).toBe(false);

    const pressed = (tomorrowButton.props.onClick as () => Promise<void>)();
    await settle();
    tree = page();
    const pending = nodes(cardNode(tree, card('tomorrow').title)).find((n) => n.type === 'button')!;
    expect(pending.props.disabled).toBe(true);
    // The label gives way to a pending state (its wording is not pinned: it is
    // hard-coded English today, recorded as a defect).
    expect(text(pending)).not.toBe(t('uiText.letBubalyHandleIt'));
    expect(nodes(pending).some((n) => String(n.props.className ?? '').includes('animate-spin'))).toBe(true);
    // The request carries exactly this card's sentence, which names its gap.
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('/api/ai/requests');
    expect(requests[0].init.method).toBe('POST');
    const sent = JSON.parse(String(requests[0].init.body)) as { text: string };
    expect(sent.text).toBe(card('tomorrow').handleIt);
    expect(sent.text.toLowerCase()).toContain(card('tomorrow').gaps[0].label.toLowerCase());
    expect(sent.text).not.toBe(card('week').handleIt);

    release({ status: 202, body: { requestId: 'r1', runId: 'run-7', planId: 'p1', outcome: 'plan', summary: 'ok', redirect: '/dashboard/concierge/runs/run-7' } });
    await pressed;
    await settle();
    expect(h.toasts.success).toEqual([t('handleItButton.bubalyIsOnIt')]);
    expect(nav.pushed).toEqual(['/dashboard/concierge/runs/run-7']);
    tree = page();
    const after = nodes(cardNode(tree, card('tomorrow').title)).find((n) => n.type === 'button')!;
    expect(after.props.disabled).toBe(false);
    expect(text(after)).toBe(t('uiText.letBubalyHandleIt'));
  });

  it('CONTROL-F2CB65146EAE the clear card\u2019s button asks Bubaly what is missing and shows the answer without navigating', async () => {
    reply = { status: 202, body: { requestId: 'r2', runId: null, planId: null, outcome: 'answer', summary: 'Your month looks fine; renew the passport in spring.', redirect: null } };
    const tree = page();
    const monthButton = nodes(cardNode(tree, card('month').title)).find((n) => n.type === 'button')!;
    await click(monthButton);
    expect(JSON.parse(String(requests[0].init.body))).toEqual({ text: card('month').handleIt });
    expect(card('month').handleIt).toContain('Is there anything I should be doing');
    expect(h.toasts.success).toEqual(['Your month looks fine; renew the passport in spring.']);
    expect(nav.pushed).toEqual([]);
  });

  it('CONTROL-F2CB65146EAE a refused handle-it request shows the route\u2019s error with the retry wait and re-enables the button', async () => {
    reply = { status: 429, body: { error: 'Too many requests.' }, headers: { 'retry-after': '30' } };
    let tree = page();
    const weekButton = nodes(cardNode(tree, card('week').title)).find((n) => n.type === 'button')!;
    await click(weekButton);
    expect(JSON.parse(String(requests[0].init.body)).text).toBe(card('week').handleIt);
    expect(h.toasts.error).toEqual(['Too many requests. Try again in 30s.']);
    expect(h.toasts.success).toEqual([]);
    expect(nav.pushed).toEqual([]);
    tree = page();
    expect(nodes(cardNode(tree, card('week').title)).find((n) => n.type === 'button')!.props.disabled).toBe(false);
  });
});
