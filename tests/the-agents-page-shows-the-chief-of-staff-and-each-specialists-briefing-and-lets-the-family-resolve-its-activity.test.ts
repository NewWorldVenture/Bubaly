// components/modules/agents-module.tsx — the Family Assistant page
// (/dashboard/agents). It shows the Chief of Staff's synthesis (each item a
// link), a roster of specialists (a button each; clicking one selects it), the
// selected specialist's briefing (each item a link) and its recent activity
// from the durable log, where every entry has an Open link (when it has an
// in-app href), a Mark done button and a Dismiss button.
//
// The REAL AgentsModule, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the server actions (resolve + AI feedback),
// next/link, the toast, the locale provider and the page header stub.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { AgentBriefing } from '@/lib/agents/roster';
import type { Tables } from '@/lib/database.types';
import { allByName, byName, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  resolveActivityAction: vi.fn(),
  recordAiFeedbackAction: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/dashboard/agents/actions', () => ({ resolveActivityAction: actions.resolveActivityAction }));
vi.mock('@/app/(app)/dashboard/ai-feedback-actions', () => ({ recordAiFeedbackAction: actions.recordAiFeedbackAction }));

const { AgentsModule } = await import('@/components/modules/agents-module');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
type Activity = Tables<'agent_activity'>;

const BRIEFINGS: AgentBriefing[] = [
  {
    agentId: 'chief_of_staff', status: 'action', headline: 'Two things need you today.',
    items: [
      { title: '1 schedule clash to resolve', detail: 'Two things overlap.', href: '/dashboard/conflicts', severity: 'action' },
      { title: '2 bills due soon', detail: 'Stay ahead.', href: '/dashboard/bills', severity: 'attention' },
    ],
  },
  {
    agentId: 'scheduler', status: 'action', headline: 'The calendar has a clash.',
    items: [
      { title: 'Clash on Saturday', detail: 'Swim and football overlap.', href: '/dashboard/conflicts', severity: 'action' },
      { title: '3 things on today', detail: 'Here is the plan.', href: '/dashboard/calendar', severity: 'info' },
    ],
  },
  {
    agentId: 'meal_planner', status: 'clear', headline: 'Dinners are planned.',
    items: [{ title: '4 items on the list', detail: 'Ready for the store.', href: '/dashboard/grocery', severity: 'info' }],
  },
];

function row(over: Partial<Activity> & { id: string; agent: string; title: string }): Activity {
  return {
    family_id: h.app.familyId, member_id: null, kind: 'suggestion', detail: null, href: null,
    severity: 'attention', status: 'active', created_by: null,
    created_at: '2026-10-01T09:00:00Z', updated_at: '2026-10-01T09:00:00Z',
    ...over,
  } as Activity;
}

const ACTIVITY: Activity[] = [
  row({ id: 'act-1', agent: 'scheduler', title: 'Moved swim to 5pm', detail: 'To clear the clash', href: '/dashboard/calendar#swim' }),
  row({ id: 'act-2', agent: 'scheduler', title: 'Suggested a carpool', href: 'https://evil.example/login' }),
  row({ id: 'act-3', agent: 'meal_planner', title: 'Drafted next week of dinners' }),
];

const page = () => render(h.hooks, createElement(AgentsModule, { briefings: BRIEFINGS, activity: ACTIVITY }));

/** The list item of the activity entry titled `title`. */
function entry(tree: ReturnType<typeof page>, title: string): Node {
  const found = nodes(tree).filter((n) => n.type === 'li' && nodes(n).some((c) => c.type === 'p' && text(c) === title));
  expect(found).toHaveLength(1);
  return found[0];
}

function rosterButton(tree: ReturnType<typeof page>, name: string): Node {
  const found = nodes(tree).filter((n) => n.type === 'button' && nodes(n).some((c) => c.type === 'span' && text(c) === name));
  expect(found).toHaveLength(1);
  return found[0];
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  actions.resolveActivityAction.mockReset().mockResolvedValue({ ok: true });
  actions.recordAiFeedbackAction.mockReset().mockResolvedValue({ ok: true });
});

describe('the agents page', () => {
  it('CONTROL-06AEAB5A668E each Chief of Staff item is a link named by its title to its own in-app page', () => {
    const tree = page();
    expect(has(tree, t('agents.chiefOfStaff'))).toBe(true);
    expect(has(tree, 'Two things need you today.')).toBe(true);
    const clash = byName(tree, '1 schedule clash to resolve', 'a');
    const bills = byName(tree, '2 bills due soon', 'a');
    expect(clash.props.href).toBe('/dashboard/conflicts');
    expect(bills.props.href).toBe('/dashboard/bills');
    // A link, not a button, and only one per item.
    expect(nodes(clash).filter((n) => n.type === 'button')).toHaveLength(0);
    expect(allByName(tree, '2 bills due soon')).toHaveLength(1);
  });

  it('CONTROL-C46D83919A07 clicking a specialist in the roster selects it and shows its briefing and its own activity', async () => {
    let tree = page();
    // The roster lists every specialist but not the Chief of Staff.
    expect(nodes(tree).filter((n) => n.type === 'button' && nodes(n).some((c) => c.type === 'span' && text(c) === 'Chief of Staff'))).toHaveLength(0);
    // Scheduler is selected first, with its attention count badge (1 non-info item).
    const scheduler = rosterButton(tree, 'Scheduler');
    expect(String(scheduler.props.className)).toContain('border-brand bg-brand/5');
    expect(text(scheduler)).toContain('1');
    expect(nodes(tree).some((n) => n.type === 'h2' && text(n) === 'Scheduler')).toBe(true);
    expect(has(tree, 'The calendar has a clash.')).toBe(true);
    expect(has(tree, 'Moved swim to 5pm')).toBe(true);
    expect(has(tree, 'Drafted next week of dinners')).toBe(false);

    const meals = rosterButton(tree, 'Meal Planner');
    expect(String(meals.props.className)).not.toContain('border-brand bg-brand/5');
    await click(meals);
    tree = page();

    expect(nodes(tree).some((n) => n.type === 'h2' && text(n) === 'Meal Planner')).toBe(true);
    expect(has(tree, 'Plans dinners and stocks the list')).toBe(true);
    expect(has(tree, 'Dinners are planned.')).toBe(true);
    expect(has(tree, 'Drafted next week of dinners')).toBe(true);
    expect(has(tree, 'The calendar has a clash.')).toBe(false);
    expect(has(tree, 'Moved swim to 5pm')).toBe(false);
    expect(String(rosterButton(tree, 'Meal Planner').props.className)).toContain('border-brand bg-brand/5');
    expect(String(rosterButton(tree, 'Scheduler').props.className)).not.toContain('border-brand bg-brand/5');

    // And back again: the two directions land on different specialists.
    await click(rosterButton(tree, 'Scheduler'));
    tree = page();
    expect(has(tree, 'The calendar has a clash.')).toBe(true);
    expect(has(tree, 'Dinners are planned.')).toBe(false);
  });

  it('CONTROL-406956B5B148 each item of the selected briefing is a link named by its title to its own page', () => {
    const tree = page();
    const clash = byName(tree, /^Clash on Saturday/, 'a');
    expect(clash.props.href).toBe('/dashboard/conflicts');
    expect(text(clash)).toContain('Swim and football overlap.');
    const today = byName(tree, /^3 things on today/, 'a');
    expect(today.props.href).toBe('/dashboard/calendar');
  });

  it('CONTROL-D3EA980AC829 an activity entry offers an Open link to its in-app href, and none for a link that would leave the app', () => {
    const tree = page();
    const swim = entry(tree, 'Moved swim to 5pm');
    const open = byName(swim, t('agentsModule.open'), 'a');
    expect(t('agentsModule.open')).toBe('Open');
    expect(open.props.href).toBe('/dashboard/calendar#swim');
    expect(has(swim, 'To clear the clash')).toBe(true);

    const carpool = entry(tree, 'Suggested a carpool');
    expect(allByName(carpool, t('agentsModule.open'))).toHaveLength(0);
    expect(nodes(tree).some((n) => n.type === 'a' && String(n.props.href).includes('evil.example'))).toBe(false);
  });

  it('CONTROL-A6D916232D1B Mark done resolves the entry as done, takes it off the screen and says so', async () => {
    let tree = page();
    const done = byName(entry(tree, 'Moved swim to 5pm'), t('agentsModule.markDone'), 'button');
    expect(t('agentsModule.markDone')).toBe('Mark done');
    await click(done);
    expect(actions.resolveActivityAction).toHaveBeenCalledTimes(1);
    expect(actions.resolveActivityAction).toHaveBeenCalledWith('act-1', 'done');
    tree = page();
    expect(has(tree, 'Moved swim to 5pm')).toBe(false);
    expect(has(tree, 'Suggested a carpool')).toBe(true);
    expect(h.toasts.success).toEqual(['Marked done']);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-A6D916232D1B a refused Mark done shows the error and puts the entry back', async () => {
    actions.resolveActivityAction.mockResolvedValue({ ok: false, error: 'That entry could not be found.' });
    let tree = page();
    await click(byName(entry(tree, 'Moved swim to 5pm'), t('agentsModule.markDone'), 'button'));
    expect(actions.resolveActivityAction).toHaveBeenCalledWith('act-1', 'done');
    tree = page();
    expect(has(tree, 'Moved swim to 5pm')).toBe(true);
    expect(h.toasts.error).toEqual(['That entry could not be found.']);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-5E667B49954C Dismiss resolves the entry as dismissed, takes it off the screen and says so; a refusal puts it back', async () => {
    let tree = page();
    const dismiss = byName(entry(tree, 'Suggested a carpool'), t('agentsModule.dismiss'), 'button');
    expect(t('agentsModule.dismiss')).toBe('Dismiss');
    await click(dismiss);
    expect(actions.resolveActivityAction).toHaveBeenCalledWith('act-2', 'dismissed');
    tree = page();
    expect(has(tree, 'Suggested a carpool')).toBe(false);
    expect(has(tree, 'Moved swim to 5pm')).toBe(true);
    expect(h.toasts.success).toEqual(['Dismissed']);

    actions.resolveActivityAction.mockResolvedValue({ ok: false, error: 'Could not update that entry.' });
    await click(byName(entry(tree, 'Moved swim to 5pm'), t('agentsModule.dismiss'), 'button'));
    expect(actions.resolveActivityAction).toHaveBeenLastCalledWith('act-1', 'dismissed');
    tree = page();
    expect(has(tree, 'Moved swim to 5pm')).toBe(true);
    expect(h.toasts.error).toEqual(['Could not update that entry.']);
  });
});
