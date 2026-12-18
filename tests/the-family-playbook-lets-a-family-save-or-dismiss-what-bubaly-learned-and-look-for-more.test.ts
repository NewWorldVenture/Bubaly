// components/modules/playbook-module.tsx — the Family Playbook. Bubaly learns
// durable patterns from the household's activity and proposes them as cards;
// the family saves the ones worth keeping into the Knowledge Base or dismisses
// them, and can ask Bubaly to look again. Every control on the screen is driven
// here the way a user would press it, and the outcome is read back from the
// server action's arguments, the screen and the toasts.
//
// The REAL PlaybookModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the three
// server actions, the realtime hook, app context, toast, the locale provider,
// next/link and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  refreshPlaybookAction: vi.fn(),
  acceptSuggestionAction: vi.fn(),
  dismissSuggestionAction: vi.fn(),
}));

// React with slot hooks, and a `useTransition` whose `isPending` is true for as
// long as the async transition runs, the way React 19 reports an async action.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [pending, setPending] = react.useState(false) as unknown as [boolean, (v: boolean) => void];
      const start = (run: () => unknown) => {
        setPending(true);
        const done = () => setPending(false);
        void Promise.resolve(run()).then(done, done);
      };
      return [pending, start];
    },
  };
});
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
// The shared ErrorState with its retry button, so the retry is reachable as the
// user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});
vi.mock('@/app/(app)/dashboard/playbook/playbook-actions', () => actions);

const { PlaybookModule } = await import('@/components/modules/playbook-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TABLE = 'family_playbook_suggestions';
const FAMILY_ID = h.app.familyId;

const TACOS = {
  id: 'a0000000-0000-4000-8000-000000000001', family_id: FAMILY_ID, member_id: null, category: 'food',
  label: 'Favorite dinner', value: 'Taco Tuesday', evidence: 'Planned 6 times', confidence: 90,
  status: 'suggested', expires_at: null, signature: 'meal:tacos',
};
const OAT_MILK = {
  id: 'a0000000-0000-4000-8000-000000000002', family_id: FAMILY_ID, member_id: null, category: 'food',
  label: 'Grocery staple', value: 'Oat milk', evidence: 'Added 9 times', confidence: 70,
  status: 'suggested', expires_at: null, signature: 'grocery:oat milk',
};
const PANCAKES = {
  id: 'a0000000-0000-4000-8000-000000000003', family_id: FAMILY_ID, member_id: null, category: 'traditions',
  label: 'Tradition', value: 'Pancakes on Christmas morning', evidence: 'Every December', confidence: 80,
  status: 'suggested', expires_at: null, signature: 'tradition:pancakes',
};

let db: ReturnType<typeof createInMemorySupabase>;

/** What the server does on accept/dismiss: move the row's status. */
const move = (id: string, status: string) => {
  const row = db.table(TABLE).find((r) => r.id === id);
  if (row) row.status = status;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  actions.refreshPlaybookAction.mockReset();
  actions.acceptSuggestionAction.mockReset().mockImplementation(async ({ id }: { id: string }) => { move(id, 'accepted'); return { ok: true }; });
  actions.dismissSuggestionAction.mockReset().mockImplementation(async ({ id }: { id: string }) => { move(id, 'dismissed'); return { ok: true }; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(PlaybookModule));
const cardOf = (tree: ReactNode, id: string): Node => {
  const found = nodes(tree).find((n) => n.type === 'li' && n.props.id === `suggestion-${id}`);
  if (!found) throw new Error(`no card for ${id}`);
  return found;
};
const hasCard = (tree: ReactNode, id: string) => nodes(tree).some((n) => n.type === 'li' && n.props.id === `suggestion-${id}`);
const dismissOn = (tree: ReactNode, id: string) => byName(cardOf(tree, id), t('playbook.dismiss'), 'button');
const saveOn = (tree: ReactNode, id: string) => byName(cardOf(tree, id), t('playbook.save'), 'button');
/** The tile's number: the figure printed right above `label` in its StatTile. */
const tile = (tree: ReactNode, label: string) => {
  const kids = (n: Node) => ([] as ReactNode[]).concat(n.props.children as ReactNode).filter(Boolean) as Node[];
  const box = nodes(tree).find((n) => n.type === 'div' && kids(n).some((c) => c.type === 'p' && text(c) === label));
  if (!box) throw new Error(`no tile ${label}`);
  const figure = kids(box).find((c) => c.type === 'p' && text(c) !== label)!;
  return Number(text(figure));
};
/** The header's "Find new insights" button (the one with the refresh icon), not the empty state's. */
const headerButton = (tree: ReactNode) => {
  const header = nodes(tree).find((n) => n.type === 'header');
  return nodes(header!.props.children as ReactNode).find((n) => n.type === 'button')!;
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};

describe('the Family Playbook', () => {
  it('the header "Find new insights" button asks Bubaly to learn again, spins while it learns, and shows what it found', async () => {
    db.seed(TABLE, [TACOS]);
    const gate = deferred<{ ok: boolean; added: number }>();
    actions.refreshPlaybookAction.mockImplementation(async () => {
      await gate.promise;
      db.seed(TABLE, [OAT_MILK, PANCAKES]);
      return { ok: true, added: 2 };
    });

    let tree = screen();
    const button = headerButton(tree);
    expect(text(button).trim()).toBe(t('playbook.findNewInsights'));
    expect(button.props.disabled).toBe(false);
    expect(hasCard(tree, OAT_MILK.id)).toBe(false);

    await click(button);
    expect(actions.refreshPlaybookAction).toHaveBeenCalledTimes(1);
    expect(actions.refreshPlaybookAction).toHaveBeenCalledWith();

    // While learning: the button is disabled and its icon spins.
    tree = screen();
    const busy = headerButton(tree);
    expect(busy.props.disabled).toBe(true);
    const icon = nodes(busy).find((n) => typeof n.props.className === 'string' && n.props.className.includes('h-4 w-4'));
    expect(String(icon?.props.className)).toContain('animate-spin');

    gate.resolve({ ok: true, added: 2 });
    await settle(); await settle();

    tree = screen();
    expect(headerButton(tree).props.disabled).toBe(false);
    expect(h.toasts.success).toEqual([t('playbook.foundMany', { n: 2 })]);
    expect(hasCard(tree, OAT_MILK.id)).toBe(true);
    expect(hasCard(tree, PANCAKES.id)).toBe(true);
    expect(tile(tree, t('playbook.toReview'))).toBe(3);
  });

  it('the header "Find new insights" button says why when learning fails, and leaves the screen as it was', async () => {
    db.seed(TABLE, [TACOS]);
    actions.refreshPlaybookAction.mockResolvedValue({ ok: false, error: 'Could not read everything Bubaly needs' });
    let tree = screen();
    await click(headerButton(tree));
    await settle();
    tree = screen();
    expect(h.toasts.error).toEqual(['Could not read everything Bubaly needs']);
    expect(h.toasts.success).toEqual([]);
    expect(h.refreshes).toEqual([]);
    expect(hasCard(tree, TACOS.id)).toBe(true);
  });

  it('the Knowledge Base tile is a link that opens the Knowledge Base', () => {
    const tree = screen();
    const link = nodes(tree).find((n) => n.type === 'a' && n.props.href === '/dashboard/knowledge');
    expect(link).toBeDefined();
    expect(text(link!)).toContain(t('playbook.knowledgeBase'));
    expect(text(link!)).toContain(t('playbook.open'));
  });

  it('the error state\'s retry re-reads the suggestions and shows them once the read succeeds', async () => {
    db.seed(TABLE, [TACOS]);
    h.rows[TABLE] = [];
    h.readErrors[TABLE] = 'Could not load suggestions';
    let tree = screen();
    const alert = nodes(tree).find((n) => n.props.role === 'alert');
    expect(alert && text(alert)).toContain('Could not load suggestions');
    expect(hasCard(tree, TACOS.id)).toBe(false);

    await click(byName(alert!, 'Try again', 'button'));
    expect(h.refreshes).toEqual([TABLE]);

    tree = screen();
    expect(nodes(tree).some((n) => n.props.role === 'alert')).toBe(false);
    expect(hasCard(tree, TACOS.id)).toBe(true);
  });

  it('the empty state\'s "Find new insights" button learns and puts the new cards on screen', async () => {
    actions.refreshPlaybookAction.mockImplementation(async () => {
      db.seed(TABLE, [OAT_MILK]);
      return { ok: true, added: 1 };
    });
    let tree = screen();
    expect(has(tree, t('playbook.nothingToReviewRightNow'))).toBe(true);
    // Not the header's button: the one inside the empty state, beside its message.
    const header = nodes(tree).find((n) => n.type === 'header')!;
    const inHeader = new Set(nodes(header));
    const emptyButton = nodes(tree).find((n) => n.type === 'button' && !inHeader.has(n))!;
    expect(text(emptyButton).trim()).toBe(t('playbook.findNewInsights'));
    expect(emptyButton.props.disabled).toBe(false);

    await click(emptyButton);
    await settle();
    expect(actions.refreshPlaybookAction).toHaveBeenCalledTimes(1);

    tree = screen();
    expect(h.toasts.success).toEqual([t('playbook.foundOne')]);
    expect(has(tree, t('playbook.nothingToReviewRightNow'))).toBe(false);
    expect(hasCard(tree, OAT_MILK.id)).toBe(true);
  });

  it('the empty state\'s "Find new insights" button says so honestly when nothing new was learned', async () => {
    actions.refreshPlaybookAction.mockResolvedValue({ ok: true, added: 0 });
    let tree = screen();
    const header = nodes(tree).find((n) => n.type === 'header')!;
    const inHeader = new Set(nodes(header));
    const emptyButton = nodes(tree).find((n) => n.type === 'button' && !inHeader.has(n))!;
    await click(emptyButton);
    await settle();
    tree = screen();
    expect(h.toasts.success).toEqual([t('playbook.noNewPatterns')]);
    expect(has(tree, t('playbook.nothingToReviewRightNow'))).toBe(true);
  });

  it('the Dismiss button on a card dismisses that suggestion and takes the card off screen', async () => {
    db.seed(TABLE, [TACOS, OAT_MILK]);
    const gate = deferred<void>();
    actions.dismissSuggestionAction.mockImplementation(async ({ id }: { id: string }) => {
      await gate.promise; move(id, 'dismissed'); return { ok: true };
    });

    let tree = screen();
    const dismiss = dismissOn(tree, OAT_MILK.id);
    expect(dismiss.type).toBe('button');
    expect(dismiss.props['aria-label']).toBe(t('playbook.dismiss'));
    expect(dismiss.props.title).toBe(t('playbook.notUseful'));

    const pressed = click(dismiss);
    tree = screen();
    // While it runs, that card's buttons are held; the other card's are not.
    expect(dismissOn(tree, OAT_MILK.id).props.disabled).toBe(true);
    expect(saveOn(tree, OAT_MILK.id).props.disabled).toBe(true);
    expect(dismissOn(tree, TACOS.id).props.disabled).toBe(false);
    gate.resolve();
    await pressed;

    expect(actions.dismissSuggestionAction).toHaveBeenCalledWith({ id: OAT_MILK.id });
    tree = screen();
    expect(hasCard(tree, OAT_MILK.id)).toBe(false);
    expect(hasCard(tree, TACOS.id)).toBe(true);
    expect(tile(tree, t('playbook.toReview'))).toBe(1);
    expect(h.toasts.error).toEqual([]);
  });

  it('the Dismiss button says why a refused dismissal failed and keeps the card', async () => {
    db.seed(TABLE, [TACOS]);
    actions.dismissSuggestionAction.mockResolvedValue({ ok: false, error: 'Only a parent can dismiss this' });
    let tree = screen();
    await click(dismissOn(tree, TACOS.id));
    tree = screen();
    expect(h.toasts.error).toEqual(['Only a parent can dismiss this']);
    expect(hasCard(tree, TACOS.id)).toBe(true);
    expect(dismissOn(tree, TACOS.id).props.disabled).toBe(false);
  });

  it('the Save button saves that suggestion to the Knowledge Base, says so, and moves it to the saved count', async () => {
    db.seed(TABLE, [TACOS, OAT_MILK]);
    const gate = deferred<void>();
    actions.acceptSuggestionAction.mockImplementation(async ({ id }: { id: string }) => {
      await gate.promise; move(id, 'accepted'); return { ok: true };
    });

    let tree = screen();
    const save = saveOn(tree, TACOS.id);
    expect(save.props.type).toBe('button');
    expect(save.props.disabled).toBe(false);
    expect(tile(tree, t('playbook.savedToPlaybook'))).toBe(0);

    const pressed = click(save);
    tree = screen();
    expect(saveOn(tree, TACOS.id).props.disabled).toBe(true);
    expect(dismissOn(tree, TACOS.id).props.disabled).toBe(true);
    expect(saveOn(tree, OAT_MILK.id).props.disabled).toBe(false);
    gate.resolve();
    await pressed;

    expect(actions.acceptSuggestionAction).toHaveBeenCalledWith({ id: TACOS.id });
    expect(h.toasts.success).toEqual([t('modules.savedToKnowledgeBase', { label: TACOS.label })]);
    tree = screen();
    expect(hasCard(tree, TACOS.id)).toBe(false);
    expect(hasCard(tree, OAT_MILK.id)).toBe(true);
    expect(tile(tree, t('playbook.savedToPlaybook'))).toBe(1);
    expect(tile(tree, t('playbook.toReview'))).toBe(1);
  });

  it('the Save button says why a refused save failed and keeps the card', async () => {
    db.seed(TABLE, [TACOS]);
    actions.acceptSuggestionAction.mockResolvedValue({ ok: false, error: 'Only a parent or adult can save this' });
    let tree = screen();
    await click(saveOn(tree, TACOS.id));
    tree = screen();
    expect(h.toasts.error).toEqual(['Only a parent or adult can save this']);
    expect(h.toasts.success).toEqual([]);
    expect(hasCard(tree, TACOS.id)).toBe(true);
    expect(saveOn(tree, TACOS.id).props.disabled).toBe(false);
  });

  it('the Save button reports an action that throws and releases the card', async () => {
    db.seed(TABLE, [TACOS]);
    actions.acceptSuggestionAction.mockRejectedValue(new Error('Failed to fetch'));
    let tree = screen();
    await click(saveOn(tree, TACOS.id));
    tree = screen();
    expect(h.toasts.error).toEqual(['Failed to fetch']);
    expect(h.toasts.success).toEqual([]);
    expect(hasCard(tree, TACOS.id)).toBe(true);
    expect(saveOn(tree, TACOS.id).props.disabled).toBe(false);
    expect(dismissOn(tree, TACOS.id).props.disabled).toBe(false);
  });

  it('the Dismiss button reports an action that throws without a message in words the reader can read, and releases the card', async () => {
    db.seed(TABLE, [TACOS]);
    actions.dismissSuggestionAction.mockRejectedValue(new Error(''));
    let tree = screen();
    await click(dismissOn(tree, TACOS.id));
    tree = screen();
    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    expect(hasCard(tree, TACOS.id)).toBe(true);
    expect(dismissOn(tree, TACOS.id).props.disabled).toBe(false);
    expect(saveOn(tree, TACOS.id).props.disabled).toBe(false);
  });

  it('the Save button is held on a suggestion that has already stopped being true, while Dismiss still works', () => {
    db.seed(TABLE, [{ ...TACOS, expires_at: '2026-10-09T12:00:00.000Z' }, { ...OAT_MILK, expires_at: '2026-10-20T12:00:00.000Z' }]);
    const tree = screen();
    expect(saveOn(tree, TACOS.id).props.disabled).toBe(true);
    expect(dismissOn(tree, TACOS.id).props.disabled).toBe(false);
    expect(saveOn(tree, OAT_MILK.id).props.disabled).toBe(false);
  });
});
