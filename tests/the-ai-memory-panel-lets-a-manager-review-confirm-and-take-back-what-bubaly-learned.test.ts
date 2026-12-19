// components/settings/ai-memory.tsx — Settings → Bubaly AI → "What Bubaly
// remembers". It lists the suggestions Bubaly is waiting on, the facts it uses,
// the routines it holds and the traits it learned about each member, and lets
// a manager confirm, dismiss, forget, reset or clear all of it.
//
// The REAL AIMemoryPanel, rendered with tests/helpers/module-harness.tsx. Only
// the server actions are faked, by a small store that each action really
// changes, so every assertion after a write is about what the SCREEN shows
// after the panel's own reload.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

type Item = { id: string; kind: 'fact' | 'suggestion'; label: string; value: string; category: string; confidence: number | null };
type Routine = { id: string; name: string; detected: boolean; isActive: boolean; weekdayMask: number };
type Trait = { memberId: string; memberName: string | null; reliabilityScore: number | null; choreCompletionRate: number | null; sampleSize: number | null };
type Result = { ok: true } | { ok: false; error: string };

const store = vi.hoisted(() => ({
  items: [] as Item[],
  routines: [] as Routine[],
  traits: [] as Trait[],
  loadFails: 0,
  /** One-shot reply (or pending promise) for the next write, instead of the store's own. */
  next: null as null | Promise<Result> | Result,
}));

const actions = vi.hoisted(() => {
  const write = <A extends unknown[]>(apply: (...args: A) => void) => vi.fn(async (...args: A): Promise<Result> => {
    if (store.next) { const reply = await store.next; store.next = null; if (reply.ok) apply(...args); return reply; }
    apply(...args);
    return { ok: true };
  });
  return {
    loadAiMemoryAction: vi.fn(async () => {
      if (store.loadFails > 0) { store.loadFails--; return { ok: false as const, error: 'Could not load what Bubaly remembers.' }; }
      return { ok: true as const, items: store.items.map((i) => ({ ...i })), routines: store.routines.map((r) => ({ ...r })), traits: store.traits.map((t) => ({ ...t })) };
    }),
    confirmAiMemoryAction: write(({ id }: { id: string }) => {
      store.items = store.items.map((i) => (i.id === id ? { ...i, kind: 'fact' as const } : i));
    }),
    forgetAiMemoryAction: write(({ id }: { id: string; kind: 'fact' | 'suggestion' }) => {
      store.items = store.items.filter((i) => i.id !== id);
    }),
    forgetRoutineAction: write(({ id }: { id: string }) => {
      store.routines = store.routines.filter((r) => r.id !== id);
    }),
    resetMemberTraitsAction: write(({ memberId }: { memberId: string }) => {
      store.traits = store.traits.filter((t) => t.memberId !== memberId);
    }),
    clearAiMemoryAction: vi.fn(async () => {
      if (store.next) { const reply = await store.next; store.next = null; if (!reply.ok) return reply; }
      const facts = store.items.filter((i) => i.kind === 'fact').length;
      const suggestions = store.items.length - facts;
      store.items = [];
      return { ok: true as const, facts, suggestions };
    }),
  };
});

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness confirm, recording each question so a test can read what was asked.
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/card', async () => {
  const { createElement: el } = await import('react');
  return { Card: ({ children }: { children: ReactNode }) => el('section', null, children) };
});
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/dashboard/settings/ai-actions', () => actions);

const { AIMemoryPanel } = await import('@/components/settings/ai-memory');

const screen = (canManage = true) => render(h.hooks, createElement(AIMemoryPanel, { canManage }));
/** Mount, let the first load answer, and render what it brought. */
async function mount(canManage = true) {
  screen(canManage);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  return screen(canManage);
}
const buttons = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'button');

function seed() {
  store.items = [
    { id: 'sug-1', kind: 'suggestion', label: 'Favourite snack', value: 'Rice crackers', category: 'preference', confidence: 82 },
    { id: 'sug-2', kind: 'suggestion', label: 'Shoe size', value: 'EU 31', category: 'sizes', confidence: null },
    { id: 'fact-1', kind: 'fact', label: 'Swim day', value: 'Thursdays', category: 'important', confidence: 90 },
    { id: 'fact-2', kind: 'fact', label: 'Bedtime', value: '8pm', category: 'about', confidence: null },
  ];
  store.routines = [
    { id: 'rt-1', name: 'School run', detected: true, isActive: true, weekdayMask: 0b0011111 },
    { id: 'rt-2', name: 'Sunday roast', detected: false, isActive: false, weekdayMask: 0b1000000 },
  ];
  store.traits = [
    { memberId: 'mem-ada', memberName: 'Ada', reliabilityScore: 74, choreCompletionRate: 0.7, sampleSize: 12 },
    { memberId: 'mem-anon', memberName: null, reliabilityScore: null, choreCompletionRate: null, sampleSize: null },
  ];
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.confirmAnswer = true;
  asked.length = 0;
  store.loadFails = 0;
  store.next = null;
  seed();
  for (const fn of Object.values(actions)) fn.mockClear();
});

describe('the AI memory panel', () => {
  it('shows every kind of thing Bubaly learned, as the load returned it', async () => {
    const first = screen();
    expect(text(first)).toContain('Loading what Bubaly remembers…');
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const tree = screen();
    expect(actions.loadAiMemoryAction).toHaveBeenCalledTimes(1);
    expect(text(tree)).toContain('Waiting for you to say yes');
    expect(text(tree)).toContain('Favourite snack — Rice crackers');
    expect(text(tree)).toContain('Preferences · Bubaly is 82% sure');
    expect(text(tree)).toContain('Bubaly is using these');
    expect(text(tree)).toContain('Swim day — Thursdays');
    expect(text(tree)).toContain('Weekdays · Bubaly noticed this');
    expect(text(tree)).toContain('Sun · Someone set this up · Paused');
    expect(text(tree)).toContain('Follows through 74% of the time · from 12 chores');
    expect(text(tree)).toContain('A family member');
    expect(text(tree)).toContain('No score yet');
  });

  it('CONTROL-740892817CE9 Try again re-reads after a failed load and shows what the second read returned', async () => {
    store.loadFails = 1;
    let tree: ReactNode = await mount();
    // A failed read is an error with a retry, never "Bubaly has learned nothing".
    expect(text(tree)).toContain('Could not load what Bubaly remembers.');
    expect(has(tree, 'Bubaly has not worked anything out')).toBe(false);
    expect(buttons(tree)).toHaveLength(1);
    const retry = byName(tree, 'Try again', 'button');
    expect(retry.props.disabled).toBe(false);

    await click(retry);
    tree = screen();
    expect(actions.loadAiMemoryAction).toHaveBeenCalledTimes(2);
    expect(has(tree, 'Could not load what Bubaly remembers.')).toBe(false);
    expect(text(tree)).toContain('Swim day — Thursdays');
  });

  it('CONTROL-419E61F36F1A Clear does not clear on its own: it opens a yes/cancel question described by the hint', async () => {
    let tree: ReactNode = await mount();
    const clear = byName(tree, 'Clear', 'button');
    expect(clear.props['aria-describedby']).toBe('ai-memory-hint');
    const hint = nodes(tree).find((n) => n.props.id === 'ai-memory-hint') as Node;
    expect(text(hint)).toContain('Only what Bubaly worked out for itself');
    expect(clear.props.disabled).toBe(false);

    await click(clear);
    tree = screen();
    expect(actions.clearAiMemoryAction).not.toHaveBeenCalled();
    expect(allByName(tree, 'Clear', 'button')).toHaveLength(0);
    expect(byName(tree, /Yes, forget it all/, 'button')).toBeTruthy();
    expect(byName(tree, 'Cancel', 'button')).toBeTruthy();
  });

  it('CONTROL-E8F9EEAAFF5A Cancel closes the clear question and leaves everything as it was', async () => {
    let tree: ReactNode = await mount();
    await click(byName(tree, 'Clear', 'button'));
    tree = screen();
    await click(byName(tree, 'Cancel', 'button'));
    tree = screen();
    expect(actions.clearAiMemoryAction).not.toHaveBeenCalled();
    expect(allByName(tree, /Yes, forget it all/, 'button')).toHaveLength(0);
    expect(byName(tree, 'Clear', 'button')).toBeTruthy();
    expect(text(tree)).toContain('Swim day — Thursdays');
    expect(text(tree)).toContain('Favourite snack — Rice crackers');
  });

  it('CONTROL-209C3882B028 Yes, forget it all clears every learned fact and suggestion and the list empties on screen', async () => {
    let tree: ReactNode = await mount();
    await click(byName(tree, 'Clear', 'button'));
    tree = screen();
    const yes = byName(tree, /Yes, forget it all/, 'button');
    expect(yes.props.disabled).toBe(false);
    await click(yes);
    tree = screen();
    expect(actions.clearAiMemoryAction).toHaveBeenCalledTimes(1);
    expect(h.toasts.success).toEqual(['Bubaly has forgotten what it learned']);
    expect(text(tree)).toContain('Bubaly has not worked anything out about your family yet.');
    expect(has(tree, 'Swim day')).toBe(false);
    expect(has(tree, 'Favourite snack')).toBe(false);
    // Nothing is left to clear, so there is no Clear button.
    expect(allByName(tree, 'Clear', 'button')).toHaveLength(0);
    // Routines and traits are not part of Clear.
    expect(text(tree)).toContain('School run');
  });

  it('CONTROL-209C3882B028 a refused clear shows the error and keeps the list', async () => {
    store.next = { ok: false, error: 'Only a parent or adult can do that.' };
    let tree: ReactNode = await mount();
    await click(byName(tree, 'Clear', 'button'));
    tree = screen();
    await click(byName(tree, /Yes, forget it all/, 'button'));
    tree = screen();
    expect(h.toasts.error).toEqual(['Only a parent or adult can do that.']);
    expect(h.toasts.success).toEqual([]);
    expect(text(tree)).toContain('Swim day — Thursdays');
  });

  it('CONTROL-EFB9D6145EEB That’s right saves the named suggestion as a fact and it moves to the facts on screen', async () => {
    let tree: ReactNode = await mount();
    const yes = byName(tree, 'Confirm: Favourite snack', 'button');
    expect(text(yes)).toContain('That’s right');
    await click(yes);
    tree = screen();
    expect(actions.confirmAiMemoryAction).toHaveBeenCalledWith({ id: 'sug-1' });
    expect(h.toasts.success).toEqual(['Saved as a fact']);
    expect(allByName(tree, 'Confirm: Favourite snack', 'button')).toHaveLength(0);
    expect(byName(tree, 'Forget: Favourite snack', 'button')).toBeTruthy();
    // The other suggestion is untouched.
    expect(byName(tree, 'Confirm: Shoe size', 'button')).toBeTruthy();
  });

  it('CONTROL-EFB9D6145EEB every button waits while one write is in flight, and a refused confirm shows its error', async () => {
    let release: (value: Result) => void = () => {};
    store.next = new Promise<Result>((resolve) => { release = resolve; });
    let tree: ReactNode = await mount();
    await click(byName(tree, 'Confirm: Favourite snack', 'button'));
    tree = screen();
    const waiting = buttons(tree).filter((b) => text(b).trim() !== 'Cancel');
    expect(waiting.length).toBeGreaterThan(5);
    expect(waiting.every((b) => b.props.disabled === true)).toBe(true);
    release({ ok: false, error: 'That suggestion is gone.' });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    tree = screen();
    expect(h.toasts.error).toEqual(['That suggestion is gone.']);
    expect(byName(tree, 'Confirm: Favourite snack', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-879A8FD7FCF0 No dismisses the named suggestion and it leaves the screen', async () => {
    let tree: ReactNode = await mount();
    const no = byName(tree, 'Dismiss: Shoe size', 'button');
    expect(text(no)).toContain('No');
    await click(no);
    tree = screen();
    expect(actions.forgetAiMemoryAction).toHaveBeenCalledWith({ id: 'sug-2', kind: 'suggestion' });
    expect(h.toasts.success).toEqual(['Dismissed']);
    expect(has(tree, 'Shoe size')).toBe(false);
    expect(text(tree)).toContain('Favourite snack — Rice crackers');
  });

  it('CONTROL-1559DFCC4371 Forget takes back the named fact and it leaves the screen', async () => {
    let tree: ReactNode = await mount();
    const forget = byName(tree, 'Forget: Bedtime', 'button');
    expect(text(forget)).toContain('Forget');
    await click(forget);
    tree = screen();
    expect(actions.forgetAiMemoryAction).toHaveBeenCalledWith({ id: 'fact-2', kind: 'fact' });
    expect(h.toasts.success).toEqual(['Forgotten']);
    expect(has(tree, 'Bedtime')).toBe(false);
    expect(text(tree)).toContain('Swim day — Thursdays');
  });

  it('CONTROL-E10E655377FF Forget on a routine takes back that routine and it leaves the screen', async () => {
    let tree: ReactNode = await mount();
    await click(byName(tree, 'Forget: Sunday roast', 'button'));
    tree = screen();
    expect(actions.forgetRoutineAction).toHaveBeenCalledWith({ id: 'rt-2' });
    expect(h.toasts.success).toEqual(['Routine forgotten']);
    expect(has(tree, 'Sunday roast')).toBe(false);
    expect(text(tree)).toContain('School run');
  });

  it('CONTROL-F86A4CF22BF3 Reset clears what Bubaly learned about that member, named even when the member has no name', async () => {
    let tree: ReactNode = await mount();
    expect(byName(tree, 'Reset: A family member', 'button')).toBeTruthy();
    await click(byName(tree, 'Reset: Ada', 'button'));
    tree = screen();
    expect(actions.resetMemberTraitsAction).toHaveBeenCalledWith({ memberId: 'mem-ada' });
    expect(h.toasts.success).toEqual(['Reset — Bubaly starts again from here']);
    expect(has(tree, 'Follows through 74%')).toBe(false);
    expect(byName(tree, 'Reset: A family member', 'button')).toBeTruthy();
  });

  it('CONTROL-A93295CBF35F Open Family Memory links to the family memory page', async () => {
    const tree = await mount();
    const link = byName(tree, 'Open Family Memory', 'a');
    expect(link.props.href).toBe('/dashboard/knowledge');
  });

  it('CONTROL-6E2CBDEA63B5 Open the playbook links to the playbook page', async () => {
    const tree = await mount();
    const link = byName(tree, 'Open the playbook', 'a');
    expect(link.props.href).toBe('/dashboard/playbook');
  });

  it('CONTROL-7F651A33B78B Open the calendar routines links to the calendar page', async () => {
    const tree = await mount();
    const link = byName(tree, 'Open the calendar routines', 'a');
    expect(link.props.href).toBe('/dashboard/calendar');
    expect(nodes(tree).filter((n) => n.type === 'a').map((n) => n.props.href)).toEqual(['/dashboard/knowledge', '/dashboard/playbook', '/dashboard/calendar']);
  });

  it('someone who cannot manage sees what Bubaly keeps but no control that changes it', async () => {
    const tree = await mount(false);
    expect(text(tree)).toContain('Swim day — Thursdays');
    expect(text(tree)).toContain('Only a parent or adult can change what Bubaly remembers.');
    expect(buttons(tree)).toHaveLength(0);
    expect(nodes(tree).filter((n) => n.type === 'a')).toHaveLength(3);
  });

  // A destructive control asks before it acts, and a "no" leaves everything
  // where it was — on the server and on the screen.
  it('CONTROL-1559DFCC4371 Forget on a fact asks first, by name, and a no keeps the fact', async () => {
    h.confirmAnswer = false;
    let tree: ReactNode = await mount();
    await click(byName(tree, 'Forget: Bedtime', 'button'));
    tree = screen();
    expect(asked).toEqual([{ title: 'Forget “Bedtime”?', body: 'This can’t be undone.', confirmLabel: 'Forget' }]);
    expect(actions.forgetAiMemoryAction).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    expect(text(tree)).toContain('Bedtime — 8pm');
    h.confirmAnswer = true;
    await click(byName(tree, 'Forget: Bedtime', 'button'));
    tree = screen();
    expect(asked).toHaveLength(2);
    expect(actions.forgetAiMemoryAction).toHaveBeenCalledWith({ id: 'fact-2', kind: 'fact' });
    expect(has(tree, 'Bedtime')).toBe(false);
  });

  it('CONTROL-E10E655377FF Forget on a routine asks first, by name, and a no keeps the routine', async () => {
    h.confirmAnswer = false;
    let tree: ReactNode = await mount();
    await click(byName(tree, 'Forget: School run', 'button'));
    tree = screen();
    expect(asked).toEqual([{ title: 'Forget “School run”?', body: 'This can’t be undone.', confirmLabel: 'Forget' }]);
    expect(actions.forgetRoutineAction).not.toHaveBeenCalled();
    expect(text(tree)).toContain('School run');
    h.confirmAnswer = true;
    await click(byName(tree, 'Forget: School run', 'button'));
    tree = screen();
    expect(actions.forgetRoutineAction).toHaveBeenCalledWith({ id: 'rt-1' });
    expect(has(tree, 'School run')).toBe(false);
  });

  it('CONTROL-F86A4CF22BF3 Reset asks first, naming the member, and a no keeps what Bubaly learned', async () => {
    h.confirmAnswer = false;
    let tree: ReactNode = await mount();
    await click(byName(tree, 'Reset: Ada', 'button'));
    await click(byName(tree, 'Reset: A family member', 'button'));
    tree = screen();
    expect(asked).toEqual([
      { title: 'Reset what Bubaly learned about Ada?', body: 'This can’t be undone.', confirmLabel: 'Reset' },
      { title: 'Reset what Bubaly learned about A family member?', body: 'This can’t be undone.', confirmLabel: 'Reset' },
    ]);
    expect(actions.resetMemberTraitsAction).not.toHaveBeenCalled();
    expect(text(tree)).toContain('Follows through 74% of the time');
  });

  it('the suggestion answers and the inline Clear question do not ask a second time', async () => {
    let tree: ReactNode = await mount();
    await click(byName(tree, 'Confirm: Favourite snack', 'button'));
    tree = screen();
    await click(byName(tree, 'Dismiss: Shoe size', 'button'));
    tree = screen();
    await click(byName(tree, 'Clear', 'button'));
    tree = screen();
    await click(byName(tree, /Yes, forget it all/, 'button'));
    expect(asked).toEqual([]);
    expect(actions.clearAiMemoryAction).toHaveBeenCalledTimes(1);
  });
});
