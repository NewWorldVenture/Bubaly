// components/moments/home-moment-card.tsx — the Home "Get ready" banner. It
// shows the single most imminent moment that needs prep (within ~36h) as one
// link to Moments, and beside it either a one-tap "Remind me" button (when the
// moment has a step that can become a reminder) or a chevron link to Moments.
//
// The REAL HomeMomentCard, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider,
// next/link and the reminder server action.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, click, has, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ createMomentReminderAction: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/dashboard/moment-actions', () => ({
  createMomentReminderAction: action.createMomentReminderAction,
  setMomentPrepDoneAction: vi.fn(), addMomentGroceryAction: vi.fn(), removeMomentGroceryAction: vi.fn(),
}));

const { HomeMomentCard } = await import('@/components/moments/home-moment-card');

const NOW = '2026-10-10T15:00:00.000Z';
const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };

// A timed sports event with a place: leave-by is 35 min before the start.
const SOCCER = {
  id: 'event-soccer', family_id: FAMILY, title: 'Soccer game', category: 'sports', location: 'Riverside Field',
  starts_at: '2026-10-10T18:00:00.000Z', ends_at: '2026-10-10T19:30:00.000Z', all_day: false, description: null,
};
// A school event with no place: no leave-by, so the reminder is the packing step.
const CONCERT = {
  id: 'event-concert', family_id: FAMILY, title: 'School concert', category: null, location: null,
  starts_at: '2026-10-11T18:00:00.000Z', ends_at: '2026-10-11T19:00:00.000Z', all_day: false, description: null,
};
// An appointment with no place: its only step (bring records) is not a reminder.
const DENTIST = {
  id: 'event-dentist', family_id: FAMILY, title: 'Dentist checkup', category: null, location: null,
  starts_at: '2026-10-10T20:00:00.000Z', ends_at: '2026-10-10T21:00:00.000Z', all_day: false, description: null,
};

let db: ReturnType<typeof createInMemorySupabase>;

function seed(...events: Record<string, unknown>[]) {
  for (const event of events) db.table('calendar_events').push({ ...event });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  h.app.familyId = FAMILY;
  h.app.members = [ADA];
  h.app.selfMember = ADA;
  action.createMomentReminderAction.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(HomeMomentCard));

describe('the Home moment card', () => {
  it('CONTROL-5E9329F535A5 the banner is one link to Moments named for the moment, showing its title, when and leave-by time', () => {
    seed(SOCCER);
    const tree = screen();
    const banner = byName(tree, 'Get ready for Soccer game', 'a');
    expect(banner.props.href).toBe('/dashboard/moments');
    expect(existsSync('app/(app)/dashboard/moments/page.tsx')).toBe(true);
    const inside = text(banner);
    expect(inside).toContain('Get ready');
    expect(inside).toContain('Soccer game');
    // Leave-by is 35 minutes before the 18:00 UTC kick-off, on the family clock.
    expect(inside).toContain('Leave');
    expect(inside).toMatch(/5:25\s?PM/);
    expect(allByName(tree, 'Get ready for Soccer game')).toHaveLength(1);
  });

  it('CONTROL-29F69975976F the Remind me button sets the leave-by reminder for this moment, shows it is saving, then shows it is set', async () => {
    seed(SOCCER);
    let answer!: (value: { ok: boolean; error?: string }) => void;
    action.createMomentReminderAction.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));

    let tree = screen();
    const remind = byName(tree, 'Remind me: Leave for Soccer game', 'button');
    expect(remind.props.type).toBe('button');
    expect(remind.props.disabled).toBe(false);
    expect(text(remind)).toContain('Remind me');
    // The chevron link is not offered when a reminder is.
    expect(allByName(tree, 'Open Moments')).toHaveLength(0);

    const pending = click(remind);
    tree = screen();
    const saving = byName(tree, 'Remind me: Leave for Soccer game', 'button');
    expect(saving.props.disabled).toBe(true);
    expect(action.createMomentReminderAction).toHaveBeenCalledTimes(1);
    expect(action.createMomentReminderAction).toHaveBeenCalledWith({
      familyId: FAMILY, title: 'Leave for Soccer game', remindAtISO: '2026-10-10T17:25:00.000Z', eventId: 'event-soccer',
    });

    answer({ ok: true });
    await pending;
    tree = screen();
    const done = byName(tree, 'Reminder set', 'button');
    expect(done.props.disabled).toBe(true);
    expect(text(done)).toContain('Reminder set');
    expect(allByName(tree, /^Remind me:/)).toHaveLength(0);
    expect(h.toasts.success).toEqual(['Reminder set']);
    expect(h.toasts.error).toEqual([]);

    // A second tap on the set button does nothing more.
    await click(done);
    expect(action.createMomentReminderAction).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-29F69975976F the Remind me button offers the packing step when the moment has no leave-by, timed the night before', async () => {
    seed(CONCERT);
    action.createMomentReminderAction.mockResolvedValue({ ok: true });
    const tree = screen();
    expect(byName(tree, 'Get ready for School concert', 'a').props.href).toBe('/dashboard/moments');
    const remind = byName(tree, 'Remind me: Pack for School concert', 'button');
    await click(remind);
    expect(action.createMomentReminderAction).toHaveBeenCalledWith({
      familyId: FAMILY, title: 'Pack for School concert', remindAtISO: '2026-10-11T04:00:00.000Z', eventId: 'event-concert',
    });
    expect(byName(screen(), 'Reminder set', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-29F69975976F a refused reminder shows the server error and puts the Remind me button back', async () => {
    seed(SOCCER);
    action.createMomentReminderAction.mockResolvedValue({ ok: false, error: 'Could not set that reminder.' });
    await click(byName(screen(), 'Remind me: Leave for Soccer game', 'button'));
    expect(h.toasts.error).toEqual(['Could not set that reminder.']);
    expect(h.toasts.success).toEqual([]);
    const tree = screen();
    const again = byName(tree, 'Remind me: Leave for Soccer game', 'button');
    expect(again.props.disabled).toBe(false);
    expect(allByName(tree, 'Reminder set')).toHaveLength(0);

    action.createMomentReminderAction.mockResolvedValue({ ok: true });
    await click(again);
    expect(action.createMomentReminderAction).toHaveBeenCalledTimes(2);
    expect(byName(screen(), 'Reminder set', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-29F69975976F a Remind me tap whose request never completes says so and puts the button back', async () => {
    seed(SOCCER);
    action.createMomentReminderAction.mockRejectedValue(new Error('Failed to fetch'));
    await click(byName(screen(), 'Remind me: Leave for Soccer game', 'button'));
    expect(h.toasts.error).toEqual(['Could not set that reminder.']);
    expect(h.toasts.success).toEqual([]);
    const again = byName(screen(), 'Remind me: Leave for Soccer game', 'button');
    expect(again.props.disabled).toBe(false);

    action.createMomentReminderAction.mockResolvedValue({ ok: true });
    await click(again);
    expect(action.createMomentReminderAction).toHaveBeenCalledTimes(2);
    expect(byName(screen(), 'Reminder set', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-29F69975976F a refusal without a message falls back to the translated sentence', async () => {
    seed(SOCCER);
    action.createMomentReminderAction.mockResolvedValue({ ok: false });
    await click(byName(screen(), 'Remind me: Leave for Soccer game', 'button'));
    expect(h.toasts.error).toEqual(['Could not set that reminder.']);
    expect(byName(screen(), 'Remind me: Leave for Soccer game', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-B0C8CDB3DB53 the chevron is a named link to Moments when the moment has no step that can become a reminder', () => {
    seed(DENTIST);
    const tree = screen();
    expect(byName(tree, 'Get ready for Dentist checkup', 'a').props.href).toBe('/dashboard/moments');
    const open = byName(tree, 'Open Moments', 'a');
    expect(open.props.href).toBe('/dashboard/moments');
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(2);
  });

  it('renders nothing when no moment within the next 36 hours needs prep', async () => {
    seed({ ...SOCCER, starts_at: '2026-10-13T18:00:00.000Z', ends_at: '2026-10-13T19:00:00.000Z' });
    expect(screen()).toBeNull();
    await settle();
    expect(has(screen(), 'Soccer game')).toBe(false);
  });
});
