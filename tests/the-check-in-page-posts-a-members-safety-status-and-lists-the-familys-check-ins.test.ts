// components/family/check-in-view.tsx — the family Check-in page. A member
// types where they are and a note (both optional), taps one of four statuses
// (Safe, On my way, Arrived, Need help) and a safety_check_ins row is written
// with the device's coordinates when the browser gives them. Below, the feed
// lists the check-ins the viewer may read, each with a map link when it
// carries coordinates and, on the viewer's own, a delete button that asks
// first.
//
// The REAL CheckInView, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, app context, toast, confirm, the locale provider, the
// browser's geolocation and the UI primitives (plain host elements).
//
// safety_check_ins is not in the realtime publication
// (lib/realtime/published-tables.ts), so the real hook never re-reads on its
// own: the screen changes only when the component asks it to.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { REALTIME_TABLES } from '@/lib/realtime/published-tables';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness confirm, recording what the user was asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: { title: string; body?: string }) => { asked.push(question); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { CheckInView } = await import('@/components/family/check-in-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TABLE = 'safety_check_ins';
const FAMILY_ID = '0f0f0f0f-0000-4000-8000-000000000001';
const NOW = Date.parse('2026-10-10T15:00:00Z');
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

type Geo = { getCurrentPosition: (ok: (p: { coords: { latitude: number; longitude: number } }) => void, no: () => void, opts?: unknown) => void };
function stubGeolocation(geo: Geo | undefined) {
  vi.stubGlobal('navigator', { ...(globalThis.navigator ?? {}), geolocation: geo });
}

function checkIn(id: string, over: Record<string, unknown> = {}) {
  return {
    id, family_id: FAMILY_ID, member_id: 'member-1', created_by: 'user-1', status: 'safe',
    place_label: null, note: null, latitude: null, longitude: null,
    created_at: new Date(NOW - 30 * 60_000).toISOString(), ...over,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  asked.length = 0;
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  h.app.userId = 'user-1';
  Object.assign(h.app, { role: 'parent' });
  stubGeolocation(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(CheckInView));
const inputs = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'input');
function input(tree: ReactNode, placeholder: string): Node {
  const found = inputs(tree).filter((node) => node.props.placeholder === placeholder);
  expect(found).toHaveLength(1);
  return found[0];
}
const statusButton = (tree: ReactNode, label: string) => byName(tree, new RegExp(`${label}$`), 'button');
const STATUS_LABELS = ['Safe', 'On my way', 'Arrived', 'Need help'];
const PLACE = 'checkIn.whereAreYouOptional';
const NOTE = 'checkIn.addANoteOptional';

describe('the check-in page', () => {
  it('is fed by a table the realtime publication does not carry, so only the component can change the screen', () => {
    expect(REALTIME_TABLES.has(TABLE)).toBe(false);
  });

  it('CONTROL-CA54E568C05E the "Where are you?" field holds what the member types and sends it, trimmed, as the place of the check-in', async () => {
    let tree = screen();
    const place = input(tree, t(PLACE));
    expect(t(PLACE)).not.toBe(PLACE);
    expect(place.props.value).toBe('');
    change(place, '  Riverside library  ');
    tree = screen();
    expect(input(tree, t(PLACE)).props.value).toBe('  Riverside library  ');

    await click(statusButton(tree, 'Arrived'));
    const rows = db.table(TABLE);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ place_label: 'Riverside library', note: null, status: 'arrived' });
    // The composer is cleared after a check-in lands.
    expect(input(screen(), t(PLACE)).props.value).toBe('');
  });

  it('CONTROL-62B3147D2AEC the note field holds what the member types and sends it, trimmed, as the note of the check-in', async () => {
    let tree = screen();
    const note = input(tree, t(NOTE));
    expect(t(NOTE)).not.toBe(NOTE);
    change(note, ' Back by six ');
    tree = screen();
    expect(input(tree, t(NOTE)).props.value).toBe(' Back by six ');

    await click(statusButton(tree, 'On my way'));
    expect(db.table(TABLE)[0]).toMatchObject({ note: 'Back by six', place_label: null, status: 'on_my_way' });
    expect(input(screen(), t(NOTE)).props.value).toBe('');
  });

  it('CONTROL-B2DF36E1C40F each status button posts that status for the member with the device coordinates, and toasts', async () => {
    let tree = screen();
    expect(allByName(tree, /(Safe|On my way|Arrived|Need help)$/, 'button').map((b) => STATUS_LABELS.find((label) => text(b).endsWith(label)))).toEqual(STATUS_LABELS);
    expect(has(tree, t('checkIn.noCheckInsYet'))).toBe(true);
    stubGeolocation({ getCurrentPosition: (ok) => ok({ coords: { latitude: 51.5, longitude: -0.12 } }) });

    change(input(tree, t(PLACE)), 'School gate');
    tree = screen();
    await click(statusButton(tree, 'Need help'));

    const rows = db.table(TABLE);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      family_id: FAMILY_ID, member_id: 'member-1', created_by: 'user-1', status: 'need_help',
      place_label: 'School gate', latitude: 51.5, longitude: -0.12,
    });
    expect(h.toasts.success).toEqual([t('checkInView.checkedIn')]);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-B2DF36E1C40F the status buttons are all disabled while a check-in is being sent, and enabled again after', async () => {
    let release: (() => void) | null = null;
    stubGeolocation({ getCurrentPosition: (_ok, no) => { release = no; } });
    let tree = screen();
    for (const label of STATUS_LABELS) expect(statusButton(tree, label).props.disabled).toBe(false);

    const pending = (statusButton(tree, 'Safe').props.onClick as () => Promise<void>)();
    tree = screen();
    expect(STATUS_LABELS.map((label) => statusButton(tree, label).props.disabled)).toEqual([true, true, true, true]);
    expect(db.table(TABLE)).toHaveLength(0);

    expect(release).not.toBeNull();
    release!();
    await pending;
    await settle();
    tree = screen();
    expect(STATUS_LABELS.map((label) => statusButton(tree, label).props.disabled)).toEqual([false, false, false, false]);
    // Without coordinates the check-in still lands, with none attached.
    expect(db.table(TABLE)[0]).toMatchObject({ status: 'safe', latitude: null, longitude: null });
  });

  it('CONTROL-B2DF36E1C40F a refused check-in shows the error and keeps what the member typed', async () => {
    faultOn = (table, calls) => (table === TABLE && calls.some((c) => c.method === 'insert') ? fail : null);
    let tree = screen();
    change(input(tree, t(PLACE)), 'Park');
    change(input(screen(), t(NOTE)), 'With Ben');
    tree = screen();
    await click(statusButton(tree, 'Safe'));
    expect(h.toasts.error).toEqual([failed]);
    expect(h.toasts.success).toEqual([]);
    expect(db.table(TABLE)).toHaveLength(0);
    tree = screen();
    expect(input(tree, t(PLACE)).props.value).toBe('Park');
    expect(input(tree, t(NOTE)).props.value).toBe('With Ben');
    expect(statusButton(tree, 'Safe').props.disabled).toBe(false);
  });

  it('CONTROL-BF39CECEED7B a failed read shows the load error, and its retry re-reads the check-ins and shows them', async () => {
    db.seed(TABLE, [checkIn('c-1', { place_label: 'Office' })]);
    h.rows[TABLE] = [];
    h.readErrors[TABLE] = 'read failed';
    let tree = screen();
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(text(alert!)).toContain(t('checkInView.couldNotLoadFamilyCheck'));
    expect(has(tree, 'Office')).toBe(false);

    await click(byName(alert!, 'Try again', 'button'));
    expect(h.refreshes).toEqual([TABLE]);
    tree = screen();
    expect(nodes(tree).some((node) => node.props.role === 'alert')).toBe(false);
    expect(has(tree, 'Office')).toBe(true);
  });

  it('CONTROL-C863B444B3AB a check-in with coordinates has a map link that opens Google Maps at that point in a new tab; one without has none', () => {
    db.seed(TABLE, [
      checkIn('c-geo', { latitude: 40.7128, longitude: -74.006, place_label: 'Station' }),
      checkIn('c-plain', { member_id: 'member-2', created_by: 'user-2', place_label: 'Home', created_at: new Date(NOW - 5 * 60_000).toISOString() }),
    ]);
    const tree = screen();
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    expect(links[0].props.href).toBe('https://maps.google.com/?q=40.7128,-74.006');
    expect(links[0].props.target).toBe('_blank');
    expect(String(links[0].props.rel)).toContain('noreferrer');
    expect(text(links[0]).trim()).toBe('map');
    expect(has(tree, 'Station')).toBe(true);
    expect(has(tree, 'Home')).toBe(true);
  });

  it('CONTROL-8522F5E9116A the delete button on the member\'s own check-in asks first, and deletes it', async () => {
    db.seed(TABLE, [
      checkIn('c-mine', { place_label: 'Gym' }),
      checkIn('c-ben', { member_id: 'member-2', created_by: 'user-2', place_label: 'Pool' }),
    ]);
    const tree = screen();
    // Only the viewer's own check-in carries a delete button.
    const deletes = allByName(tree, t('checkInView.delete'), 'button');
    expect(deletes).toHaveLength(1);

    // Declining the question leaves it in place.
    h.confirmAnswer = false;
    await click(deletes[0]);
    expect(asked).toEqual([{ title: t('checkInView.deleteCheckInQ'), body: t('confirm.cannotBeUndone') }]);
    expect(db.table(TABLE).map((r) => r.id)).toEqual(['c-mine', 'c-ben']);

    h.confirmAnswer = true;
    await click(byName(screen(), t('checkInView.delete'), 'button'));
    expect(db.table(TABLE).map((r) => r.id)).toEqual(['c-ben']);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-8522F5E9116A a delete the database filters out or refuses says it was not saved', async () => {
    db.seed(TABLE, [checkIn('c-mine', { place_label: 'Gym' })]);
    const tree = screen();
    // Gone before the tap lands: RLS-filtered deletes answer the same way, an empty list.
    db.replace(TABLE, []);
    await click(byName(tree, t('checkInView.delete'), 'button'));
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);

    db.seed(TABLE, [checkIn('c-mine', { place_label: 'Gym' })]);
    faultOn = (table, calls) => (table === TABLE && calls.some((c) => c.method === 'delete') ? fail : null);
    await click(byName(screen(), t('checkInView.delete'), 'button'));
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved'), failed]);
    expect(db.table(TABLE)).toHaveLength(1);
  });

  it('CONTROL-B2DF36E1C40F a posted check-in appears in the feed straight away, without waiting for a reload', async () => {
    let tree = screen();
    expect(has(tree, t('checkIn.noCheckInsYet'))).toBe(true);
    change(input(tree, t(PLACE)), 'School gate');
    tree = screen();
    await click(statusButton(tree, 'Need help'));
    expect(db.table(TABLE)).toHaveLength(1);

    tree = screen();
    expect(has(tree, t('checkIn.noCheckInsYet'))).toBe(false);
    expect(has(tree, 'School gate')).toBe(true);
    expect(nodes(tree).some((node) => node.type === 'span' && text(node).endsWith('Need help'))).toBe(true);
    expect(allByName(tree, t('checkInView.delete'), 'button')).toHaveLength(1);
  });

  it('CONTROL-8522F5E9116A a deleted check-in leaves the feed straight away, and the other check-ins stay', async () => {
    db.seed(TABLE, [
      checkIn('c-mine', { place_label: 'Gym' }),
      checkIn('c-ben', { member_id: 'member-2', created_by: 'user-2', place_label: 'Pool' }),
    ]);
    let tree = screen();
    expect(has(tree, 'Gym')).toBe(true);
    await click(byName(tree, t('checkInView.delete'), 'button'));
    expect(db.table(TABLE).map((r) => r.id)).toEqual(['c-ben']);

    tree = screen();
    expect(has(tree, 'Gym')).toBe(false);
    expect(has(tree, 'Pool')).toBe(true);
    expect(allByName(tree, t('checkInView.delete'), 'button')).toHaveLength(0);
  });
});
