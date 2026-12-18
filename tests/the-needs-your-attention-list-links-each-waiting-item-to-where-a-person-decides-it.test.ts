// components/concierge/needs-attention.tsx — "Needs your attention", the one
// ranked list of what is waiting on a person (Home and /dashboard/needs-you).
// Its own controls are links: the header "See all", the "+N more · See all"
// line under the list, and each item's card, which is either one whole-card
// link with a call to action, or (when a manager can decide it in place) a
// title link beside the one-tap buttons, because a button cannot sit inside a
// link.
//
// The REAL NeedsAttention and its real row actions, rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// server action modules, the router, next/link (a plain <a>), toast and the
// locale provider. The items are built by the real mappers the pages use.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import {
  factSuggestionToNeed, inboxMessageToNeed, parentApprovalToNeed, recommendationToNeed, renewalToNeed,
} from '@/lib/home/needs-sources';
import type { NeedItem } from '@/lib/home/needs-attention';
import { allByName, byName, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const boundary = vi.hoisted(() => ({
  spend: [] as unknown[],
  recommendations: [] as unknown[],
  confirmed: [] as unknown[],
  archived: [] as unknown[],
  refreshed: 0,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => { boundary.refreshed += 1; }, push: () => {} }) }));
vi.mock('@/app/(app)/wallet/actions', () => ({
  decideSpendRequestAction: async (input: unknown) => { boundary.spend.push(input); return { ok: true }; },
  decideAllowanceRequestAction: async () => ({ ok: true }),
}));
vi.mock('@/app/(app)/dashboard/approvals-actions', () => ({ decideApproval: async () => ({ ok: true }), editAndApproveApproval: async () => ({ ok: true }) }));
vi.mock('@/app/(app)/dashboard/needs-you/actions', () => ({
  confirmFactSuggestionAction: async (id: string) => { boundary.confirmed.push(id); return { ok: true }; },
  dismissFactSuggestionAction: async () => ({ ok: true }),
  archiveInboxMessageAction: async (id: string) => { boundary.archived.push(id); return { ok: true }; },
}));
vi.mock('@/lib/family/actions', () => ({
  deleteFamilyRecord: async () => ({ ok: true }),
  setRecommendationStatus: async (id: string, status: string) => { boundary.recommendations.push([id, status]); return { ok: true as const }; },
  resolveAutomationRun: async () => ({ ok: true }),
}));

const { NeedsAttention } = await import('@/components/concierge/needs-attention');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const reader = { t, locale: 'en-US' };

const SPEND = '11111111-1111-4111-8111-111111111111';
const MONEY = parentApprovalToNeed({ id: SPEND, kind: 'card_spend', amount_cents: 1250, created_at: '2026-10-13T09:00:00Z' }, reader as never);
const RECOMMENDATION = recommendationToNeed({ id: 'rec-7', title: 'Service the boiler', priority: 'normal', cta_href: '/dashboard/renewals', created_at: '2026-10-12T09:00:00Z' });
const FACT = factSuggestionToNeed({ id: 'fact-3', label: 'Dentist', value: 'Dr. Lin', created_at: '2026-10-11T09:00:00Z' }, new Date('2026-10-14T10:00:00Z'))!;
const INBOX = inboxMessageToNeed({
  id: 'msg-9', direction: 'inbound', from_addr: 'school@example.test', subject: 'Field trip form', ai_summary: null, body: null,
  ai_intent: 'personal', status: 'new', occurred_at: '2026-10-10T09:00:00Z',
})!;
const RENEWAL = renewalToNeed({ id: 'ren-1', title: 'Passport', expires_at: '2026-10-20', reminder_days: 14, status: 'active', created_at: '2026-10-01T09:00:00Z' }, '2026-10-14')!;

type Props = Partial<Parameters<typeof NeedsAttention>[0]>;
function list(props: Props = {}): ReactNode {
  return render(h.hooks, createElement(NeedsAttention, {
    items: [MONEY, RECOMMENDATION, FACT, INBOX, RENEWAL],
    more: 0,
    headline: '5 things need you',
    approvals: {},
    moneyApprovalKinds: { [SPEND]: 'card_spend' },
    recommendationBodies: { 'rec-7': 'Book the annual service before winter\nThe last one was in 2024.' },
    canDecide: true,
    ...props,
  }));
}

const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
const rows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li');
/** The row (<li>) that holds a given item's title. */
function row(tree: ReactNode, item: NeedItem): Node {
  const found = rows(tree).filter((li) => nodes(li).some((node) => node.type === 'p' && text(node) === item.title));
  expect(found).toHaveLength(1);
  return found[0];
}
/** The page a same-app href lands on, with its #fragment dropped. */
const routeExists = (href: string) => existsSync(`app/(app)${href.split('#')[0]}/page.tsx`);
const buttonsIn = (node: Node) => nodes(node).filter((n) => n.type === 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  boundary.spend = []; boundary.recommendations = []; boundary.confirmed = []; boundary.archived = []; boundary.refreshed = 0;
});
afterEach(() => { vi.restoreAllMocks(); });

describe('components/concierge/needs-attention.tsx — the Needs your attention list', () => {
  it('CONTROL-57400A8246EC the header See all link opens the full, uncapped list, and is absent where no full list is named', () => {
    const tree = list({ seeAllHref: '/dashboard/needs-you' });
    const heading = nodes(tree).find((node) => node.type === 'h2');
    expect(text(heading)).toBe('Needs your attention');
    const seeAll = byName(tree, 'See all', 'a');
    expect(seeAll.props.href).toBe('/dashboard/needs-you');
    expect(routeExists('/dashboard/needs-you')).toBe(true);
    // It sits in the header, next to the heading, not in the list.
    const header = nodes(tree).find((node) => node.type === 'div' && nodes(node).includes(heading!) && nodes(node).includes(seeAll));
    expect(header).toBeTruthy();
    expect(rows(tree).some((li) => nodes(li).includes(seeAll))).toBe(false);

    // /dashboard/needs-you renders the same list with no seeAllHref: no link to itself.
    const full = list();
    expect(allByName(full, /See all/, 'a')).toHaveLength(0);
  });

  it('CONTROL-7BB66E55FA48 a money approval a manager can decide: its title links to the wallet page, beside Approve / Decline that act on that request', async () => {
    const tree = list();
    const li = row(tree, MONEY);
    const rowLinks = links(li);
    expect(rowLinks).toHaveLength(1);
    const link = rowLinks[0];
    expect(link.props.href).toBe('/wallet/cards');
    expect(routeExists('/wallet/cards')).toBe(true);
    expect(text(link)).toBe(`${MONEY.title}${t('needsAttention.subtitleApproval')}`);
    expect(MONEY.title).toContain('Card purchase');
    // No button nests in the link; the decision buttons are its siblings.
    expect(buttonsIn(link)).toHaveLength(0);
    expect(buttonsIn(li).map((b) => b.props['aria-label'])).toEqual(['Approve', 'Decline']);

    await click(byName(li, 'Approve', 'button'));
    expect(boundary.spend).toEqual([{ approvalId: SPEND, decision: 'approved' }]);
  });

  it('CONTROL-7B8A7C88CAF5 a recommendation a manager can decide: its title links to where it was suggested, with the first line of its reasoning, beside Accept / Dismiss', async () => {
    const tree = list();
    const li = row(tree, RECOMMENDATION);
    const rowLinks = links(li);
    expect(rowLinks).toHaveLength(1);
    const link = rowLinks[0];
    expect(link.props.href).toBe('/dashboard/renewals');
    expect(routeExists('/dashboard/renewals')).toBe(true);
    expect(text(link)).toBe('Service the boilerBook the annual service before winter');
    expect(has(link, 'The last one was in 2024.')).toBe(false);
    expect(buttonsIn(link)).toHaveLength(0);
    expect(buttonsIn(li).map((b) => text(b).trim())).toEqual(['Accept', 'Dismiss']);

    await click(byName(li, 'Accept', 'button'));
    expect(boundary.recommendations).toEqual([['rec-7', 'accepted']]);
    expect(boundary.refreshed).toBe(1);
  });

  it('CONTROL-58CE4059C47E a memory Bubaly inferred: its title links to the suggestion in the playbook, beside Confirm / Dismiss', async () => {
    const tree = list();
    const li = row(tree, FACT);
    const rowLinks = links(li);
    expect(rowLinks).toHaveLength(1);
    const link = rowLinks[0];
    expect(link.props.href).toBe('/dashboard/playbook#suggestion-fact-3');
    expect(routeExists(link.props.href as string)).toBe(true);
    expect(text(link)).toBe(`Dentist: Dr. Lin${t('needsAttention.subtitleFactSuggestion')}`);
    expect(buttonsIn(link)).toHaveLength(0);
    expect(buttonsIn(li).map((b) => text(b).trim())).toEqual(['Confirm', 'Dismiss']);

    await click(byName(li, 'Confirm', 'button'));
    expect(boundary.confirmed).toEqual(['fact-3']);
    expect(h.toasts.success).toEqual(['Saved to family memory']);
    expect(has(row(list(), FACT), 'Saved to family memory')).toBe(true);
  });

  it('CONTROL-B4F59D050D61 a message waiting for an answer: its title links to the message in the Contact Center, beside Reply (same place) and Archive', async () => {
    const tree = list();
    const li = row(tree, INBOX);
    const rowLinks = links(li);
    expect(rowLinks).toHaveLength(2);
    const [title, reply] = rowLinks;
    expect(title.props.href).toBe('/dashboard/contact-center#inbox-message-msg-9');
    expect(routeExists(title.props.href as string)).toBe(true);
    expect(text(title)).toBe(`Reply to school@example.test — Field trip form${t('needsAttention.subtitleInboxMessage')}`);
    expect(buttonsIn(title)).toHaveLength(0);
    expect(text(reply).trim()).toBe('Reply');
    expect(reply.props.href).toBe(title.props.href);

    await click(byName(li, 'Archive', 'button'));
    expect(boundary.archived).toEqual(['msg-9']);
    expect(has(row(list(), INBOX), 'Archived')).toBe(true);
  });

  it('CONTROL-259265B0ED71 an item with nothing to decide in place is one whole-card link named by its title, subtitle and call to action', () => {
    const tree = list();
    const li = row(tree, RENEWAL);
    const rowLinks = links(li);
    expect(rowLinks).toHaveLength(1);
    const card = rowLinks[0];
    expect(card.props.href).toBe('/dashboard/renewals');
    expect(text(card).trim()).toBe(`Renew Passport — due in 6d${t('needsAttention.subtitleRenewal')}${t('needsAttention.ctaRenew')}`);
    expect(buttonsIn(li)).toHaveLength(0);
    expect(String(card.props.className)).toContain('min-h-[44px]');

    // Someone who cannot decide (a kid, a guest) gets this same card for every
    // item, each with its own call to action and no decision buttons.
    const readOnly = list({ canDecide: false });
    expect(nodes(readOnly).filter((node) => node.type === 'button')).toHaveLength(0);
    const expected: Array<[NeedItem, string]> = [
      [MONEY, 'Review'], [RECOMMENDATION, 'View'], [FACT, 'Confirm'], [INBOX, 'Reply'], [RENEWAL, 'Renew'],
    ];
    const seen = expected.map(([item, cta]) => {
      const only = links(row(readOnly, item));
      expect(only).toHaveLength(1);
      expect(only[0].props.href).toBe(item.href);
      expect(text(only[0]).trim().endsWith(cta)).toBe(true);
      return cta;
    });
    expect(seen).toHaveLength(5);
  });

  it('CONTROL-BAEAAEFFD3A1 the +N more line links to the full list when one is named, says the count right, and is plain text where there is none', () => {
    const many = list({ more: 3, seeAllHref: '/dashboard/needs-you' });
    const line = byName(many, '+3 more items need you. See all', 'a');
    expect(line.props.href).toBe('/dashboard/needs-you');
    // Outside every row: it is the list's footer, not an item.
    expect(rows(many).some((li) => nodes(li).includes(line))).toBe(false);
    expect(allByName(many, /See all/, 'a')).toHaveLength(2);

    const one = list({ more: 1, seeAllHref: '/dashboard/needs-you' });
    expect(byName(one, '+1 more item needs you. See all', 'a').props.href).toBe('/dashboard/needs-you');

    const none = list({ more: 0, seeAllHref: '/dashboard/needs-you' });
    expect(allByName(none, /more item/, 'a')).toHaveLength(0);

    const noFullList = list({ more: 2 });
    expect(allByName(noFullList, /more item/, 'a')).toHaveLength(0);
    expect(has(noFullList, '+2 more items need you.')).toBe(true);
  });
});
