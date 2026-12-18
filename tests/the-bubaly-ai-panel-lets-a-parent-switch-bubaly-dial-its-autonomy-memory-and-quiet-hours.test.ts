// components/settings/ai-settings.tsx — Settings → Bubaly AI. A parent or
// adult switches Bubaly on and off, dials its autonomy (the family default and
// one dial per category), turns memory on and off, and sets or clears quiet
// hours. A child sees the same panel read-only.
//
// The real AISettingsPanel, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are mocked: the two server actions (answered by a
// small in-test "server" that applies each patch the way updateAISettings
// does), the toast, the translations (the real en-US catalogue) and the
// Button primitive. The memory review panel below the settings loads its own
// data through its own actions and has its own test
// (tests/the-ai-memory-panel-lets-a-manager-review-confirm-and-take-back-what-bubaly-learned.test.ts),
// so it is stubbed here to a marker that records the canManage it was given.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { AI_CATEGORY_BY_DOMAIN } from '@/lib/ai/categories';
import type { AISettings } from '@/lib/ai/family-settings';
import type { MemberRole } from '@/lib/constants/roles';
import { byName, change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  row: null as unknown as AISettings,
  load: null as unknown as Mock,
  save: null as unknown as Mock,
  memoryPanel: [] as boolean[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/dashboard/settings/ai-actions', async () => {
  const { vi: v } = await import('vitest');
  server.load = v.fn(async () => ({ ok: true, settings: structuredClone(server.row) }));
  server.save = v.fn(async (patch: Partial<AISettings>) => {
    server.row = { ...server.row, ...patch } as AISettings;
    return { ok: true, settings: structuredClone(server.row) };
  });
  return {
    loadAISettingsAction: (...args: unknown[]) => server.load(...args),
    saveAISettingsAction: (...args: unknown[]) => server.save(...args),
  };
});
vi.mock('@/components/settings/ai-memory', async () => {
  const { createElement: el } = await import('react');
  return {
    AIMemoryPanel: ({ canManage }: { canManage: boolean }) => {
      server.memoryPanel.push(canManage);
      return el('section', { 'data-testid': 'ai-memory-panel' });
    },
  };
});

const { AISettingsPanel } = await import('@/components/settings/ai-settings');

/** The Okafors: Bubaly on, Prepare by default, Recommend for money, quiet 9pm–6am. */
const THE_OKAFORS: AISettings = {
  familyId: 'fam-okafor',
  enabled: true,
  behavior: 'prepare',
  categoryBehavior: { finances: 'recommend' },
  riskOverrides: {},
  childChannels: {},
  memoryEnabled: true,
  quietHours: { start: 21, end: 6 },
};

const FINANCES = `${AI_CATEGORY_BY_DOMAIN.finances.label} autonomy`;
const CALENDAR = `${AI_CATEGORY_BY_DOMAIN.calendar.label} autonomy`;

function page(role: MemberRole = 'parent'): ReactNode {
  return render(h.hooks, createElement(AISettingsPanel, { role }));
}

/** Mount over the first load, and return the loaded screen. */
async function mount(role: MemberRole = 'parent'): Promise<ReactNode> {
  page(role);
  await settle();
  const tree = page(role);
  expect(text(tree), 'the panel loaded past its skeleton').toContain('Bubaly AI');
  return tree;
}

function picker(tree: ReactNode, name: string): Node {
  const found = nodes(tree).filter((n) => n.props.role === 'radiogroup' && n.props['aria-label'] === name);
  expect(found, `one picker named ${name}`).toHaveLength(1);
  return found[0];
}
const radios = (group: Node) => nodes(group.props.children as ReactNode).filter((n) => n.props.role === 'radio');
function radio(tree: ReactNode, name: string, level: string): Node {
  const found = radios(picker(tree, name)).filter((n) => text(n).trim() === level);
  expect(found, `${level} on ${name}`).toHaveLength(1);
  return found[0];
}
function chosen(tree: ReactNode, name: string): string[] {
  return radios(picker(tree, name)).filter((n) => n.props['aria-checked'] === true).map((n) => text(n).trim());
}

/** A select, found through the label that names it. */
function selectLabelled(tree: ReactNode, label: string): { label: Node; select: Node } {
  const labels = nodes(tree).filter((n) => n.type === 'label' && text(n).trim() === label);
  expect(labels, `one label "${label}"`).toHaveLength(1);
  const target = labels[0].props.htmlFor;
  expect(typeof target).toBe('string');
  const selects = nodes(tree).filter((n) => n.type === 'select' && n.props.id === target);
  expect(selects, `the "${label}" label points at a select`).toHaveLength(1);
  return { label: labels[0], select: selects[0] };
}
function optionText(select: Node, value: number | string): string {
  const option = nodes(select.props.children as ReactNode).find((n) => n.type === 'option' && n.props.value === value);
  return option ? text(option).trim() : '';
}

/** Hold the next save open until the test lets it answer. */
function holdNextSave(): () => Promise<void> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const real = server.save.getMockImplementation()!;
  server.save.mockImplementationOnce(async (patch: Partial<AISettings>) => { await gate; return real(patch); });
  return async () => { release(); await settle(); };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success.length = 0;
  h.toasts.error.length = 0;
  server.row = structuredClone(THE_OKAFORS);
  server.memoryPanel.length = 0;
  server.load.mockClear();
  server.save.mockClear();
});

describe('the Bubaly AI settings panel', () => {
  it('CONTROL-674097E5D7F0 each autonomy picker offers Recommend, Prepare and Execute as named radios with only the current level checked', async () => {
    const tree = await mount();
    const group = picker(tree, 'Default autonomy');
    expect(group.props['aria-describedby']).toBe('default-behavior-hint');
    expect(nodes(tree).some((n) => n.props.id === 'default-behavior-hint')).toBe(true);

    const levels = radios(group);
    expect(levels.map((n) => text(n).trim())).toEqual(['Recommend', 'Prepare', 'Execute']);
    for (const level of levels) {
      expect(level.type).toBe('button');
      expect(level.props.type).toBe('button');
      expect(level.props.disabled).toBe(false);
    }
    expect(levels.map((n) => n.props.title)).toEqual(['Suggests only', 'Gets it ready for you', 'Does it, within permissions']);
    expect(levels.map((n) => n.props['aria-checked'])).toEqual([false, true, false]);

    // A radio's own click is what carries the level: Recommend, not the
    // Execute a fallback would pick.
    await click(radio(tree, 'Default autonomy', 'Recommend'));
    expect(server.save).toHaveBeenCalledWith({ behavior: 'recommend' });
    expect(chosen(page(), 'Default autonomy')).toEqual(['Recommend']);
  });

  it('CONTROL-B9C8EE00219A the Switch Bubaly off button saves enabled:false, holds while saving, then offers Switch Bubaly on with the off notice', async () => {
    const tree = await mount();
    expect(text(tree)).not.toContain('Bubaly is switched off');
    const off = byName(tree, 'Switch Bubaly off', 'button');
    expect(off.props.disabled).toBe(false);

    const answer = holdNextSave();
    const pending = click(off);
    const during = page();
    expect(byName(during, 'Switch Bubaly on', 'button').props.disabled, 'the button holds while its save is in flight').toBe(true);
    await answer();
    await pending;

    expect(server.save).toHaveBeenCalledTimes(1);
    expect(server.save).toHaveBeenCalledWith({ enabled: false });
    expect(server.row.enabled).toBe(false);
    expect(h.toasts.success).toEqual(['Saved']);

    const after = page();
    const on = byName(after, 'Switch Bubaly on', 'button');
    expect(on.props.disabled).toBe(false);
    expect(text(after)).toContain('Bubaly is switched off: it will still answer questions, but it will not change anything for your family.');

    await click(on);
    expect(server.save).toHaveBeenLastCalledWith({ enabled: true });
    expect(text(page())).not.toContain('Bubaly is switched off');
  });

  it('CONTROL-0EF2E385FA1F the Default autonomy picker saves the family default and shows it as chosen', async () => {
    const tree = await mount();
    expect(chosen(tree, 'Default autonomy')).toEqual(['Prepare']);

    const answer = holdNextSave();
    const pending = click(radio(tree, 'Default autonomy', 'Execute'));
    const during = page();
    expect(chosen(during, 'Default autonomy'), 'the choice shows straight away').toEqual(['Execute']);
    expect(radios(picker(during, 'Default autonomy')).every((n) => n.props.disabled === true), 'the picker holds while saving').toBe(true);
    await answer();
    await pending;

    expect(server.save).toHaveBeenCalledWith({ behavior: 'execute' });
    expect(server.row.behavior).toBe('execute');
    const after = page();
    expect(chosen(after, 'Default autonomy')).toEqual(['Execute']);
    // A category with no level of its own follows the new default on screen.
    expect(chosen(after, CALENDAR)).toEqual(['Execute']);
    expect(chosen(after, FINANCES), 'a category with its own level keeps it').toEqual(['Recommend']);
    expect(h.toasts.success).toEqual(['Saved']);
  });

  it('CONTROL-3753323A060A a category picker saves that category over the rest of the family map and shows it', async () => {
    const tree = await mount();
    const group = picker(tree, CALENDAR);
    expect(group.props['aria-describedby']).toBe('ai-cat-calendar');
    expect(nodes(tree).some((n) => n.props.id === 'ai-cat-calendar' && text(n) === AI_CATEGORY_BY_DOMAIN.calendar.description)).toBe(true);
    expect(chosen(tree, CALENDAR), 'no level of its own: it shows the default').toEqual(['Prepare']);

    await click(radio(tree, CALENDAR, 'Recommend'));

    expect(server.save).toHaveBeenCalledWith({ categoryBehavior: { finances: 'recommend', calendar: 'recommend' } });
    expect(server.row.categoryBehavior).toEqual({ finances: 'recommend', calendar: 'recommend' });
    const after = page();
    expect(chosen(after, CALENDAR)).toEqual(['Recommend']);
    expect(chosen(after, FINANCES)).toEqual(['Recommend']);
    expect(chosen(after, 'Default autonomy'), 'the family default is untouched').toEqual(['Prepare']);
    expect(h.toasts.success).toEqual(['Saved']);
  });

  it('CONTROL-B983110C8045 the Memory button turns memory off and on and shows which it is', async () => {
    const tree = await mount();
    const memory = nodes(tree).filter((n) => n.type === 'button' && n.props['aria-describedby'] === 'memory-hint');
    expect(memory).toHaveLength(1);
    expect(text(memory[0]).trim()).toBe('On');
    expect(memory[0].props.disabled).toBe(false);

    await click(memory[0]);
    expect(server.save).toHaveBeenCalledWith({ memoryEnabled: false });
    expect(server.row.memoryEnabled).toBe(false);
    const after = nodes(page()).filter((n) => n.type === 'button' && n.props['aria-describedby'] === 'memory-hint');
    expect(text(after[0]).trim()).toBe('Off');

    await click(after[0]);
    expect(server.save).toHaveBeenLastCalledWith({ memoryEnabled: true });
    const back = nodes(page()).filter((n) => n.type === 'button' && n.props['aria-describedby'] === 'memory-hint');
    expect(text(back[0]).trim()).toBe('On');
  });

  it('CONTROL-FC0694EE3634 CONTROL-8DACAA286CDB the From select, named by its label, moves the start of quiet hours and keeps the end', async () => {
    const tree = await mount();
    const { label, select } = selectLabelled(tree, 'From');
    expect(label.props.htmlFor).toBe('quiet-start');
    expect(select.props['aria-describedby']).toBe('quiet-hint');
    expect(select.props.value).toBe(21);
    expect(optionText(select, 21)).toBe('9pm');

    change(select, '22');
    await settle();

    expect(server.save).toHaveBeenCalledWith({ quietHours: { start: 22, end: 6 } });
    expect(server.row.quietHours).toEqual({ start: 22, end: 6 });
    const after = selectLabelled(page(), 'From').select;
    expect(after.props.value).toBe(22);
    expect(optionText(after, 22)).toBe('10pm');
    expect(selectLabelled(page(), 'until').select.props.value).toBe(6);
  });

  it('CONTROL-FC0694EE3634 CONTROL-8DACAA286CDB with no quiet hours yet, picking a start fills a 7am end', async () => {
    server.row = { ...structuredClone(THE_OKAFORS), quietHours: null };
    const tree = await mount();
    const { select } = selectLabelled(tree, 'From');
    expect(select.props.value).toBe('');
    expect(text(tree)).toContain('No quiet hours set — Bubaly may notify you at any time.');

    change(select, '20');
    await settle();

    expect(server.save).toHaveBeenCalledWith({ quietHours: { start: 20, end: 7 } });
    const after = page();
    expect(selectLabelled(after, 'From').select.props.value).toBe(20);
    expect(selectLabelled(after, 'until').select.props.value).toBe(7);
    expect(text(after)).not.toContain('No quiet hours set');
  });

  it('CONTROL-7E7CE4F83D2D CONTROL-4C8C9E9664F7 the until select, named by its label, moves the end of quiet hours and keeps the start', async () => {
    const tree = await mount();
    const { label, select } = selectLabelled(tree, 'until');
    expect(label.props.htmlFor).toBe('quiet-end');
    expect(select.props['aria-describedby']).toBe('quiet-hint');
    expect(select.props.value).toBe(6);
    expect(optionText(select, 6)).toBe('6am');

    change(select, '5');
    await settle();

    expect(server.save).toHaveBeenCalledWith({ quietHours: { start: 21, end: 5 } });
    const after = page();
    expect(selectLabelled(after, 'until').select.props.value).toBe(5);
    expect(selectLabelled(after, 'From').select.props.value).toBe(21);
    expect(h.toasts.success).toEqual(['Saved']);
  });

  it('CONTROL-1ABCF12B4005 the Clear button removes quiet hours and the panel says none are set', async () => {
    const tree = await mount();
    const clear = byName(tree, 'Clear', 'button');
    expect(clear.props.disabled).toBe(false);

    await click(clear);

    expect(server.save).toHaveBeenCalledWith({ quietHours: null });
    expect(server.row.quietHours).toBeNull();
    const after = page();
    expect(nodes(after).filter((n) => n.type === 'button' && text(n).trim() === 'Clear')).toHaveLength(0);
    expect(text(after)).toContain('No quiet hours set — Bubaly may notify you at any time.');
    expect(selectLabelled(after, 'From').select.props.value).toBe('');
    expect(selectLabelled(after, 'until').select.props.value).toBe('');
  });

  it('a refused save is reported and the screen goes back to what the server holds', async () => {
    const tree = await mount();
    server.save.mockResolvedValueOnce({ ok: false, error: 'Quiet hours can cover at most 14 hours.' });

    change(selectLabelled(tree, 'until').select, '13');
    await settle();

    expect(h.toasts.error).toEqual(['Quiet hours can cover at most 14 hours.']);
    expect(server.load).toHaveBeenCalledTimes(2);
    expect(selectLabelled(page(), 'until').select.props.value).toBe(6);
  });

  it('a child sees every control disabled and is told only a parent or adult can change it', async () => {
    const tree = await mount('child');
    const buttons = nodes(tree).filter((n) => n.type === 'button');
    const selects = nodes(tree).filter((n) => n.type === 'select');
    expect(buttons.length).toBeGreaterThan(40);
    expect(selects).toHaveLength(2);
    for (const control of [...buttons, ...selects]) expect(control.props.disabled).toBe(true);
    expect(text(tree)).toContain('Only a parent or adult can change what Bubaly may do.');
    expect(server.memoryPanel.at(-1)).toBe(false);

    const parent = await mount('parent');
    expect(text(parent)).not.toContain('Only a parent or adult can change');
    expect(server.memoryPanel.at(-1)).toBe(true);
  });
});
