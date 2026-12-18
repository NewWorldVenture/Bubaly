// components/modules/family-tree-module.tsx — the family tree page. A family
// sees its people as a collapsible tree or grouped by generation, opens one to
// read about them, and adds, edits or removes a person in one form (name,
// relationship, parent in the tree, birth and death year, birthplace, a linked
// family member and a bio). Every control is driven here the way a user would:
// click, type, pick, submit; and the outcome is read back from the database
// row, the screen and the toasts.
//
// The table is not in the realtime publication, so the screen changes only
// when the page re-reads it: every write below is followed by an assertion on
// what the screen then shows. A removal is asked through the app's confirm
// dialog, naming the person; the browser's own confirm() must stay unused.
//
// The REAL FamilyTreeModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, confirm, the locale
// provider and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
/** Every question the page asked before a destructive step, through the app's own confirm dialog. */
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);
/** Anything asked through the browser's own confirm(), which the page must not use. */
const nativeAsked = vi.hoisted(() => [] as string[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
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

const { FamilyTreeModule } = await import('@/components/modules/family-tree-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TABLE = 'family_tree_nodes';
const REFUSED = 'The household does not allow that.';

let db: ReturnType<typeof createInMemorySupabase>;

// Rose → Maria → Leo is one branch three generations deep; Sam stands alone.
const base = { family_id: h.app.familyId, created_by: 'user-1', death_year: null, birth_place: null, bio: null, member_id: null };
const ROSE = { ...base, id: 'node-rose', name: 'Grandma Rose', relationship: 'grandparent', parent_node_id: null, birth_year: 1940, death_year: 2015, birth_place: 'Naples, Italy', bio: 'Baked every Sunday.', created_at: '2026-01-01T00:00:00Z' };
const MARIA = { ...base, id: 'node-maria', name: 'Maria', relationship: 'parent', parent_node_id: 'node-rose', birth_year: 1968, member_id: 'member-2', created_at: '2026-01-02T00:00:00Z' };
const LEO = { ...base, id: 'node-leo', name: 'Leo', relationship: 'child', parent_node_id: 'node-maria', birth_year: 1999, created_at: '2026-01-03T00:00:00Z' };
const SAM = { ...base, id: 'node-sam', name: 'Uncle Sam', relationship: 'aunt_uncle', parent_node_id: null, birth_year: null, created_at: '2026-01-04T00:00:00Z' };

const row = (id: string) => db.table(TABLE).find((node) => node.id === id);
const named = (name: string) => db.table(TABLE).find((node) => node.name === name);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.userId = 'user-1';
  h.app.members = [
    { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null },
    { id: 'member-2', display_name: 'Maria B.', role: 'adult', is_active: true, color: null, birthday: null },
  ];
  (h.app as unknown as { role: string }).role = 'parent';
  asked.length = 0; nativeAsked.length = 0;
  vi.stubGlobal('confirm', (question: string) => { nativeAsked.push(question); return true; });
  db.seed(TABLE, [ROSE, MARIA, LEO, SAM]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(FamilyTreeModule));
const kids = (node: Node): ReactNode[] => (Array.isArray(node.props.children) ? node.props.children as ReactNode[] : [node.props.children as ReactNode]);
const cls = (node: Node) => String(node.props.className ?? '');
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialog = (tree: ReactNode, title: string): Node => {
  const found = dialogs(tree).filter((node) => node.props['aria-label'] === title);
  expect(found, `one dialog titled ${title}`).toHaveLength(1);
  return found[0];
};
/** A person's line in the tree view (the line only, not the people below them). */
function line(tree: ReactNode, name: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'div' && cls(node).startsWith('group flex') && has(node, name));
  expect(found, `one tree line for ${name}`).toHaveLength(1);
  return found[0];
}
const lines = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'div' && cls(node).startsWith('group flex'));
/** A person's card in the generations view. */
function card(tree: ReactNode, name: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'div' && cls(node).startsWith('rounded-2xl border p-4 border-') && has(node, name));
  expect(found, `one generation card for ${name}`).toHaveLength(1);
  return found[0];
}
/** A button inside `within` by its tooltip, which is all the tree line's buttons carry. */
function titled(within: Node, title: string): Node {
  const found = nodes(within).filter((node) => node.type === 'button' && node.props.title === title);
  expect(found, `one button titled ${title}`).toHaveLength(1);
  return found[0];
}
/** The control under a form label, found by the label's own words. */
function field(tree: ReactNode, label: string, type: 'input' | 'select' | 'textarea'): Node {
  const labels = nodes(form(tree)).filter((node) => node.type === 'label' && kids(node)[0] === label);
  expect(labels, `one field labelled ${label}`).toHaveLength(1);
  const controls = nodes(labels[0]).filter((node) => node.type === type);
  expect(controls, `one ${type} under ${label}`).toHaveLength(1);
  return controls[0];
}
const options = (select: Node) => nodes(select).filter((node) => node.type === 'option').map((node) => ({ value: node.props.value, label: text(node) }));
const submitButton = (tree: ReactNode): Node => {
  const found = nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found, 'one submit button in the form').toHaveLength(1);
  return found[0];
};
/** The four tiles above the tree: people, generations, living, deceased. */
const counts = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'div' && cls(node).includes('p-4 text-center')).map((node) => text(node));
const removeQuestion = (name: string) => ({ title: t('confirm.removeNamed', { name }), body: t('confirm.cannotBeUndone') });
const addTitle = () => t('dialogTitle.addToFamilyTree');
const editTitle = () => t('dialogTitle.editPerson');

/** Open the add form and type a name, so a submit is not stopped by the empty name. */
async function openAdd(name = 'Nonna Pia'): Promise<void> {
  await click(byName(screen(), t('familyTree.addPerson')));
  change(field(screen(), t('familyTree.name'), 'input'), name);
}
/** Open the edit form for a person from the generations view. */
async function openEdit(name: string): Promise<void> {
  await click(byName(screen(), t('familyTree.generations')));
  await click(byName(card(screen(), name), t('a11y.edit')));
}

describe('the page', () => {
  it('a failed read shows the error with a retry that reads the tree again', async () => {
    h.readErrors[TABLE] = 'offline';
    let tree = screen();
    const alert = nodes(tree).find((node) => node.props.role === 'alert')!;
    expect(text(alert)).toContain(t('familyTreeModule.couldNotLoadTheFamily'));
    expect(has(tree, 'Grandma Rose')).toBe(false);

    await click(byName(alert, 'Try again'));
    expect(h.refreshes).toEqual([TABLE]);
    tree = screen();
    expect(nodes(tree).filter((node) => node.props.role === 'alert')).toHaveLength(0);
    expect(has(tree, 'Grandma Rose')).toBe(true);
  });

  it('counts the people, the generations, the living and the deceased', () => {
    const tree = screen();
    const tiles = nodes(tree).filter((node) => node.type === 'div' && cls(node).includes('p-4 text-center')).map((node) => text(node));
    expect(tiles).toEqual([`4${t('familyTree.people')}`, `3${t('familyTree.generations')}`, `3${t('familyTree.living')}`, `1${t('familyTree.deceased')}`]);
  });

  it('the Generations button groups the people by generation', async () => {
    expect(has(screen(), 'Elders')).toBe(false);
    await click(byName(screen(), t('familyTree.generations')));
    const tree = screen();
    expect(lines(tree)).toHaveLength(0);
    const headings = nodes(tree).filter((node) => node.type === 'h3').map((node) => text(node));
    expect(headings).toEqual(['Elders · 2 people', 'Parents · 1 person', 'Our Generation · 1 person']);
    expect(text(card(tree, 'Grandma Rose'))).toContain('Grandparent · 1940–2015');
    expect(text(card(tree, 'Grandma Rose'))).toContain('Naples, Italy');
    expect(text(card(tree, 'Grandma Rose'))).toContain('Baked every Sunday.');
    expect(text(card(tree, 'Grandma Rose'))).toContain('1 child');
    // Maria is linked to a family member, whose avatar stands for her.
    expect(text(card(tree, 'Maria'))).toContain('Maria B.');
    expect(cls(byName(tree, t('familyTree.generations')))).toContain('bg-brand');
    expect(cls(byName(tree, t('familyTree.tree')))).not.toContain('bg-brand');
  });

  it('the Tree button goes back from the generations to the tree', async () => {
    await click(byName(screen(), t('familyTree.generations')));
    expect(lines(screen())).toHaveLength(0);
    await click(byName(screen(), t('familyTree.tree')));
    const tree = screen();
    expect(lines(tree)).toHaveLength(2);
    expect(has(tree, 'Elders')).toBe(false);
    expect(cls(byName(tree, t('familyTree.tree')))).toContain('bg-brand');
    expect(cls(byName(tree, t('familyTree.generations')))).not.toContain('bg-brand');
  });

  it('the Add person button opens an empty form to add someone', async () => {
    await click(byName(screen(), t('familyTree.addPerson')));
    const tree = screen();
    dialog(tree, addTitle());
    expect(field(tree, t('familyTree.name'), 'input').props.value).toBe('');
    expect(field(tree, t('familyTree.name'), 'input').props.required).toBe(true);
    expect(field(tree, t('familyTree.relationship'), 'select').props.value).toBe('other');
    expect(field(tree, t('familyTree.parentInTree'), 'select').props.value).toBe('');
    expect(field(tree, t('familyTree.birthYear'), 'input').props.value).toBe('');
    expect(field(tree, t('familyTree.deathYear'), 'input').props.value).toBe('');
    expect(field(tree, t('familyTree.birthplace'), 'input').props.value).toBe('');
    expect(field(tree, t('familyTree.linkToFamilyMemberOptional'), 'select').props.value).toBe('');
    expect(field(tree, t('familyTree.bioNotes'), 'textarea').props.value).toBe('');
    expect(text(submitButton(tree))).toBe('Add person');
  });

  it('an empty tree says so and its Add first person button opens the add form', async () => {
    db.replace(TABLE, []);
    let tree = screen();
    expect(has(tree, t('familyTree.yourFamilyTreeIsEmpty'))).toBe(true);
    expect(has(tree, t('familyTreeModule.startByAddingTheOldest'))).toBe(true);
    // Nothing to switch between and nothing to count.
    expect(nodes(tree).filter((node) => node.type === 'button').map((node) => text(node).trim())).toEqual([t('familyTree.addPerson'), t('familyTree.addFirstPerson')]);

    await click(byName(tree, t('familyTree.addFirstPerson')));
    tree = screen();
    dialog(tree, addTitle());
    expect(field(tree, t('familyTree.name'), 'input').props.value).toBe('');
  });
});

describe('the tree view', () => {
  it('lists each root person with their relationship, years and number of children, branches closed', () => {
    const tree = screen();
    expect(lines(tree)).toHaveLength(2);
    const rose = line(tree, 'Grandma Rose');
    expect(text(rose)).toBe('Grandma RoseGrandparent· 1940–2015†1');
    expect(text(line(tree, 'Uncle Sam'))).toBe('Uncle SamAunt / Uncle');
    expect(has(tree, 'Maria')).toBe(false);
    expect(has(tree, 'Leo')).toBe(false);
  });

  it('the arrow beside a person opens their branch and closes it again', async () => {
    let toggle = byName(line(screen(), 'Grandma Rose'), t('a11y.expand'));
    expect(toggle.props['aria-expanded']).toBe(false);
    // Someone with no children has no arrow.
    expect(nodes(line(screen(), 'Uncle Sam')).filter((node) => node.props['aria-expanded'] !== undefined)).toHaveLength(0);

    await click(toggle);
    let tree = screen();
    expect(text(line(tree, 'Maria'))).toBe('Maria B.MariaParent· b. 19681');
    expect(has(tree, 'Leo')).toBe(false);
    toggle = byName(line(tree, 'Grandma Rose'), t('a11y.collapse'));
    expect(toggle.props['aria-expanded']).toBe(true);

    await click(toggle);
    tree = screen();
    expect(lines(tree)).toHaveLength(2);
    expect(has(tree, 'Maria')).toBe(false);
  });

  it('an opened branch shows the people below, each a step further in, with their own working buttons', async () => {
    await click(byName(line(screen(), 'Grandma Rose'), t('a11y.expand')));
    await click(byName(line(screen(), 'Maria'), t('a11y.expand')));
    let tree = screen();
    expect(lines(tree)).toHaveLength(4);
    const indent = (name: string) => nodes(tree).find((node) => node.type === 'div' && kids(node)[0] === line(tree, name))!.props.style;
    expect(indent('Grandma Rose')).toEqual({ marginLeft: 0 });
    expect(indent('Maria')).toEqual({ marginLeft: 24 });
    expect(indent('Leo')).toEqual({ marginLeft: 48 });

    // The grandchild's own buttons act on the grandchild.
    await click(titled(line(tree, 'Leo'), t('familyTree.edit')));
    tree = screen();
    dialog(tree, editTitle());
    expect(field(tree, t('familyTree.name'), 'input').props.value).toBe('Leo');
    expect(field(tree, t('familyTree.parentInTree'), 'select').props.value).toBe('node-maria');
  });

  it('the View, Edit and Remove buttons on a line are named and stay reachable without a mouse', () => {
    const sam = line(screen(), 'Uncle Sam');
    const view = titled(sam, t('familyTree.view'));
    expect(view.props['aria-label']).toBe(t('familyTree.view'));
    expect(titled(sam, t('familyTree.edit')).props['aria-label']).toBe(t('familyTree.edit'));
    expect(titled(sam, t('familyTree.remove')).props['aria-label']).toBe(t('familyTree.remove'));
    // Their holder is never display:none (which no keyboard or touch screen can
    // get past); it is shown on focus and wherever there is no hover.
    const holder = nodes(sam).find((node) => node.type === 'div' && kids(node).includes(view))!;
    const classes = cls(holder).split(/\s+/);
    expect(classes).not.toContain('hidden');
    expect(classes).toEqual(expect.arrayContaining(['opacity-100', 'sm:opacity-0', 'sm:group-hover:opacity-100', 'group-focus-within:opacity-100', 'coarse:opacity-100']));
  });

  it('the View button on a line opens that person’s details', async () => {
    await click(titled(line(screen(), 'Grandma Rose'), t('familyTree.view')));
    const tree = screen();
    const details = dialog(tree, 'Grandma Rose');
    expect(text(details)).toContain('Relationship: Grandparent');
    expect(text(details)).toContain('Born: 1940, Naples, Italy');
    expect(text(details)).toContain('Died: 2015');
    expect(text(details)).toContain('Baked every Sunday.');
  });

  it('the Edit button on a line opens the form filled with that person', async () => {
    await click(titled(line(screen(), 'Grandma Rose'), t('familyTree.edit')));
    const tree = screen();
    dialog(tree, editTitle());
    expect(field(tree, t('familyTree.name'), 'input').props.value).toBe('Grandma Rose');
    expect(field(tree, t('familyTree.relationship'), 'select').props.value).toBe('grandparent');
    expect(field(tree, t('familyTree.parentInTree'), 'select').props.value).toBe('');
    expect(field(tree, t('familyTree.birthYear'), 'input').props.value).toBe('1940');
    expect(field(tree, t('familyTree.deathYear'), 'input').props.value).toBe('2015');
    expect(field(tree, t('familyTree.birthplace'), 'input').props.value).toBe('Naples, Italy');
    expect(field(tree, t('familyTree.bioNotes'), 'textarea').props.value).toBe('Baked every Sunday.');
    expect(text(submitButton(tree))).toBe('Save');
  });

  it('the Remove button on a line asks first and then takes that person off the tree', async () => {
    h.confirmAnswer = false;
    await click(titled(line(screen(), 'Uncle Sam'), t('familyTree.remove')));
    // Asked in the app's own dialog, naming the person.
    expect(asked).toEqual([removeQuestion('Uncle Sam')]);
    expect(nativeAsked).toEqual([]);
    expect(row('node-sam')).toBeDefined();
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(lines(screen())).toHaveLength(2);

    h.confirmAnswer = true;
    await click(titled(line(screen(), 'Uncle Sam'), t('familyTree.remove')));
    expect(asked).toEqual([removeQuestion('Uncle Sam'), removeQuestion('Uncle Sam')]);
    expect(nativeAsked).toEqual([]);
    expect(row('node-sam')).toBeUndefined();
    expect(db.table(TABLE).map((node) => node.id)).toEqual(['node-rose', 'node-maria', 'node-leo']);
    expect(h.toasts).toEqual({ success: [t('familyTreeModule.removed')], error: [] });
    // And the person leaves the screen without a reload.
    const tree = screen();
    expect(has(tree, 'Uncle Sam')).toBe(false);
    expect(lines(tree)).toHaveLength(1);
    expect(counts(tree)[0]).toBe(`3${t('familyTree.people')}`);
  });
});

describe('the generations view', () => {
  it('the Edit button on a card opens the form filled with that person', async () => {
    await click(byName(screen(), t('familyTree.generations')));
    await click(byName(card(screen(), 'Maria'), t('a11y.edit')));
    const tree = screen();
    dialog(tree, editTitle());
    expect(field(tree, t('familyTree.name'), 'input').props.value).toBe('Maria');
    expect(field(tree, t('familyTree.relationship'), 'select').props.value).toBe('parent');
    expect(field(tree, t('familyTree.parentInTree'), 'select').props.value).toBe('node-rose');
    expect(field(tree, t('familyTree.birthYear'), 'input').props.value).toBe('1968');
    expect(field(tree, t('familyTree.linkToFamilyMemberOptional'), 'select').props.value).toBe('member-2');
  });

  it('the Delete button on a card asks first and then takes that person off the tree', async () => {
    await click(byName(screen(), t('familyTree.generations')));
    h.confirmAnswer = false;
    await click(byName(card(screen(), 'Leo'), t('a11y.delete')));
    expect(asked).toEqual([removeQuestion('Leo')]);
    expect(nativeAsked).toEqual([]);
    expect(row('node-leo')).toBeDefined();
    expect(has(screen(), 'Leo')).toBe(true);

    h.confirmAnswer = true;
    await click(byName(card(screen(), 'Leo'), t('a11y.delete')));
    expect(nativeAsked).toEqual([]);
    expect(row('node-leo')).toBeUndefined();
    expect(db.table(TABLE)).toHaveLength(3);
    expect(h.toasts).toEqual({ success: [t('familyTreeModule.removed')], error: [] });
    // And the card leaves the screen without a reload.
    const tree = screen();
    expect(has(tree, 'Leo')).toBe(false);
    expect(nodes(tree).filter((node) => node.type === 'h3').map((node) => text(node))).toEqual(['Elders · 2 people', 'Parents · 1 person']);
  });

  it('a delete the database refuses says why and keeps the person', async () => {
    await click(byName(screen(), t('familyTree.generations')));
    h.fault = (table, calls) => (table === TABLE && calls.includes('delete') ? { message: REFUSED } : null);
    await click(byName(card(screen(), 'Leo'), t('a11y.delete')));
    expect(row('node-leo')).toBeDefined();
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toHaveLength(1);
    expect(has(screen(), 'Leo')).toBe(true);
  });

  it('a delete that removes nothing is not reported as removed', async () => {
    await click(byName(screen(), t('familyTree.generations')));
    const tree = screen();
    // Gone from the database (or held back by row security) while still on screen.
    db.replace(TABLE, db.table(TABLE).filter((node) => node.id !== 'node-leo'));
    await click(byName(card(tree, 'Leo'), t('a11y.delete')));
    expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
    // The screen is re-read, so it stops offering someone who is not there.
    expect(has(screen(), 'Leo')).toBe(false);
  });
});

describe('a person’s details', () => {
  const open = async (name: string, from: string | null = null) => {
    if (from) await click(byName(line(screen(), from), t('a11y.expand')));
    await click(titled(line(screen(), name), t('familyTree.view')));
  };

  it('the details dialog names the linked family member and closes from its own close', async () => {
    await open('Maria', 'Grandma Rose');
    let tree = screen();
    const details = dialog(tree, 'Maria');
    expect(text(details)).toContain('Relationship: Parent');
    expect(text(details)).toContain('Born: 1968');
    expect(text(details)).not.toContain('Died:');
    expect(text(details)).toContain(`${t('familyTree.linkedMember')} Maria B.`);

    (details.props.onClose as () => void)();
    tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(has(tree, 'Maria')).toBe(true);
  });

  it('the Close button closes the details', async () => {
    await open('Grandma Rose');
    await click(byName(dialog(screen(), 'Grandma Rose'), t('familyTree.close')));
    expect(dialogs(screen())).toHaveLength(0);
    expect(db.table(TABLE)).toHaveLength(4);
  });

  it('the Edit button in the details swaps them for the form filled with that person', async () => {
    await open('Maria', 'Grandma Rose');
    await click(byName(dialog(screen(), 'Maria'), t('familyTree.edit')));
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(1);
    dialog(tree, editTitle());
    expect(field(tree, t('familyTree.name'), 'input').props.value).toBe('Maria');
    expect(field(tree, t('familyTree.parentInTree'), 'select').props.value).toBe('node-rose');
    expect(field(tree, t('familyTree.linkToFamilyMemberOptional'), 'select').props.value).toBe('member-2');
  });
});

describe('the add and edit form', () => {
  it('closing the dialog drops the form and forgets who was being edited', async () => {
    await openEdit('Maria');
    const editing = dialog(screen(), editTitle());
    (editing.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(row('node-maria')).toMatchObject({ name: 'Maria', parent_node_id: 'node-rose' });

    // The next form is an add, not an edit of Maria.
    await click(byName(screen(), t('familyTree.addPerson')));
    const tree = screen();
    dialog(tree, addTitle());
    expect(field(tree, t('familyTree.name'), 'input').props.value).toBe('');
  });

  it('submitting the add form saves a new person for this family and closes the form', async () => {
    await openAdd('  Nonna Pia  ');
    await submit(form(screen()));
    expect(db.table(TABLE)).toHaveLength(5);
    expect(named('Nonna Pia')).toMatchObject({
      family_id: h.app.familyId, created_by: 'user-1', name: 'Nonna Pia', relationship: 'other', parent_node_id: null,
      birth_year: null, death_year: null, birth_place: null, bio: null, member_id: null,
    });
    expect(h.toasts).toEqual({ success: [t('familyTreeModule.addedToFamilyTree')], error: [] });
    // The new person is on the tree without a reload.
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(text(line(tree, 'Nonna Pia'))).toBe('Nonna PiaOther');
    expect(lines(tree)).toHaveLength(3);
    expect(counts(tree)[0]).toBe(`5${t('familyTree.people')}`);
  });

  it('submitting the edit form saves the changes to that person only and closes the form', async () => {
    await openEdit('Maria');
    change(field(screen(), t('familyTree.name'), 'input'), 'Maria Rossi');
    change(field(screen(), t('familyTree.birthYear'), 'input'), '1969');
    expect(text(submitButton(screen()))).toBe('Save');
    await submit(form(screen()));
    expect(db.table(TABLE)).toHaveLength(4);
    expect(row('node-maria')).toMatchObject({ name: 'Maria Rossi', birth_year: 1969, relationship: 'parent', parent_node_id: 'node-rose', member_id: 'member-2' });
    expect(row('node-rose')).toMatchObject({ name: 'Grandma Rose', birth_year: 1940 });
    expect(h.toasts).toEqual({ success: [t('familyTreeModule.updated')], error: [] });
    // The card shows the change without a reload.
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(text(card(tree, 'Maria Rossi'))).toContain('Parent · b. 1969');
    expect(nodes(tree).filter((node) => node.type === 'p' && text(node) === 'Maria')).toHaveLength(0);
  });

  it('an edit that leaves the name blank is refused and the person keeps their name', async () => {
    await openEdit('Maria');
    change(field(screen(), t('familyTree.name'), 'input'), '   ');
    await submit(form(screen()));
    expect(row('node-maria')).toMatchObject({ name: 'Maria' });
    expect(h.toasts).toEqual({ success: [], error: [t('actions.nameIsRequired')] });
    dialog(screen(), editTitle());
  });

  it('an add whose name is only spaces is refused out loud and the form stays open', async () => {
    await openAdd('   ');
    await submit(form(screen()));
    expect(db.table(TABLE)).toHaveLength(4);
    expect(h.toasts).toEqual({ success: [], error: [t('actions.nameIsRequired')] });
    dialog(screen(), addTitle());
  });

  it('an add the database refuses says why and keeps the form open with what was typed', async () => {
    await openAdd('Nonna Pia');
    h.fault = (table, calls) => (table === TABLE && calls.includes('insert') ? { message: REFUSED } : null);
    await submit(form(screen()));
    expect(db.table(TABLE)).toHaveLength(4);
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toHaveLength(1);
    const tree = screen();
    dialog(tree, addTitle());
    expect(field(tree, t('familyTree.name'), 'input').props.value).toBe('Nonna Pia');
    expect(submitButton(tree).props.disabled).toBe(false);
  });

  it('an edit the database refuses says why and keeps the form open', async () => {
    await openEdit('Maria');
    change(field(screen(), t('familyTree.name'), 'input'), 'Maria Rossi');
    h.fault = (table, calls) => (table === TABLE && calls.includes('update') ? { message: REFUSED } : null);
    await submit(form(screen()));
    expect(row('node-maria')).toMatchObject({ name: 'Maria' });
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toHaveLength(1);
    dialog(screen(), editTitle());
  });

  it('an edit that changes nothing in the database is not reported as updated', async () => {
    await openEdit('Maria');
    change(field(screen(), t('familyTree.name'), 'input'), 'Maria Rossi');
    db.replace(TABLE, db.table(TABLE).filter((node) => node.id !== 'node-maria'));
    await submit(form(screen()));
    expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
    dialog(screen(), editTitle());
  });

  it('the Name field is what the person is saved as, and an empty name saves nobody', async () => {
    await click(byName(screen(), t('familyTree.addPerson')));
    const name = field(screen(), t('familyTree.name'), 'input');
    expect(name.props.required).toBe(true);
    expect(name.props.placeholder).toBe(t('familyTree.eGGrandmaRose'));
    change(name, '   ');
    await submit(form(screen()));
    expect(db.table(TABLE)).toHaveLength(4);
    expect(h.toasts).toEqual({ success: [], error: [t('actions.nameIsRequired')] });

    change(field(screen(), t('familyTree.name'), 'input'), 'Zio Beppe');
    expect(field(screen(), t('familyTree.name'), 'input').props.value).toBe('Zio Beppe');
    await submit(form(screen()));
    expect(named('Zio Beppe')).toMatchObject({ name: 'Zio Beppe' });
  });

  it('the Relationship picker offers every relationship and saves the one chosen', async () => {
    await openAdd();
    const relationship = field(screen(), t('familyTree.relationship'), 'select');
    expect(options(relationship)).toHaveLength(17);
    expect(options(relationship)).toContainEqual({ value: 'great_grandparent', label: 'Great-Grandparent' });
    change(relationship, 'great_grandparent');
    expect(field(screen(), t('familyTree.relationship'), 'select').props.value).toBe('great_grandparent');
    await submit(form(screen()));
    expect(named('Nonna Pia')).toMatchObject({ relationship: 'great_grandparent' });
  });

  it('the Parent in tree picker offers everyone on the tree and saves the one chosen', async () => {
    await openAdd();
    const parent = field(screen(), t('familyTree.parentInTree'), 'select');
    expect(options(parent)).toEqual([
      { value: '', label: t('familyTree.rootNoParent') },
      { value: 'node-rose', label: 'Grandma Rose' }, { value: 'node-maria', label: 'Maria' },
      { value: 'node-leo', label: 'Leo' }, { value: 'node-sam', label: 'Uncle Sam' },
    ]);
    change(parent, 'node-sam');
    expect(field(screen(), t('familyTree.parentInTree'), 'select').props.value).toBe('node-sam');
    await submit(form(screen()));
    expect(named('Nonna Pia')).toMatchObject({ parent_node_id: 'node-sam' });
  });

  it('the Parent in tree picker leaves out the person being edited and everyone below them, and moves them when changed', async () => {
    await openEdit('Maria');
    const parent = field(screen(), t('familyTree.parentInTree'), 'select');
    expect(options(parent).map((option) => option.value)).toEqual(['', 'node-rose', 'node-sam']);
    change(parent, 'node-sam');
    await submit(form(screen()));
    expect(row('node-maria')).toMatchObject({ parent_node_id: 'node-sam' });
    expect(h.toasts).toEqual({ success: [t('familyTreeModule.updated')], error: [] });
    // On screen she now hangs below Sam: Rose has no children left, Sam has one.
    await click(byName(screen(), t('familyTree.tree')));
    const tree = screen();
    expect(text(line(tree, 'Grandma Rose'))).toBe('Grandma RoseGrandparent· 1940–2015†');
    expect(text(line(tree, 'Uncle Sam'))).toBe('Uncle SamAunt / Uncle1');
  });

  it('the Birth year field saves the year typed', async () => {
    await openAdd();
    const year = field(screen(), t('familyTree.birthYear'), 'input');
    expect(year.props).toMatchObject({ type: 'number', min: '1800', max: '2030' });
    change(year, '1921');
    expect(field(screen(), t('familyTree.birthYear'), 'input').props.value).toBe('1921');
    await submit(form(screen()));
    expect(named('Nonna Pia')).toMatchObject({ birth_year: 1921, death_year: null });
  });

  it('the Death year field saves the year typed', async () => {
    await openAdd();
    const year = field(screen(), t('familyTree.deathYear'), 'input');
    expect(year.props).toMatchObject({ type: 'number', min: '1800', max: '2030' });
    change(year, '1987');
    expect(field(screen(), t('familyTree.deathYear'), 'input').props.value).toBe('1987');
    await submit(form(screen()));
    expect(named('Nonna Pia')).toMatchObject({ death_year: 1987, birth_year: null });
  });

  it('the Birthplace field saves the place typed, trimmed', async () => {
    await openAdd();
    const place = field(screen(), t('familyTree.birthplace'), 'input');
    expect(place.props.placeholder).toBe(t('familyTree.naplesItaly'));
    change(place, '  Palermo, Sicily ');
    expect(field(screen(), t('familyTree.birthplace'), 'input').props.value).toBe('  Palermo, Sicily ');
    await submit(form(screen()));
    expect(named('Nonna Pia')).toMatchObject({ birth_place: 'Palermo, Sicily' });
  });

  it('the Link to family member picker offers the family’s members and saves the one chosen', async () => {
    await openAdd();
    const member = field(screen(), t('familyTree.linkToFamilyMemberOptional'), 'select');
    expect(options(member)).toEqual([
      { value: '', label: t('familyTree.none') }, { value: 'member-1', label: 'Ada' }, { value: 'member-2', label: 'Maria B.' },
    ]);
    change(member, 'member-1');
    expect(field(screen(), t('familyTree.linkToFamilyMemberOptional'), 'select').props.value).toBe('member-1');
    await submit(form(screen()));
    expect(named('Nonna Pia')).toMatchObject({ member_id: 'member-1' });
  });

  it('the Bio / Notes box saves the story typed, trimmed', async () => {
    await openAdd();
    const bio = field(screen(), t('familyTree.bioNotes'), 'textarea');
    expect(bio.props.placeholder).toBe(t('familyTree.tellTheirStory'));
    change(bio, ' Sailed from Genoa in 1946. ');
    expect(field(screen(), t('familyTree.bioNotes'), 'textarea').props.value).toBe(' Sailed from Genoa in 1946. ');
    await submit(form(screen()));
    expect(named('Nonna Pia')).toMatchObject({ bio: 'Sailed from Genoa in 1946.' });
  });

  it('the Cancel button closes the form without saving and forgets who was being edited', async () => {
    await openEdit('Maria');
    change(field(screen(), t('familyTree.name'), 'input'), 'Maria Rossi');
    const cancel = byName(form(screen()), t('familyTree.cancel'));
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(row('node-maria')).toMatchObject({ name: 'Maria' });
    expect(h.toasts).toEqual({ success: [], error: [] });

    await click(byName(screen(), t('familyTree.addPerson')));
    dialog(screen(), addTitle());
    expect(field(screen(), t('familyTree.name'), 'input').props.value).toBe('');
  });

  it('the submit button is the form’s own, reads Add person or Save, and is busy while the save runs', async () => {
    await openAdd('Nonna Pia');
    let button = submitButton(screen());
    expect(button.props.type).toBe('submit');
    expect(text(button)).toBe('Add person');
    expect(button.props.disabled).toBe(false);

    const saving = submit(form(screen()));
    button = submitButton(screen());
    expect(button.props.disabled).toBe(true);
    expect(button.props['data-loading']).toBe(true);
    await saving;
    await settle();
    expect(named('Nonna Pia')).toBeDefined();
    expect(dialogs(screen())).toHaveLength(0);

    await openEdit('Maria');
    button = submitButton(screen());
    expect(button.props.type).toBe('submit');
    expect(text(button)).toBe('Save');
  });
});
