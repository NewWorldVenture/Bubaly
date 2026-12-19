// components/guardian/contact-list.tsx — the list on /guardian/contacts. It
// shows the family's callers grouped by how far they are trusted, and lets a
// parent search them, filter by trust level, add one, edit one, change a
// contact's trust from a menu on its row, and remove one.
//
// The real ContactList, rendered with tests/helpers/module-harness.tsx. The
// three server actions are the module boundary: each test says what they answer
// and reads what they were asked. The role check lives in those actions
// (isManager, app/(app)/guardian/actions.ts); a refusal reaches this component
// as `{ ok: false, error }`, which is what the refusal cases feed it.
import { createElement, isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { TRUST_LEVELS } from '@/lib/guardian/trust';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const env = vi.hoisted(() => ({
  upsert: vi.fn(),
  remove: vi.fn(),
  trust: vi.fn(),
  dialog: { open: false, onClose: undefined as undefined | (() => void) },
  // What Escape does to the one open trust menu.
  menuEscape: undefined as undefined | (() => void),
  confirm: { asked: [] as { title?: string; body?: string }[] },
  // Questions asked and removals sent, in the order they happened.
  order: [] as string[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: { title?: string; body?: string }) => { env.confirm.asked.push(question); env.order.push('asked'); return h.confirmAnswer; },
}));
// The focus trap and the Escape listener need a real document; what the
// component hands each hook is recorded, so a test can press Escape the way the
// hook would: by calling the handler it was given.
vi.mock('@/lib/a11y/use-dialog-behavior', () => ({
  useDialogBehavior: (_ref: unknown, open: boolean, options: { onClose?: () => void }) => {
    env.dialog.open = open;
    env.dialog.onClose = options.onClose;
  },
}));
vi.mock('@/lib/hooks/use-dismiss-on-escape', () => ({
  useDismissOnEscape: (open: boolean, onDismiss: () => void) => { if (open) env.menuEscape = onDismiss; },
}));
vi.mock('@/app/(app)/guardian/actions', () => ({
  upsertContactAction: (input: unknown) => env.upsert(input),
  deleteContactAction: (id: string) => { env.order.push('removed'); return env.remove(id); },
  updateContactTrustAction: (id: string, trust: string) => env.trust(id, trust),
}));

const { ContactList } = await import('@/components/guardian/contact-list');
type Contact = Parameters<typeof ContactList>[0]['contacts'][number];

const ADA: Contact = {
  id: 'c-ada', name: 'Ada Lovelace', phone: '+15551234567', email: 'ada@example.com',
  trust_level: 'immediate_family', trust_override: true, notes: 'Grandma',
  total_calls: 12, total_sms: 3, last_contact_at: null, spam_score: 0, member_id: null,
};
const BEN: Contact = {
  id: 'c-ben', name: 'Ben Okafor', phone: '+442071234567', email: null,
  trust_level: 'known_contact', trust_override: false, notes: null,
  total_calls: 1, total_sms: 0, last_contact_at: null, spam_score: 0, member_id: null,
};
const NAMELESS: Contact = {
  id: 'c-nameless', name: null, phone: '5559870000', email: 'offers@junk.example',
  trust_level: 'suspected_spam', trust_override: false, notes: null,
  total_calls: 7, total_sms: 40, last_contact_at: null, spam_score: 90, member_id: null,
};
const MEMBERS = [{ id: 'member-1', display_name: 'Ada' }, { id: 'member-2', display_name: 'Theo' }];
const REFUSAL = 'Only a parent or guardian can change safety settings.';
/** A request that never arrived: the server action's promise rejects. */
const unreachable = () => Object.assign(new Error('connect ETIMEDOUT 10.0.0.1:443'), { code: 'ETIMEDOUT' });

let contacts: Contact[] = [ADA, BEN, NAMELESS];
/**
 * Render the list. React throws a component's state away when it leaves the
 * screen; the harness keeps slots by position, so a closed editor's slots are
 * dropped here, and an editor opened later starts from its props as it would
 * in the browser.
 */
function screen(): ReactNode {
  const tree = render(h.hooks, createElement(ContactList, { contacts, members: MEMBERS }));
  if (!nodes(tree).some((node) => node.props.role === 'dialog')) {
    for (const path of [...h.hooks.byPath.keys()].filter((key) => key.includes('>ContactModal'))) h.hooks.byPath.delete(path);
  }
  return tree;
}

const inside = (node: Node) => nodes(node.props.children as ReactNode);
const direct = (node: Node): Node[] => [node.props.children as ReactNode].flat(Infinity as 1).filter((child): child is Node => isValidElement(child));
const buttons = (scope: Node) => inside(scope).filter((node) => node.type === 'button');

/** Every contact row on screen: the element whose own children include the row's pencil. */
const rows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'div'
  && direct(node).some((child) => child.type === 'button' && /^Edit /.test(String(child.props['aria-label'] ?? ''))));
const rowName = (rowNode: Node) => text(inside(rowNode).filter((node) => node.type === 'p')[0]);
/** The names on screen, top to bottom. */
const names = (tree: ReactNode) => rows(tree).map(rowName);
function row(tree: ReactNode, name: string): Node {
  const found = rows(tree).filter((node) => rowName(node) === name);
  expect(found).toHaveLength(1);
  return found[0];
}
/** The trust groups on screen, top to bottom: level, heading, count, and who is in each. */
const groups = (tree: ReactNode) => nodes(tree)
  .filter((node) => node.type === 'div' && (TRUST_LEVELS as string[]).includes(String(node.key)))
  .map((node) => {
    const [, heading, count] = inside(direct(node)[0]).filter((child) => child.type === 'span').map((child) => text(child));
    return { level: node.key, heading, count, names: names(node) };
  });

/** A row's controls, by what they are: the trust badge, the open menu's options, the pencil, the bin. */
function rowControls(rowNode: Node) {
  const all = buttons(rowNode);
  const labelled = (pattern: RegExp) => all.filter((node) => pattern.test(String(node.props['aria-label'] ?? '')));
  const unlabelled = all.filter((node) => node.props['aria-label'] === undefined);
  expect(labelled(/^Edit /)).toHaveLength(1);
  expect(labelled(/^Remove /)).toHaveLength(1);
  expect(unlabelled.length).toBeGreaterThan(0);
  return { badge: unlabelled[0], options: unlabelled.slice(1), edit: labelled(/^Edit /)[0], bin: labelled(/^Remove /)[0] };
}
function option(rowNode: Node, label: string): Node {
  const found = rowControls(rowNode).options.filter((node) => text(inside(node).filter((child) => child.type === 'span')[1]) === label);
  expect(found).toHaveLength(1);
  return found[0];
}
/** The see-through layers a tap lands on outside a menu or outside the editor. */
const scrims = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'div' && Boolean(node.props['aria-hidden']) && typeof node.props.onClick === 'function');

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
function dialog(tree: ReactNode): Node {
  const open = dialogs(tree);
  expect(open).toHaveLength(1);
  return open[0];
}
const dialogTitle = (tree: ReactNode) => {
  const panel = dialog(tree);
  const titles = inside(panel).filter((node) => node.props.id === panel.props['aria-labelledby']);
  expect(titles).toHaveLength(1);
  return text(titles[0]);
};
function byPlaceholder(scope: ReactNode, placeholder: string, type: string): Node {
  const found = nodes(scope).filter((node) => node.type === type && node.props.placeholder === placeholder);
  expect(found).toHaveLength(1);
  return found[0];
}
const NAME = 'Name *';
const PHONE = 'Phone (e.g. +15551234567)';
const EMAIL = 'Email (optional)';
const NOTES = 'Notes (optional)';
const editorField = (placeholder: string, type = 'input') => byPlaceholder(dialog(screen()), placeholder, type);
function editorButton(label: string): Node {
  const found = buttons(dialog(screen())).filter((node) => text(node).trim() === label);
  expect(found).toHaveLength(1);
  return found[0];
}
/** The editor's captioned row of trust buttons. */
function trustGroup(tree: ReactNode): { caption: Node; buttons: Node[] } {
  const found = inside(dialog(tree)).filter((node) => node.props.role === 'group');
  expect(found).toHaveLength(1);
  const captions = inside(dialog(tree)).filter((node) => node.props.id === found[0].props['aria-labelledby']);
  expect(captions).toHaveLength(1);
  return { caption: captions[0], buttons: buttons(found[0]) };
}
function trustButton(label: string): Node {
  const found = trustGroup(screen()).buttons.filter((node) => text(node).trim().endsWith(` ${label}`));
  expect(found).toHaveLength(1);
  return found[0];
}
function toolbarButton(label: string): Node {
  const found = nodes(screen()).filter((node) => node.type === 'button' && text(node).trim() === label);
  expect(found).toHaveLength(1);
  return found[0];
}
/** The editor's "Family member" list, found by the caption the parent reads. */
function memberPicker(): Node {
  const found = nodes(dialog(screen())).filter((node) => node.type === 'label'
    && text(inside(node).find((child) => child.type === 'span')) === 'Family member');
  expect(found).toHaveLength(1);
  const selects = inside(found[0]).filter((node) => node.type === 'select');
  expect(selects).toHaveLength(1);
  return selects[0];
}
const memberOptions = (select: Node) => inside(select).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);
const searchBox = () => byPlaceholder(screen(), 'Search contacts…', 'input');
function trustFilter(): Node {
  const found = nodes(screen()).filter((node) => node.type === 'select');
  expect(found).toHaveLength(1);
  return found[0];
}

/** Tap "Add Contact" in the toolbar and hand back the screen with the editor on it. */
async function openAdd(): Promise<ReactNode> {
  await click(toolbarButton('Add Contact'));
  const tree = screen();
  expect(dialogs(tree)).toHaveLength(1);
  return tree;
}
/** Tap a row's pencil and hand back the screen with the editor on it. */
async function openEdit(name: string): Promise<ReactNode> {
  await click(rowControls(row(screen(), name)).edit);
  const tree = screen();
  expect(dialogs(tree)).toHaveLength(1);
  return tree;
}
/** Tap Save and hand back what the server action was asked to save. */
async function save(): Promise<Record<string, unknown>> {
  const button = editorButton('Save');
  expect(button.props.disabled).toBe(false);
  await click(button);
  expect(env.upsert).toHaveBeenCalledTimes(1);
  return env.upsert.mock.calls[0][0] as Record<string, unknown>;
}
/** Tap a row's trust badge and hand back that row with its menu open. */
async function openMenu(name: string): Promise<Node> {
  await click(rowControls(row(screen(), name)).badge);
  const opened = row(screen(), name);
  expect(rowControls(opened).options).toHaveLength(TRUST_LEVELS.length);
  return opened;
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  contacts = [ADA, BEN, NAMELESS];
  h.toasts.success = [];
  h.toasts.error = [];
  h.confirmAnswer = true;
  env.confirm.asked = [];
  env.order = [];
  env.dialog.open = false;
  env.dialog.onClose = undefined;
  env.menuEscape = undefined;
  env.upsert.mockReset().mockResolvedValue({ ok: true, data: { id: 'c-new' } });
  env.remove.mockReset().mockResolvedValue({ ok: true });
  env.trust.mockReset().mockResolvedValue({ ok: true });
});

describe('the list of contacts', () => {
  it('groups the contacts by trust level, most trusted first, with a heading and a count on each group', () => {
    contacts = [NAMELESS, BEN, ADA, { ...BEN, id: 'c-cy', name: 'Cy Young' }];
    expect(groups(screen())).toEqual([
      { level: 'immediate_family', heading: 'Immediate Family', count: '1', names: ['Ada Lovelace'] },
      { level: 'known_contact', heading: 'Known Contact', count: '2', names: ['Ben Okafor', 'Cy Young'] },
      { level: 'suspected_spam', heading: 'Suspected Spam', count: '1', names: ['Unknown'] },
    ]);
  });

  it('a contact row shows the name, initial, phone, email and how often they called and texted', () => {
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    const ada = text(row(tree, 'Ada Lovelace'));
    expect(ada.startsWith('A')).toBe(true);
    expect(ada).toContain('(555) 123-4567');
    expect(ada).toContain('ada@example.com');
    expect(ada).toContain('12 calls');
    expect(ada).toContain('3 texts');
    // A number that is not North American is shown as it was stored, and a
    // contact with no email shows none.
    const ben = text(row(tree, 'Ben Okafor'));
    expect(ben).toContain('+442071234567');
    expect(ben).not.toContain('@');
    // A caller nobody has named yet.
    const nameless = text(row(tree, 'Unknown'));
    expect(nameless.startsWith('?')).toBe(true);
    expect(nameless).toContain('(555) 987-0000');
    expect(nameless).toContain('40 texts');
  });
});

describe('finding a contact', () => {
  it('typing in the search box narrows the list by name, by email or by the stored number', () => {
    expect(searchBox().props.value).toBe('');
    change(searchBox(), 'OKAF');
    expect(searchBox().props.value).toBe('OKAF');
    expect(names(screen())).toEqual(['Ben Okafor']);
    change(searchBox(), 'Junk.Example');
    expect(names(screen())).toEqual(['Unknown']);
    change(searchBox(), '5551234');
    expect(names(screen())).toEqual(['Ada Lovelace']);
    change(searchBox(), '');
    expect(names(screen())).toEqual(['Ada Lovelace', 'Ben Okafor', 'Unknown']);
  });

  it('a number typed the way the row prints it finds that contact', () => {
    expect(text(row(screen(), 'Ada Lovelace'))).toContain('(555) 123-4567');
    change(searchBox(), '(555) 123');
    expect(names(screen())).toEqual(['Ada Lovelace']);
    change(searchBox(), '555-987');
    expect(names(screen())).toEqual(['Unknown']);
    change(searchBox(), '987-0000');
    expect(names(screen())).toEqual(['Unknown']);
    // Digits inside a name or an email search are still a text search.
    change(searchBox(), 'ada 5');
    expect(rows(screen())).toHaveLength(0);
  });

  it('the trust level filter is named, lists every level, and shows only contacts at the chosen level', () => {
    const select = trustFilter();
    expect(select.props['aria-label']).toBe('Trust Level');
    expect(select.props.value).toBe('all');
    expect(inside(select).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)])).toEqual([
      ['all', 'All trust levels'],
      ['immediate_family', '★★★★★ Immediate Family'],
      ['close_family', '★★★★ Close Family'],
      ['trusted_friend', '★★★ Trusted Friend'],
      ['known_contact', '★★ Known Contact'],
      ['unknown', '★ Unknown'],
      ['suspected_spam', '⚠ Suspected Spam'],
      ['blocked', '❌ Blocked'],
    ]);
    change(select, 'known_contact');
    expect(trustFilter().props.value).toBe('known_contact');
    expect(groups(screen())).toEqual([{ level: 'known_contact', heading: 'Known Contact', count: '1', names: ['Ben Okafor'] }]);
    change(trustFilter(), 'suspected_spam');
    expect(names(screen())).toEqual(['Unknown']);
    change(trustFilter(), 'all');
    expect(names(screen())).toEqual(['Ada Lovelace', 'Ben Okafor', 'Unknown']);
  });

  it('the search and the filter apply together', () => {
    change(searchBox(), 'example');
    expect(names(screen())).toEqual(['Ada Lovelace', 'Unknown']);
    change(trustFilter(), 'immediate_family');
    expect(names(screen())).toEqual(['Ada Lovelace']);
  });

  it('when nothing matches, the list says so and "Add one" opens the editor for a new contact', async () => {
    expect(text(screen())).not.toContain('No contacts found.');
    change(trustFilter(), 'blocked');
    const tree = screen();
    expect(rows(tree)).toHaveLength(0);
    expect(text(tree)).toContain('No contacts found.');
    await click(toolbarButton('Add one'));
    expect(dialogTitle(screen())).toBe('Add Contact');
    expect(editorField(NAME).props.value).toBe('');
  });
});

describe('adding a contact', () => {
  it('"Add Contact" opens a modal editor titled Add Contact with every field empty', async () => {
    expect(dialogs(screen())).toHaveLength(0);
    const tree = await openAdd();
    const panel = dialog(tree);
    expect(panel.props['aria-modal']).toBe('true');
    expect(dialogTitle(tree)).toBe('Add Contact');
    expect(env.dialog.open).toBe(true);
    expect(editorField(NAME).props.value).toBe('');
    expect(editorField(PHONE).props.value).toBe('');
    expect(editorField(EMAIL).props.value).toBe('');
    expect(editorField(NOTES, 'textarea').props.value).toBe('');
  });

  it('the name field takes the contact’s name, and that name is what is saved', async () => {
    await openAdd();
    expect(editorField(NAME).props.autoComplete).toBe('name');
    change(editorField(NAME), 'Grace Hopper');
    expect(editorField(NAME).props.value).toBe('Grace Hopper');
    expect((await save()).name).toBe('Grace Hopper');
  });

  it('the phone field asks for a telephone number, and what is typed is saved as the phone', async () => {
    await openAdd();
    change(editorField(NAME), 'Grace Hopper');
    expect(editorField(PHONE).props.type).toBe('tel');
    expect(editorField(PHONE).props.inputMode).toBe('tel');
    change(editorField(PHONE), '+1 (555) 222-3333');
    expect(editorField(PHONE).props.value).toBe('+1 (555) 222-3333');
    expect((await save()).phone).toBe('+1 (555) 222-3333');
  });

  it('the email field asks for an email address, and what is typed is saved as the email', async () => {
    await openAdd();
    change(editorField(NAME), 'Grace Hopper');
    expect(editorField(EMAIL).props.type).toBe('email');
    expect(editorField(EMAIL).props.inputMode).toBe('email');
    change(editorField(EMAIL), 'grace@navy.example');
    expect(editorField(EMAIL).props.value).toBe('grace@navy.example');
    expect((await save()).email).toBe('grace@navy.example');
  });

  it('the notes box takes free text, and it is saved as the contact’s notes', async () => {
    await openAdd();
    change(editorField(NAME), 'Grace Hopper');
    change(editorField(NOTES, 'textarea'), 'Calls on Sundays');
    expect(editorField(NOTES, 'textarea').props.value).toBe('Calls on Sundays');
    expect((await save()).notes).toBe('Calls on Sundays');
  });

  it('the editor’s trust buttons sit in a group captioned "Trust Level", one button per level', async () => {
    const tree = await openAdd();
    const group = trustGroup(tree);
    expect(text(group.caption)).toBe('Trust Level');
    expect(group.buttons.map((node) => text(node).trim())).toEqual([
      '★★★★★ Immediate Family', '★★★★ Close Family', '★★★ Trusted Friend', '★★ Known Contact',
      '★ Unknown', '⚠ Suspected Spam', '❌ Blocked',
    ]);
    // None of them submits or closes anything by being a default-type button.
    expect(group.buttons.map((node) => node.props.type)).toEqual(Array(7).fill('button'));
  });

  it('tapping a trust level in the editor saves the contact at that level; untouched, it is a known contact', async () => {
    await openAdd();
    change(editorField(NAME), 'Grace Hopper');
    await click(trustButton('Trusted Friend'));
    await click(trustButton('Blocked'));
    expect((await save()).trust_level).toBe('blocked');
    expect(groups(screen()).find((group) => group.level === 'blocked')?.names).toEqual(['Grace Hopper']);

    env.upsert.mockClear();
    await openAdd();
    change(editorField(NAME), 'Hedy Lamarr');
    expect((await save()).trust_level).toBe('known_contact');
  });

  it('Save sends the new contact to the server, closes the editor, says "Contact added" and puts the contact on the list', async () => {
    await openAdd();
    change(editorField(NAME), 'Grace Hopper');
    change(editorField(PHONE), '+1 (555) 222-3333');
    change(editorField(EMAIL), 'grace@navy.example');
    change(editorField(NOTES, 'textarea'), 'Calls on Sundays');
    await click(trustButton('Close Family'));
    expect(await save()).toEqual({
      id: undefined, name: 'Grace Hopper', phone: '+1 (555) 222-3333', email: 'grace@navy.example',
      notes: 'Calls on Sundays', trust_level: 'close_family', member_id: undefined,
    });
    expect(env.upsert.mock.calls[0][0]).not.toHaveProperty('id', expect.anything());
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(h.toasts).toEqual({ success: ['Contact added'], error: [] });
    expect(groups(tree)).toEqual([
      { level: 'immediate_family', heading: 'Immediate Family', count: '1', names: ['Ada Lovelace'] },
      { level: 'close_family', heading: 'Close Family', count: '1', names: ['Grace Hopper'] },
      { level: 'known_contact', heading: 'Known Contact', count: '1', names: ['Ben Okafor'] },
      { level: 'suspected_spam', heading: 'Suspected Spam', count: '1', names: ['Unknown'] },
    ]);
    const grace = text(row(tree, 'Grace Hopper'));
    expect(grace).toContain('(555) 222-3333');
    expect(grace).toContain('grace@navy.example');
    expect(grace).toContain('0 calls');
    // The new row is the saved contact: its pencil edits the id the server returned.
    await openEdit('Grace Hopper');
    expect(editorField(NOTES, 'textarea').props.value).toBe('Calls on Sundays');
    change(editorField(NAME), 'Grace B. Hopper');
    await click(editorButton('Save'));
    expect(env.upsert.mock.calls[1][0]).toMatchObject({ id: 'c-new', name: 'Grace B. Hopper' });
  });

  it('Save cannot be pressed until there is a name, nor while a save is on its way', async () => {
    await openAdd();
    expect(editorButton('Save').props.disabled).toBe(true);
    change(editorField(NAME), '   ');
    expect(editorButton('Save').props.disabled).toBe(true);
    // Pressed anyway (a disabled button's handler, called directly), a blank name saves nothing.
    await click(editorButton('Save'));
    expect(env.upsert).not.toHaveBeenCalled();
    change(editorField(NAME), 'Grace Hopper');
    expect(editorButton('Save').props.disabled).toBe(false);

    let answer!: (value: unknown) => void;
    env.upsert.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    void (editorButton('Save').props.onClick as () => void)();
    const busy = editorButton('Saving…');
    expect(busy.props.disabled).toBe(true);
    expect(dialogs(screen())).toHaveLength(1);
    answer({ ok: true, data: { id: 'c-new' } });
    await settle();
    expect(dialogs(screen())).toHaveLength(0);
    expect(names(screen())).toContain('Grace Hopper');
    expect(env.upsert).toHaveBeenCalledTimes(1);
  });

  it('a save the server refuses keeps the editor open with what was typed, shows the reason and adds nothing', async () => {
    env.upsert.mockResolvedValue({ ok: false, error: REFUSAL });
    await openAdd();
    change(editorField(NAME), 'Grace Hopper');
    change(editorField(PHONE), '+15552223333');
    await save();
    const tree = screen();
    expect(h.toasts).toEqual({ success: [], error: [REFUSAL] });
    expect(dialogTitle(tree)).toBe('Add Contact');
    expect(editorField(NAME).props.value).toBe('Grace Hopper');
    expect(editorField(PHONE).props.value).toBe('+15552223333');
    expect(editorButton('Save').props.disabled).toBe(false);
    expect(names(tree)).toEqual(['Ada Lovelace', 'Ben Okafor', 'Unknown']);
  });

  it('a save that never reaches the server says so, keeps the editor open and frees the Save button', async () => {
    env.upsert.mockRejectedValue(unreachable());
    await openAdd();
    change(editorField(NAME), 'Grace Hopper');
    await save();
    const tree = screen();
    expect(h.toasts).toEqual({ success: [], error: ['Could not save the Guardian contact.'] });
    expect(dialogTitle(tree)).toBe('Add Contact');
    expect(editorField(NAME).props.value).toBe('Grace Hopper');
    expect(editorButton('Save').props.disabled).toBe(false);
    expect(names(tree)).toEqual(['Ada Lovelace', 'Ben Okafor', 'Unknown']);
    // The second try goes through.
    env.upsert.mockReset().mockResolvedValue({ ok: true, data: { id: 'c-new' } });
    await save();
    expect(dialogs(screen())).toHaveLength(0);
    expect(names(screen())).toContain('Grace Hopper');
  });

  it('Cancel closes the editor without saving', async () => {
    await openAdd();
    change(editorField(NAME), 'Grace Hopper');
    await click(editorButton('Cancel'));
    expect(dialogs(screen())).toHaveLength(0);
    expect(env.upsert).not.toHaveBeenCalled();
    expect(names(screen())).toEqual(['Ada Lovelace', 'Ben Okafor', 'Unknown']);
    // Opened again, the abandoned draft is gone.
    await openAdd();
    expect(editorField(NAME).props.value).toBe('');
  });

  it('a tap on the dimmed backdrop behind the editor closes it without saving', async () => {
    const tree = await openAdd();
    change(editorField(NAME), 'Grace Hopper');
    const backdrop = scrims(tree);
    expect(backdrop).toHaveLength(1);
    await click(backdrop[0]);
    expect(dialogs(screen())).toHaveLength(0);
    expect(env.upsert).not.toHaveBeenCalled();
  });

  it('Escape closes the editor: the dialog’s own close handler takes it off the screen', async () => {
    await openAdd();
    expect(env.dialog.open).toBe(true);
    expect(typeof env.dialog.onClose).toBe('function');
    env.dialog.onClose!();
    expect(dialogs(screen())).toHaveLength(0);
    expect(env.upsert).not.toHaveBeenCalled();
  });
});

describe('editing a contact', () => {
  it('the pencil on a row is named for its contact and opens the editor filled in with that contact', async () => {
    const { edit } = rowControls(row(screen(), 'Ada Lovelace'));
    expect(edit.props['aria-label']).toBe('Edit Ada Lovelace');
    expect(edit.props.title).toBe('Edit Ada Lovelace');
    expect(edit.props.type).toBe('button');
    expect(rowControls(row(screen(), 'Unknown')).edit.props['aria-label']).toBe('Edit Unknown');

    const tree = await openEdit('Ada Lovelace');
    expect(dialogTitle(tree)).toBe('Edit Contact');
    expect(editorField(NAME).props.value).toBe('Ada Lovelace');
    expect(editorField(PHONE).props.value).toBe('+15551234567');
    expect(editorField(EMAIL).props.value).toBe('ada@example.com');
    expect(editorField(NOTES, 'textarea').props.value).toBe('Grandma');
    // Saved untouched, she keeps the trust level she had.
    expect(await save()).toEqual({
      id: 'c-ada', name: 'Ada Lovelace', phone: '+15551234567', email: 'ada@example.com',
      notes: 'Grandma', trust_level: 'immediate_family', member_id: undefined,
    });
  });

  it('the pencil on a different row opens that row’s contact, not the first one', async () => {
    await openEdit('Ben Okafor');
    expect(editorField(NAME).props.value).toBe('Ben Okafor');
    expect(editorField(PHONE).props.value).toBe('+442071234567');
    expect(editorField(EMAIL).props.value).toBe('');
    change(editorField(EMAIL), 'ben@okafor.example');
    expect(await save()).toMatchObject({ id: 'c-ben', email: 'ben@okafor.example', trust_level: 'known_contact' });
  });

  it('saving an edit sends the contact’s id with the changes, says "Contact updated", and the row shows them', async () => {
    await openEdit('Ada Lovelace');
    change(editorField(NAME), 'Ada King');
    change(editorField(PHONE), '+15550009999');
    change(editorField(EMAIL), 'ada.king@example.org');
    change(editorField(NOTES, 'textarea'), 'Countess');
    await click(trustButton('Close Family'));
    expect(await save()).toEqual({
      id: 'c-ada', name: 'Ada King', phone: '+15550009999', email: 'ada.king@example.org',
      notes: 'Countess', trust_level: 'close_family', member_id: undefined,
    });
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(h.toasts).toEqual({ success: ['Contact updated'], error: [] });
    expect(groups(tree)).toEqual([
      { level: 'close_family', heading: 'Close Family', count: '1', names: ['Ada King'] },
      { level: 'known_contact', heading: 'Known Contact', count: '1', names: ['Ben Okafor'] },
      { level: 'suspected_spam', heading: 'Suspected Spam', count: '1', names: ['Unknown'] },
    ]);
    const ada = text(row(tree, 'Ada King'));
    expect(ada).toContain('(555) 000-9999');
    expect(ada).toContain('ada.king@example.org');
    expect(ada).not.toContain('ada@example.com');
    // Her history is hers still.
    expect(ada).toContain('12 calls');
    // And the editor, opened again, starts from what was just saved.
    await openEdit('Ada King');
    expect(editorField(NOTES, 'textarea').props.value).toBe('Countess');
  });

  it('an edit the server refuses changes nothing on the list', async () => {
    env.upsert.mockResolvedValue({ ok: false, error: REFUSAL });
    await openEdit('Ben Okafor');
    change(editorField(NAME), 'Benjamin');
    await save();
    expect(h.toasts).toEqual({ success: [], error: [REFUSAL] });
    expect(dialogTitle(screen())).toBe('Edit Contact');
    await click(editorButton('Cancel'));
    expect(names(screen())).toEqual(['Ada Lovelace', 'Ben Okafor', 'Unknown']);
  });
});

describe('linking a contact to a family member', () => {
  it('the editor offers no one or any family member, and a new contact is saved linked to the member picked', async () => {
    await openAdd();
    expect(memberPicker().props.value).toBe('');
    expect(memberOptions(memberPicker())).toEqual([['', '—'], ['member-1', 'Ada'], ['member-2', 'Theo']]);
    change(editorField(NAME), 'Theo’s school');
    change(memberPicker(), 'member-2');
    expect(await save()).toMatchObject({ name: 'Theo’s school', member_id: 'member-2' });
  });

  it('a contact already linked to a member opens with that member picked and keeps the link when saved untouched', async () => {
    contacts = [{ ...BEN, member_id: 'member-1' }, ADA];
    await openEdit('Ben Okafor');
    expect(memberPicker().props.value).toBe('member-1');
    expect(await save()).toMatchObject({ id: 'c-ben', member_id: 'member-1' });
  });

  it('picking no one unlinks the contact', async () => {
    contacts = [{ ...BEN, member_id: 'member-1' }, ADA];
    await openEdit('Ben Okafor');
    change(memberPicker(), '');
    expect(await save()).toMatchObject({ id: 'c-ben', member_id: undefined });
  });
});

describe('changing a contact’s trust from its row', () => {
  it('the trust badge on a row shows the contact’s level, opens a menu of every level, and closes it on a second tap', async () => {
    const before = rowControls(row(screen(), 'Ben Okafor'));
    expect(text(before.badge).trim()).toBe('★★ Known Contact');
    expect(before.options).toHaveLength(0);
    const opened = await openMenu('Ben Okafor');
    expect(rowControls(opened).options.map((node) => inside(node).filter((child) => child.type === 'span').map((child) => text(child)))).toEqual([
      ['★★★★★', 'Immediate Family'], ['★★★★', 'Close Family'], ['★★★', 'Trusted Friend'], ['★★', 'Known Contact'],
      ['★', 'Unknown'], ['⚠', 'Suspected Spam'], ['❌', 'Blocked'],
    ]);
    // Only that row's menu opened.
    expect(rowControls(row(screen(), 'Ada Lovelace')).options).toHaveLength(0);
    await click(rowControls(opened).badge);
    expect(rowControls(row(screen(), 'Ben Okafor')).options).toHaveLength(0);
    expect(env.trust).not.toHaveBeenCalled();
  });

  it('a tap anywhere outside the open trust menu closes it and changes nothing, and so does Escape', async () => {
    await openMenu('Ben Okafor');
    const outside = scrims(screen());
    expect(outside).toHaveLength(1);
    await click(outside[0]);
    expect(rowControls(row(screen(), 'Ben Okafor')).options).toHaveLength(0);
    expect(scrims(screen())).toHaveLength(0);

    env.menuEscape = undefined;
    await openMenu('Ben Okafor');
    expect(typeof env.menuEscape).toBe('function');
    env.menuEscape!();
    expect(rowControls(row(screen(), 'Ben Okafor')).options).toHaveLength(0);
    expect(env.trust).not.toHaveBeenCalled();
    expect(groups(screen()).map((group) => group.level)).toEqual(['immediate_family', 'known_contact', 'suspected_spam']);
  });

  it('picking a level from the menu saves it for that contact, moves them to that group, closes the menu and says "Trust updated"', async () => {
    const opened = await openMenu('Ben Okafor');
    await click(option(opened, 'Blocked'));
    expect(env.trust.mock.calls).toEqual([['c-ben', 'blocked']]);
    const tree = screen();
    expect(h.toasts).toEqual({ success: ['Trust updated'], error: [] });
    expect(groups(tree)).toEqual([
      { level: 'immediate_family', heading: 'Immediate Family', count: '1', names: ['Ada Lovelace'] },
      { level: 'suspected_spam', heading: 'Suspected Spam', count: '1', names: ['Unknown'] },
      { level: 'blocked', heading: 'Blocked', count: '1', names: ['Ben Okafor'] },
    ]);
    const after = rowControls(row(tree, 'Ben Okafor'));
    expect(text(after.badge).trim()).toBe('❌ Blocked');
    expect(after.options).toHaveLength(0);

    // A different row, a different level: the pair the server is told is that row's.
    await click(option(await openMenu('Unknown'), 'Trusted Friend'));
    expect(env.trust.mock.calls[1]).toEqual(['c-nameless', 'trusted_friend']);
    expect(groups(screen()).find((group) => group.level === 'trusted_friend')?.names).toEqual(['Unknown']);
  });

  it('a trust change the server refuses leaves the contact in its group and shows the reason', async () => {
    env.trust.mockResolvedValue({ ok: false, error: REFUSAL });
    await click(option(await openMenu('Ben Okafor'), 'Immediate Family'));
    expect(env.trust.mock.calls).toEqual([['c-ben', 'immediate_family']]);
    expect(h.toasts).toEqual({ success: [], error: [REFUSAL] });
    const tree = screen();
    expect(groups(tree).find((group) => group.level === 'immediate_family')?.names).toEqual(['Ada Lovelace']);
    expect(text(rowControls(row(tree, 'Ben Okafor')).badge).trim()).toBe('★★ Known Contact');
  });
});

describe('a trust change that cannot be sent', () => {
  it('a trust change that never reaches the server says so and leaves the contact where it was', async () => {
    env.trust.mockRejectedValue(unreachable());
    await click(option(await openMenu('Ben Okafor'), 'Blocked'));
    expect(env.trust.mock.calls).toEqual([['c-ben', 'blocked']]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not update contact trust.'] });
    const tree = screen();
    expect(groups(tree).map((group) => group.level)).toEqual(['immediate_family', 'known_contact', 'suspected_spam']);
    expect(text(rowControls(row(tree, 'Ben Okafor')).badge).trim()).toBe('★★ Known Contact');
  });
});

describe('removing a contact', () => {
  it('the bin on a row is named for its contact, and removing takes that contact off the list and says "Contact removed"', async () => {
    const { bin } = rowControls(row(screen(), 'Ben Okafor'));
    expect(bin.props['aria-label']).toBe('Remove Ben Okafor');
    expect(bin.props.title).toBe('Remove Ben Okafor');
    expect(bin.props.type).toBe('button');
    await click(bin);
    // It asked first, by name, and said the removal is final.
    expect(env.confirm.asked).toEqual([{ title: 'Remove “Ben Okafor”?', body: 'This can’t be undone.' }]);
    expect(at(env.order, 'asked')).toBeLessThan(at(env.order, 'removed'));
    expect(env.remove.mock.calls).toEqual([['c-ben']]);
    expect(h.toasts).toEqual({ success: ['Contact removed'], error: [] });
    expect(groups(screen())).toEqual([
      { level: 'immediate_family', heading: 'Immediate Family', count: '1', names: ['Ada Lovelace'] },
      { level: 'suspected_spam', heading: 'Suspected Spam', count: '1', names: ['Unknown'] },
    ]);
  });

  it('a removal the server refuses keeps the contact on the list and shows the reason', async () => {
    env.remove.mockResolvedValue({ ok: false, error: REFUSAL });
    await click(rowControls(row(screen(), 'Ada Lovelace')).bin);
    expect(env.remove.mock.calls).toEqual([['c-ada']]);
    expect(h.toasts).toEqual({ success: [], error: [REFUSAL] });
    expect(names(screen())).toEqual(['Ada Lovelace', 'Ben Okafor', 'Unknown']);
  });

  it('the bin asks before removing, and answering no removes nothing', async () => {
    h.confirmAnswer = false;
    await click(rowControls(row(screen(), 'Ben Okafor')).bin);
    expect(env.confirm.asked).toEqual([{ title: 'Remove “Ben Okafor”?', body: 'This can’t be undone.' }]);
    expect(env.remove).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(names(screen())).toEqual(['Ada Lovelace', 'Ben Okafor', 'Unknown']);
    // A caller nobody has named is asked about by the name the row shows.
    await click(rowControls(row(screen(), 'Unknown')).bin);
    expect(env.confirm.asked[1]).toEqual({ title: 'Remove “Unknown”?', body: 'This can’t be undone.' });
    expect(env.remove).not.toHaveBeenCalled();
  });

  it('a removal that never reaches the server says so and keeps the contact on the list', async () => {
    env.remove.mockRejectedValue(unreachable());
    await click(rowControls(row(screen(), 'Ada Lovelace')).bin);
    expect(env.remove.mock.calls).toEqual([['c-ada']]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not delete the Guardian contact.'] });
    expect(names(screen())).toEqual(['Ada Lovelace', 'Ben Okafor', 'Unknown']);
  });

  it('removing the last contact leaves the empty list and its offer to add one', async () => {
    contacts = [BEN];
    await click(rowControls(row(screen(), 'Ben Okafor')).bin);
    const tree = screen();
    expect(rows(tree)).toHaveLength(0);
    expect(text(tree)).toContain('No contacts found.');
  });
});
