// components/assistant/context-rail.tsx — the right-hand rail of the assistant
// (and the phone's Context tab). It shows the glance numbers, what is coming up,
// recent activity and a list of prompts worth trying. Its controls: the load
// error's Try again, the Calendar link, each prompt button and the activity
// link. It writes nothing itself: the prompts hand their text to `onAsk`, and
// Try again calls `onRetry` — the module that mounts it owns the reads.
//
// The real ContextRail (and the real ErrorState), rendered with
// tests/helpers/module-harness.tsx.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { CalendarDays, MessageSquare, Sparkles } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { ContextRail } = await import('@/components/assistant/context-rail');
type Props = Parameters<typeof ContextRail>[0];

const base = (over: Partial<Props> = {}): Props => ({
  glance: [{ icon: Sparkles, value: '7', label: 'Open tasks' }],
  upcoming: [{ id: 'ev-1', title: 'Dentist visit', starts_at: '2026-10-05', all_day: true }],
  activity: [{ icon: MessageSquare, text: 'Mia finished homework', time: '2h ago', color: 'text-emerald-500' }],
  prompts: [
    { icon: Sparkles, text: 'What is for dinner tonight?' },
    { icon: CalendarDays, text: 'When is the next school holiday?' },
  ],
  onAsk: () => {},
  ...over,
});

const rail = (props: Props) => render(h.hooks, createElement(ContextRail, props));

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the assistant context rail', () => {
  it('CONTROL-E34E9D2D3B69 a failed load shows its message with a named Try again that calls the retry once', async () => {
    const onRetry = vi.fn();
    const tree = rail(base({ error: 'Could not load today’s context.', onRetry }));
    expect(text(tree)).toContain('Could not load today’s context.');
    const retry = byName(tree, 'Try again', 'button');
    expect(allByName(tree, 'Try again')).toHaveLength(1);
    expect(onRetry).not.toHaveBeenCalled();
    await click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);

    // No error: no message and no retry control.
    const fine = rail(base({ onRetry }));
    expect(allByName(fine, 'Try again')).toHaveLength(0);
    expect(text(fine)).not.toContain('Could not load');
  });

  it('CONTROL-D9A0FB19A33C the Calendar link in Coming up is named and goes to the calendar route', () => {
    const tree = rail(base());
    expect(text(tree)).toContain('Coming up');
    expect(text(tree)).toContain('Dentist visit');
    expect(text(tree)).toContain('Mon, Oct 5');
    const calendar = byName(tree, 'Calendar', 'a');
    expect(calendar.props.href).toBe('/dashboard/calendar');
    expect(allByName(tree, 'Calendar', 'a')).toHaveLength(1);
    expect(existsSync('app/(app)/dashboard/calendar/page.tsx')).toBe(true);
  });

  it('CONTROL-8FA8ED6C88B1 each Try asking prompt is a named button that asks the assistant its own text', async () => {
    const onAsk = vi.fn();
    const tree = rail(base({ onAsk }));
    expect(text(tree)).toContain('Try asking');
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(2);
    const dinner = byName(tree, 'What is for dinner tonight?', 'button');
    const holiday = byName(tree, 'When is the next school holiday?', 'button');
    expect(dinner.props.type).toBe('button');
    expect(holiday.props.type).toBe('button');

    await click(holiday);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onAsk).toHaveBeenLastCalledWith('When is the next school holiday?');
    await click(dinner);
    expect(onAsk).toHaveBeenCalledTimes(2);
    expect(onAsk).toHaveBeenLastCalledWith('What is for dinner tonight?');
  });

  it('CONTROL-A19ACF27310C the Recent activity link goes to the activity page', () => {
    const tree = rail(base());
    expect(text(tree)).toContain('Recent activity');
    expect(text(tree)).toContain('Mia finished homework');
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(2);
    const activity = links.find((node) => node.props.href === '/dashboard/activity');
    expect(activity).toBeDefined();
    expect(existsSync('app/(app)/dashboard/activity/page.tsx')).toBe(true);
    // Its accessible name is the bare word "All" and does not come from the
    // translator (recorded as a defect, not asserted as correct here).
    expect(text(activity).trim().length).toBeGreaterThan(0);
  });

  it('shows skeletons while loading and the empty sentences when there is nothing to show', () => {
    const loading = rail(base({ loading: true }));
    expect(text(loading)).not.toContain('Dentist visit');
    expect(text(loading)).not.toContain('Mia finished homework');
    const empty = rail(base({ upcoming: [], activity: [] }));
    expect(text(empty)).toContain('Nothing coming up');
    expect(text(empty)).toContain('No recent activity');
  });
});
