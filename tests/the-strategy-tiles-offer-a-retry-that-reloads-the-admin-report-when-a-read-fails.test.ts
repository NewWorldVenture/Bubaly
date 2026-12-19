// components/admin/strategy-metric-tiles.tsx — the four tiles on /admin/reports
// the strategy is judged on (rework, decision compression, recorded paid
// activations, referral coefficient). It has ONE control: the "Try again" link
// a tile shows when ITS read failed. It is a plain link to /admin/reports, so
// activating it asks the server for the report again; the route is
// `force-dynamic`, so that request re-reads the ledgers.
//
// Nothing here writes, and the whole /admin tree is behind the super-admin
// layout, so there is no role to refuse inside the component.
//
// What is real: the report page (app/(app)/admin/reports/page.tsx), the tiles,
// `loadStrategyMetrics` and every reader under it. The module boundaries that
// are stood in for are the service client (an InMemorySupabase, with
// `h.fault` answering for a table that does not reply) and the request's
// locale (the real catalogues, without next/headers).
import { existsSync } from 'node:fs';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { InMemorySupabase } from './helpers/in-memory-supabase';
import { FIRST_VALUE_MILESTONE } from '@/lib/analytics/activation';
import { getRawMessages, translate } from '@/lib/i18n/messages';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const request = vi.hoisted(() => ({ locale: 'en-US' }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/server', async () => {
  const { clientFor } = await import('./helpers/module-harness');
  return { createServiceClient: () => clientFor(h), describeConfiguredServiceKey: () => null };
});
vi.mock('@/lib/i18n/server', async () => {
  const messages = await import('@/lib/i18n/messages');
  return {
    getLocaleContext: async () => ({ locale: { code: request.locale } }),
    getTranslations: async () => (key: string, params?: Record<string, string | number>) =>
      messages.translate(messages.getRawMessages(request.locale as never), key, params),
  };
});

// ── the report, as the server renders it ─────────────────────────────────────

type Props = Record<string, unknown>;
type ServerComponent = (props: Props) => Promise<ReactNode>;

/** Await every async server component, as the App Router does before it sends the page. */
async function awaited(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(awaited));
  if (!isValidElement<Props>(node)) return node;
  if (typeof node.type === 'function' && node.type.constructor.name === 'AsyncFunction') {
    return awaited(await (node.type as ServerComponent)(node.props));
  }
  const children = node.props.children as ReactNode;
  if (children === undefined) return node;
  return { ...node, props: { ...node.props, children: await awaited(children) } } as ReactElement;
}

/** Every route a link on this page may name, by href. A link to anywhere else fails `follow`. */
const ROUTES = {
  '/admin/reports': { file: 'app/(app)/admin/reports/page.tsx', load: () => import('@/app/(app)/admin/reports/page') },
} as const;

/** What the server answers for a GET of `href`: the route's page, rendered afresh. */
async function open(href: string): Promise<ReactNode> {
  expect(Object.keys(ROUTES)).toContain(href);
  const route = ROUTES[href as keyof typeof ROUTES];
  expect(existsSync(route.file)).toBe(true);
  const page = await route.load();
  // Not cached: each request runs the reads again, which is what makes a
  // link back to the same address a retry at all.
  expect(page.dynamic).toBe('force-dynamic');
  return render(h.hooks, (await awaited(await page.default())) as ReactElement);
}

/**
 * Activate a link the way a browser does. It must be a plain anchor — no
 * click handler to swallow the navigation, no new tab, no download — so the
 * browser requests its href and shows what the server answers.
 */
async function follow(link: Node): Promise<ReactNode> {
  expect(link.type).toBe('a');
  expect(link.props.onClick).toBeUndefined();
  expect(link.props.target).toBeUndefined();
  expect(link.props.download).toBeUndefined();
  expect(link.props['aria-disabled']).toBeUndefined();
  return open(String(link.props.href));
}

/** The card of one strategy tile, found by the tile's own label. */
function tile(tree: ReactNode, label: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div'
    && String(node.props.className).includes('glass-card')
    && nodes(node).some((inner) => inner.type === 'p' && text(inner) === label));
  expect(cards, `one tile labelled "${label}"`).toHaveLength(1);
  return cards[0];
}

/** The tile's headline: the number, "Not enough data yet", or "Unavailable". */
function headline(card: Node): Node {
  const lines = nodes(card).filter((node) => node.type === 'p' && String(node.props.className).includes('leading-none'));
  expect(lines).toHaveLength(1);
  return lines[0];
}

const retries = (tree: ReactNode) => allByName(tree, 'Try again', 'a');
const readsOf = (table: string) => h.calls.filter((call) => call.table === table).length;

// ── fixture ──────────────────────────────────────────────────────────────────

const FAMILY = '0f0f0f0f-0000-4000-8000-0000000000f1';
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

/** A platform with something on every ledger, so each tile has a number to show. */
function seedLedgers(db: InMemorySupabase) {
  // Rework: four finished runs, one of them failed → 25%.
  db.seed('family_automation_runs', [
    { id: 'run-1', request_id: null, state: 'completed', created_at: daysAgo(1) },
    { id: 'run-2', request_id: null, state: 'completed', created_at: daysAgo(2) },
    { id: 'run-3', request_id: null, state: 'completed', created_at: daysAgo(3) },
    { id: 'run-4', request_id: null, state: 'failed', created_at: daysAgo(4) },
  ]);
  // Decision compression: ten signals against two decided approvals → 5 per decision.
  db.seed('family_signals', Array.from({ length: 10 }, (_, index) => ({ id: `signal-${index}`, created_at: daysAgo(2) })));
  db.seed('approval_requests', [
    { id: 'approval-1', decided_at: daysAgo(1) },
    { id: 'approval-2', decided_at: daysAgo(2) },
  ]);
  // Paid activations: one household past first value, recorded by its own member, not paying → 0%.
  db.seed('activation_events', [
    { id: 'activation-1', user_id: 'user-9', family_id: FAMILY, session_id: FAMILY, milestone: FIRST_VALUE_MILESTONE, created_at: daysAgo(3) },
  ]);
  db.seed('family_members', [{ id: 'member-9', family_id: FAMILY, user_id: 'user-9' }]);
  // Referrals: four households, one arrived through a referral → 0.25; one member invited.
  db.seed('families', [
    { id: 'family-1', created_at: daysAgo(40) },
    { id: 'family-2', created_at: daysAgo(30) },
    { id: 'family-3', created_at: daysAgo(20) },
    { id: 'family-4', created_at: daysAgo(10) },
  ]);
  db.seed('referrals', [{ id: 'referral-1', status: 'converted', created_at: daysAgo(9) }]);
  db.seed('invites', [{ id: 'invite-1', status: 'accepted', created_at: daysAgo(8) }]);
}

const TILES = {
  rework: {
    label: 'Rework rate', table: 'family_automation_runs', failure: 'The run ledger did not answer.',
    value: '25%', detail: 'of 4 finished runs needed rework',
  },
  compression: {
    label: 'Decision compression', table: 'family_signals', failure: 'The signal counts did not answer.',
    value: '5 per decision', detail: '10 signals, 2 decisions',
  },
  conversion: {
    label: 'Recorded paid activations after first value', table: 'activation_events',
    failure: 'First-value, subscription or paid-activation records could not be read.',
    value: '0%', detail: '0 of 1 families past first value',
  },
  referrals: {
    label: 'Referral coefficient', table: 'referrals', failure: 'The referral ledger did not answer.',
    value: '0.25', detail: '1 of 4 households joined through a referral · 1 members invited into existing households',
  },
} as const;
type TileKey = keyof typeof TILES;
const KEYS = ['rework', 'compression', 'conversion', 'referrals'] as const satisfies readonly TileKey[];

/** The named tables stop answering; every other read is the database's own. */
function failing(...tables: string[]) {
  h.fault = (table) => (tables.includes(table) ? { message: `relation "public.${table}" does not exist`, code: '42P01' } : null);
}

const logged = vi.spyOn(console, 'error');
const warned = vi.spyOn(console, 'warn');

beforeEach(() => {
  resetHookSlots(h.hooks);
  const db = new InMemorySupabase();
  seedLedgers(db);
  h.db = db;
  h.fault = null;
  h.calls = [];
  request.locale = 'en-US';
  logged.mockReset().mockImplementation(() => {});
  warned.mockReset().mockImplementation(() => {});
});
afterEach(() => {
  h.fault = null;
  request.locale = 'en-US';
});

describe('the strategy tiles on the admin report', () => {
  it('show a number on every tile and no Try again link when every ledger answers', async () => {
    const tree = await open('/admin/reports');
    expect(text(tree)).toContain('What the product is judged on');
    expect(retries(tree)).toHaveLength(0);
    expect(KEYS.map((key) => text(headline(tile(tree, TILES[key].label))))).toEqual(['25%', '5 per decision', '0%', '0.25']);
    expect(KEYS.map((key) => text(tile(tree, TILES[key].label)).includes(TILES[key].detail))).toEqual([true, true, true, true]);
    expect(text(tree)).not.toContain('Unavailable');
    expect(logged).not.toHaveBeenCalled();
  });

  it.each(KEYS)('CONTROL-18452224D121 the %s tile whose read failed offers a Try again link, and following it reloads the report and shows the number', async (key) => {
    const { label, table, failure, value, detail } = TILES[key];
    failing(table);
    const broken = await open('/admin/reports');

    // The failure is on the tile it belongs to, in words, and never as a zero.
    const card = tile(broken, label);
    expect(text(headline(card))).toBe('Unavailable');
    expect(String(headline(card).props.className)).toContain('text-danger');
    expect(text(card)).toContain(failure);
    expect(text(card)).not.toContain(value);
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/^\[metric\] .+ read failed$/), expect.anything());

    // One link on the whole report, inside that tile, named for what it does.
    const links = retries(broken);
    expect(links).toHaveLength(1);
    const link = byName(card, 'Try again', 'a');
    expect(link).toBe(links[0]);
    expect(link.props.href).toBe('/admin/reports');
    // The three tiles whose reads answered still report.
    const others = KEYS.filter((other) => other !== key);
    expect(others).toHaveLength(3);
    expect(others.map((other) => text(headline(tile(broken, TILES[other].label))))).toEqual(others.map((other) => TILES[other].value));

    // The ledger comes back; the admin follows the link.
    h.fault = null;
    const readsBefore = readsOf(table);
    expect(readsBefore).toBeGreaterThan(0);
    const reloaded = await follow(link);

    expect(readsOf(table)).toBeGreaterThan(readsBefore);
    const mended = tile(reloaded, label);
    expect(text(headline(mended))).toBe(value);
    expect(String(headline(mended).props.className)).not.toContain('text-danger');
    expect(text(mended)).toContain(detail);
    expect(text(mended)).not.toContain(failure);
    expect(retries(reloaded)).toHaveLength(0);
    expect(text(reloaded)).not.toContain('Unavailable');
  });

  it('CONTROL-18452224D121 following Try again while the ledger is still down reads it again and says unavailable again, with the link still there', async () => {
    failing('family_automation_runs');
    const broken = await open('/admin/reports');
    const link = byName(tile(broken, TILES.rework.label), 'Try again', 'a');
    const readsBefore = readsOf('family_automation_runs');

    const again = await follow(link);

    // A real second attempt, not the first answer shown twice.
    expect(readsOf('family_automation_runs')).toBeGreaterThan(readsBefore);
    const card = tile(again, TILES.rework.label);
    expect(text(headline(card))).toBe('Unavailable');
    expect(text(card)).toContain('The run ledger did not answer.');
    expect(text(card)).not.toContain('0%');
    const link2 = byName(card, 'Try again', 'a');
    expect(link2.props.href).toBe('/admin/reports');
    expect(retries(again)).toEqual([link2]);
  });

  it('CONTROL-18452224D121 a failed membership check takes the paid-activation tile down with its own Try again link, and the retry restores it', async () => {
    // The activation rows answered; who recorded them could not be checked.
    failing('family_members');
    const broken = await open('/admin/reports');
    const card = tile(broken, TILES.conversion.label);
    expect(text(headline(card))).toBe('Unavailable');
    expect(text(card)).toContain(TILES.conversion.failure);
    const link = byName(card, 'Try again', 'a');
    expect(retries(broken)).toEqual([link]);

    h.fault = null;
    const reloaded = await follow(link);
    expect(text(headline(tile(reloaded, TILES.conversion.label)))).toBe('0%');
    expect(retries(reloaded)).toHaveLength(0);
  });

  it('CONTROL-18452224D121 four failed reads give four Try again links, one in each tile, all back to the report', async () => {
    failing('family_automation_runs', 'family_signals', 'activation_events', 'referrals');
    const broken = await open('/admin/reports');
    const links = retries(broken);
    expect(links).toHaveLength(4);
    expect(links.map((link) => link.props.href)).toEqual(['/admin/reports', '/admin/reports', '/admin/reports', '/admin/reports']);
    expect(KEYS.map((key) => byName(tile(broken, TILES[key].label), 'Try again', 'a'))).toEqual(links);
    expect(KEYS.map((key) => text(headline(tile(broken, TILES[key].label))))).toEqual(['Unavailable', 'Unavailable', 'Unavailable', 'Unavailable']);

    // Any one of them retries all four.
    h.fault = null;
    const reloaded = await follow(links[3]);
    expect(retries(reloaded)).toHaveLength(0);
    expect(KEYS.map((key) => text(headline(tile(reloaded, TILES[key].label))))).toEqual(['25%', '5 per decision', '0%', '0.25']);
  });

  it('CONTROL-18452224D121 a tile with nothing to measure yet says so and offers no Try again, because nothing failed', async () => {
    h.db = new InMemorySupabase();
    const tree = await open('/admin/reports');
    expect(retries(tree)).toHaveLength(0);
    expect(KEYS.map((key) => text(headline(tile(tree, TILES[key].label))))).toEqual([
      'Not enough data yet', 'Not enough data yet', 'Not enough data yet', 'Not enough data yet',
    ]);
    expect(text(tile(tree, TILES.rework.label))).toContain('No run has finished in this window.');
    expect(text(tile(tree, TILES.compression.label))).toContain('No signals in this window.');
    expect(text(tile(tree, TILES.conversion.label))).toContain('No family has reached first value yet.');
    expect(text(tile(tree, TILES.referrals.label))).toContain('No households to divide by.');
    expect(text(tree)).not.toContain('Unavailable');
  });

  it.each([
    ['en-US', 'Try again'],
    ['de-DE', 'Erneut versuchen'],
    ['es-ES', 'Inténtalo de nuevo'],
    ['fr-FR', 'Réessayer'],
    ['it-IT', 'Riprova'],
    ['nl-NL', 'Probeer opnieuw'],
    ['pt-PT', 'Tentar novamente'],
  ] as const)('CONTROL-18452224D121 the retry link is named in the reader’s language (%s) and still reloads the report', async (locale, name) => {
    request.locale = locale;
    failing('referrals');
    const broken = await open('/admin/reports');
    const catalogue = getRawMessages(locale as never);
    const label = translate(catalogue, 'strategyMetrics.referralCoefficient');
    expect(label).not.toBe('strategyMetrics.referralCoefficient');

    const card = tile(broken, label);
    const links = allByName(broken, name, 'a');
    expect(links).toHaveLength(1);
    expect(nodes(card)).toContain(links[0]);
    expect(links[0].props.href).toBe('/admin/reports');
    expect(text(headline(card))).toBe(translate(catalogue, 'strategyMetrics.unavailable'));
    expect(text(card)).toContain(translate(catalogue, 'strategyMetrics.theReferralLedgerDidNotAnswer'));
    expect(text(card)).not.toContain('timeSaved.tryAgain');

    h.fault = null;
    const reloaded = await follow(links[0]);
    expect(allByName(reloaded, name, 'a')).toHaveLength(0);
    expect(text(headline(tile(reloaded, label)))).toBe('0.25');
  });
});
