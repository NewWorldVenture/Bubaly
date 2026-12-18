// components/admin/service-descriptions-editor.tsx — the super-admin Service
// Catalog editor at /admin/services. It lists every service grouped as the
// "All Services" catalog, each with an editable one-line description. A search
// box filters the rows live; each row has a textarea, a Save button (enabled
// only when the row is dirty) and, on a customized row, a Reset button that
// drops the override so the shipped default applies again.
//
// The REAL ServiceDescriptionsEditor, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: React's hooks (slots), the toast, the
// locale provider and the server action, which is modelled on the real one's
// contract (trim; '' or the shipped default drops the override and answers the
// default; otherwise answers what was stored).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SERVICE_DESCRIPTIONS } from '@/lib/services/descriptions';
import { byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({
  calls: [] as { key: string; description: string }[],
  refuse: null as string | null,
  hold: null as Promise<void> | null,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The confirm primitive, recording each question so a test can read what was asked.
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => {
    asked.push(request);
    return h.confirmAnswer;
  },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/admin/services/actions', async () => {
  const { SERVICE_DESCRIPTIONS: defaults } = await import('@/lib/services/descriptions');
  return {
    saveServiceDescriptionAction: async ({ key, description }: { key: string; description: string }) => {
      action.calls.push({ key, description });
      if (action.hold) await action.hold;
      if (action.refuse) return { ok: false as const, error: action.refuse };
      const trimmed = description.trim().slice(0, 400);
      if (!trimmed || trimmed === defaults[key]) return { ok: true as const, description: defaults[key] ?? '' };
      return { ok: true as const, description: trimmed };
    },
  };
});

const { ServiceDescriptionsEditor } = await import('@/components/admin/service-descriptions-editor');

const CAL = '/dashboard/calendar';
const INBOX = '/dashboard/inbox';
const RECIPES = '/dashboard/recipes';
const CUSTOM_CAL = 'Our own calendar blurb, set by the super admin.';
const GROUPS = [
  { title: 'Organize', items: [{ key: CAL, label: 'Calendar' }, { key: INBOX, label: 'Inbox' }] },
  { title: 'Food', items: [{ key: RECIPES, label: 'Recipes' }] },
];

// Typed out, never looked up, so a key missing from the catalogue fails.
const SEARCH_PLACEHOLDER = 'Search services…';
const SAVED_TOAST = 'Description saved.';
const RESET_TOAST = 'Description reset to the default.';

function screen(overrides: Record<string, string> = { [CAL]: CUSTOM_CAL }): ReactNode {
  return render(h.hooks, createElement(ServiceDescriptionsEditor, { groups: GROUPS, overrides }));
}

/** One service's row: its label, its textarea (found through the label) and its buttons. */
function row(tree: ReactNode, label: string) {
  const labelNode = nodes(tree).find((n) => n.type === 'label' && text(n) === label);
  if (!labelNode) throw new Error(`no row labelled ${label}`);
  const box = nodes(tree).find((n) => n.type === 'textarea' && n.props.id === labelNode.props.htmlFor) as Node;
  const card = nodes(tree).find((n) => n.type === 'div' && String(n.props.className).includes('bg-surface/40')
    && nodes(n).includes(labelNode)) as Node;
  const buttons = nodes(card).filter((n) => n.type === 'button');
  return { label: labelNode, box, card, buttons, text: text(card) };
}

const save = (tree: ReactNode, label: string) => {
  const found = row(tree, label).buttons.filter((b) => /^Saved?$/.test(text(b).trim()));
  expect(found).toHaveLength(1);
  return found[0];
};
const reset = (tree: ReactNode, label: string) => byName(row(tree, label).card, 'Reset', 'button');
const labels = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'label').map((n) => text(n));

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.confirmAnswer = true;
  asked.length = 0;
  action.calls = [];
  action.refuse = null;
  action.hold = null;
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the service catalog editor', () => {
  it('CONTROL-6F42D11DD670 the search box filters the services live by name, route or description', () => {
    let tree = screen();
    const search = () => nodes(tree).find((n) => n.type === 'input') as Node;
    expect(search().props.placeholder).toBe(SEARCH_PLACEHOLDER);
    expect(labels(tree)).toEqual(['Calendar', 'Inbox', 'Recipes']);
    expect(has(tree, 'Organize')).toBe(true);
    expect(has(tree, 'Food')).toBe(true);

    // By name, case-insensitively: only Recipes, and the empty group is gone.
    change(search(), 'RECIP');
    tree = screen();
    expect(search().props.value).toBe('RECIP');
    expect(labels(tree)).toEqual(['Recipes']);
    expect(has(tree, 'Organize')).toBe(false);
    expect(has(tree, 'Food')).toBe(true);

    // By route.
    change(search(), 'dashboard/inbox');
    tree = screen();
    expect(labels(tree)).toEqual(['Inbox']);

    // By the description in the box, the custom one included.
    change(search(), 'set by the super admin');
    tree = screen();
    expect(labels(tree)).toEqual(['Calendar']);

    // Nothing matches: no group, no row.
    change(search(), 'zzz-no-such-service');
    tree = screen();
    expect(labels(tree)).toEqual([]);
    expect(nodes(tree).filter((n) => n.type === 'section')).toHaveLength(0);

    // Cleared: everything is back.
    change(search(), '');
    tree = screen();
    expect(labels(tree)).toEqual(['Calendar', 'Inbox', 'Recipes']);
  });

  it('CONTROL-5A389802F988 each description box is labelled by its service and typing into it makes the row dirty', () => {
    let tree = screen();
    const inbox = row(tree, 'Inbox');
    // The label points at this textarea and no other.
    expect(inbox.label.props.htmlFor).toBe('service-blurb--dashboard-inbox');
    expect(inbox.box.props.id).toBe(inbox.label.props.htmlFor);
    expect(nodes(tree).filter((n) => n.props.id === inbox.box.props.id)).toHaveLength(1);
    expect(inbox.box.props.maxLength).toBe(400);
    // Starts from the shipped default (no override) and is clean.
    expect(inbox.box.props.value).toBe(SERVICE_DESCRIPTIONS[INBOX]);
    expect(save(tree, 'Inbox').props.disabled).toBe(true);
    // The customized row starts from its override.
    expect(row(tree, 'Calendar').box.props.value).toBe(CUSTOM_CAL);

    const typed = 'Every family message in one inbox.';
    change(inbox.box, typed);
    tree = screen();
    expect(row(tree, 'Inbox').box.props.value).toBe(typed);
    expect(row(tree, 'Inbox').text).toContain(`${typed.length}/400`);
    expect(save(tree, 'Inbox').props.disabled).toBe(false);
    // Only that row changed.
    expect(row(tree, 'Recipes').box.props.value).toBe(SERVICE_DESCRIPTIONS[RECIPES]);
    expect(save(tree, 'Recipes').props.disabled).toBe(true);
    // Whitespace-only edits are not a change worth saving.
    change(row(tree, 'Recipes').box, `${SERVICE_DESCRIPTIONS[RECIPES]}   `);
    tree = screen();
    expect(save(tree, 'Recipes').props.disabled).toBe(true);
  });

  it('CONTROL-C8D52FCB0882 Save stores the typed description and the row shows it as the custom one', async () => {
    let tree = screen();
    expect(has(tree, '1 customized')).toBe(true);
    expect(row(tree, 'Inbox').text).not.toContain('Custom');
    const button = save(tree, 'Inbox');
    expect(button.props.type).toBe('button');
    expect(text(button).trim()).toBe('Save');

    change(row(tree, 'Inbox').box, '   Every family message in one inbox.  ');
    tree = screen();
    await click(save(tree, 'Inbox'));
    expect(action.calls).toEqual([{ key: INBOX, description: '   Every family message in one inbox.  ' }]);
    expect(h.toasts.success).toEqual([SAVED_TOAST]);
    expect(h.toasts.error).toEqual([]);

    // The screen settles to what the server stored (trimmed), badged Custom,
    // counted, with the Saved tick and Save disabled again.
    tree = screen();
    const inbox = row(tree, 'Inbox');
    expect(inbox.box.props.value).toBe('Every family message in one inbox.');
    expect(inbox.text).toContain('Custom');
    expect(has(tree, '2 customized')).toBe(true);
    expect(text(save(tree, 'Inbox')).trim()).toBe('Saved');
    expect(save(tree, 'Inbox').props.disabled).toBe(true);
    expect(reset(tree, 'Inbox').props.disabled).toBe(false);
  });

  it('CONTROL-C8D52FCB0882 Save is disabled while its write is in flight', async () => {
    let tree = screen();
    change(row(tree, 'Recipes').box, 'Cook from the family book.');
    tree = screen();
    let release!: () => void;
    action.hold = new Promise<void>((resolve) => { release = resolve; });
    const pending = (save(tree, 'Recipes').props.onClick as () => Promise<boolean>)();
    tree = screen();
    expect(save(tree, 'Recipes').props.disabled).toBe(true);
    // Other rows are not held up.
    change(row(tree, 'Inbox').box, 'Another edit.');
    tree = screen();
    expect(save(tree, 'Inbox').props.disabled).toBe(false);
    release();
    await pending;
    await settle();
    tree = screen();
    expect(row(tree, 'Recipes').box.props.value).toBe('Cook from the family book.');
    expect(text(save(tree, 'Recipes')).trim()).toBe('Saved');
  });

  it('CONTROL-C8D52FCB0882 a refused Save shows the error and keeps what the admin typed', async () => {
    let tree = screen();
    change(row(tree, 'Inbox').box, 'A blurb the server refuses.');
    tree = screen();
    action.refuse = 'Not authorized.';
    await click(save(tree, 'Inbox'));
    expect(action.calls).toEqual([{ key: INBOX, description: 'A blurb the server refuses.' }]);
    expect(h.toasts.error).toEqual(['Not authorized.']);
    expect(h.toasts.success).toEqual([]);
    tree = screen();
    expect(row(tree, 'Inbox').box.props.value).toBe('A blurb the server refuses.');
    expect(row(tree, 'Inbox').text).not.toContain('Custom');
    expect(text(save(tree, 'Inbox')).trim()).toBe('Save');
    expect(save(tree, 'Inbox').props.disabled).toBe(false);
    expect(has(tree, '1 customized')).toBe(true);
  });

  it('CONTROL-11A87454046D Reset drops the override and the row shows the shipped default again', async () => {
    let tree = screen();
    // Only the customized row offers Reset.
    expect(row(tree, 'Inbox').buttons.map((b) => text(b).trim())).toEqual(['Save']);
    expect(row(tree, 'Calendar').text).toContain('Custom');
    const button = reset(tree, 'Calendar');
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);

    await click(button);
    expect(action.calls).toEqual([{ key: CAL, description: '' }]);
    expect(h.toasts.success).toEqual([RESET_TOAST]);
    tree = screen();
    const cal = row(tree, 'Calendar');
    expect(cal.box.props.value).toBe(SERVICE_DESCRIPTIONS[CAL]);
    expect(cal.text).not.toContain('Custom');
    expect(cal.buttons.map((b) => text(b).trim())).toEqual(['Save']);
    expect(save(tree, 'Calendar').props.disabled).toBe(true);
    expect(has(tree, 'All using defaults')).toBe(true);
  });

  it('CONTROL-11A87454046D a refused Reset shows the error and puts back what the box held', async () => {
    let tree = screen();
    change(row(tree, 'Calendar').box, 'Unsaved typing over the custom blurb.');
    tree = screen();
    action.refuse = 'Could not reset that description.';
    await click(reset(tree, 'Calendar'));
    expect(action.calls).toEqual([{ key: CAL, description: '' }]);
    expect(h.toasts.error).toEqual(['Could not reset that description.']);
    tree = screen();
    expect(row(tree, 'Calendar').box.props.value).toBe('Unsaved typing over the custom blurb.');
    expect(row(tree, 'Calendar').text).toContain('Custom');
    expect(has(tree, '1 customized')).toBe(true);
  });
  it('CONTROL-11A87454046D Reset asks before it deletes the custom description, and a declined ask writes nothing', async () => {
    let tree = screen();
    change(row(tree, 'Calendar').box, 'Unsaved typing over the custom blurb.');
    tree = screen();
    h.confirmAnswer = false;
    await click(reset(tree, 'Calendar'));
    // The question names the service, in the reader's language, before any write.
    expect(asked).toEqual([{
      title: 'Reset “Calendar” to the default description?',
      body: 'The custom description is removed and every member sees the shipped default again.',
      confirmLabel: 'Reset',
    }]);
    expect(action.calls).toEqual([]);
    expect(h.toasts.success).toEqual([]);
    tree = screen();
    // Nothing moved: the box keeps the typing, the row stays custom.
    expect(row(tree, 'Calendar').box.props.value).toBe('Unsaved typing over the custom blurb.');
    expect(row(tree, 'Calendar').text).toContain('Custom');
    expect(has(tree, '1 customized')).toBe(true);

    // Agreeing goes ahead.
    h.confirmAnswer = true;
    await click(reset(tree, 'Calendar'));
    expect(asked).toHaveLength(2);
    expect(action.calls).toEqual([{ key: CAL, description: '' }]);
    tree = screen();
    expect(row(tree, 'Calendar').box.props.value).toBe(SERVICE_DESCRIPTIONS[CAL]);
    expect(has(tree, 'All using defaults')).toBe(true);
  });
});
