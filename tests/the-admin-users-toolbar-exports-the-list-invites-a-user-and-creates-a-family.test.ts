// components/admin/users-toolbar.tsx — the three buttons above the super-admin
// Users list: Export (a CSV of the rows on screen), Create Family (a dialog that
// makes a family for an existing account) and Add User (a dialog that sends a
// sign-in invite, optionally straight into a family with a role). Every control
// is driven here the way an operator would: click, type, pick, submit; and the
// outcome is read from the server action's arguments, the screen and the toasts.
//
// The REAL UsersToolbar, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the two server actions, the router, toast,
// the locale provider and the UI primitives (plain host elements). The browser
// download (document, URL.createObjectURL) is a recording stand-in, since
// vitest runs in node.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { INVITABLE_ROLES } from '@/lib/constants/roles';
import { byName, click, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ createUser: vi.fn(), createFamily: vi.fn(), refresh: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: actions.refresh }) }));
vi.mock('@/app/(app)/admin/actions', () => ({
  adminCreateUserAction: actions.createUser,
  adminCreateFamilyAction: actions.createFamily,
}));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);

const { UsersToolbar } = await import('@/components/admin/users-toolbar');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const FAMILIES = [
  { id: 'fam-rivera', name: 'The Rivera Family' },
  { id: 'fam-okafor', name: 'Okafor household' },
];
const ROWS = [
  { name: 'Ada Rivera', email: 'ada@example.com', family: 'The Rivera Family', role: 'parent', plan: 'plus', status: 'active', joined: '2026-03-04' },
  { name: '=1+1', email: 'ben@example.com', family: 'Okafor household', role: 'teen', plan: 'free', status: 'no_account', joined: '2026-09-30' },
];

const toolbar = () => render(h.hooks, createElement(UsersToolbar, { families: FAMILIES, exportRows: ROWS }));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialog = (tree: ReactNode, title: string): Node => {
  const found = dialogs(tree).filter((node) => node.props['aria-label'] === title);
  expect(found).toHaveLength(1);
  return found[0];
};
/** The input or select a visible label names. */
function field(tree: ReactNode, label: string): Node {
  const labels = nodes(tree).filter((node) => node.type === 'label' && text(node).startsWith(label));
  expect(labels).toHaveLength(1);
  const controls = nodes(labels[0].props.children as ReactNode).filter((node) => node.type === 'input' || node.type === 'select');
  expect(controls).toHaveLength(1);
  return controls[0];
}
const options = (select: Node) => nodes(select.props.children as ReactNode)
  .filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);
const buttonsNamed = (tree: ReactNode, name: string) => nodes(tree).filter((node) => node.type === 'button' && text(node).trim() === name);

async function openAddUser() {
  await click(byName(toolbar(), t('usersToolbar.addUser'), 'button'));
  const tree = toolbar();
  return { tree, modal: dialog(tree, t('usersToolbar.addNewUser')) };
}
async function openCreateFamily() {
  // Closed, the toolbar's only "Create Family" button is the one that opens the dialog.
  const closed = toolbar();
  expect(buttonsNamed(closed, t('usersToolbar.createFamily'))).toHaveLength(1);
  await click(byName(closed, t('usersToolbar.createFamily'), 'button'));
  const tree = toolbar();
  return { tree, modal: dialog(tree, t('usersToolbar.createAFamily')) };
}
/** A server action that answers when the test says so. */
function held<T>() {
  let answer!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { answer = resolve; });
  return { promise, answer };
}

// ── the browser's download, recorded ─────────────────────────────────────────
type Anchor = { href: string; download: string; click: ReturnType<typeof vi.fn> };
let anchors: Anchor[];
let blobs: Blob[];
let revoked: string[];
const realCreate = URL.createObjectURL;
const realRevoke = URL.revokeObjectURL;

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success.length = 0;
  h.toasts.error.length = 0;
  actions.createUser.mockReset().mockResolvedValue({ ok: true });
  actions.createFamily.mockReset().mockResolvedValue({ ok: true });
  actions.refresh.mockReset();
  anchors = []; blobs = []; revoked = [];
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      expect(tag).toBe('a');
      const anchor: Anchor = { href: '', download: '', click: vi.fn() };
      anchors.push(anchor);
      return anchor;
    },
  });
  URL.createObjectURL = (blob: Blob) => { blobs.push(blob); return `blob:users-${blobs.length}`; };
  URL.revokeObjectURL = (url: string) => { revoked.push(url); };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  URL.createObjectURL = realCreate;
  URL.revokeObjectURL = realRevoke;
});

describe('the admin users toolbar', () => {
  it('shows three named buttons and no dialog until one is asked for', () => {
    const tree = toolbar();
    expect(nodes(tree).filter((node) => node.type === 'button').map((node) => text(node).trim()))
      .toEqual([t('usersToolbar.export'), t('usersToolbar.createFamily'), t('usersToolbar.addUser')]);
    expect(dialogs(tree)).toHaveLength(0);
    expect(actions.createUser).not.toHaveBeenCalled();
    expect(actions.createFamily).not.toHaveBeenCalled();
  });

  it('CONTROL-8AF629D95115 the Export button downloads the listed rows as a CSV named for Greenwich\'s date, with typed cells written as text', async () => {
    // 23:30 UTC: still the 10th in Los Angeles, already the 11th in Tokyo. The
    // console spans every family, so the file is named for Greenwich's date.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-10T23:30:00Z'));
    const tree = toolbar();
    const exportButton = byName(tree, t('usersToolbar.export'), 'button');
    expect(exportButton.props.disabled).toBe(false);
    await click(exportButton);

    expect(anchors).toHaveLength(1);
    expect(anchors[0].download).toBe('bubaly-users-2026-10-10.csv');
    expect(anchors[0].href).toBe('blob:users-1');
    expect(anchors[0].click).toHaveBeenCalledTimes(1);
    expect(revoked).toEqual(['blob:users-1']);
    expect(blobs).toHaveLength(1);
    expect(blobs[0].type).toBe('text/csv;charset=utf-8;');
    expect((await blobs[0].text()).split('\n')).toEqual([
      '"Name","Email","Family","Role","Plan","Status","Joined"',
      '"Ada Rivera","ada@example.com","The Rivera Family","parent","plus","active","2026-03-04"',
      // A name a member typed as a formula is text in the sheet, not a program.
      '"\'=1+1","ben@example.com","Okafor household","teen","free","no_account","2026-09-30"',
    ]);
    // Exporting opens nothing and writes nothing.
    expect(dialogs(toolbar())).toHaveLength(0);
    expect(actions.createUser).not.toHaveBeenCalled();
    expect(actions.createFamily).not.toHaveBeenCalled();
  });

  it('CONTROL-A4CE19E57F02 the Add User button opens the invite dialog, with its fields and nothing sent yet', async () => {
    const { tree, modal } = await openAddUser();
    expect(dialogs(tree)).toHaveLength(1);
    expect(nodes(modal).filter((node) => node.type === 'form')).toHaveLength(1);
    expect(nodes(modal).filter((node) => node.type === 'label')).toHaveLength(3);
    expect(field(modal, t('usersToolbar.email')).props.name).toBe('email');
    expect(actions.createUser).not.toHaveBeenCalled();
  });

  it('CONTROL-BE44A5569258 the Add new user dialog closes through the Modal\'s own onClose', async () => {
    const { modal } = await openAddUser();
    expect(typeof modal.props.onClose).toBe('function');
    (modal.props.onClose as () => void)();
    expect(dialogs(toolbar())).toHaveLength(0);
    expect(actions.createUser).not.toHaveBeenCalled();
  });

  it('CONTROL-3DA6DEF1BD72 the invite dialog\'s Cancel button closes it without sending an invite', async () => {
    const { modal } = await openAddUser();
    const cancel = byName(modal, t('usersToolbar.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(toolbar())).toHaveLength(0);
    expect(actions.createUser).not.toHaveBeenCalled();
    expect(actions.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-BE369F3B499E the Email field is an email input named email, and the address typed is the one invited', async () => {
    const { modal } = await openAddUser();
    const email = field(modal, t('usersToolbar.email'));
    expect(email.type).toBe('input');
    expect(email.props.name).toBe('email');
    expect(email.props.type).toBe('email');
    expect(email.props.defaultValue).toBeUndefined();
    await submit(form(modal), { email: 'noor@example.org' });
    expect(actions.createUser).toHaveBeenCalledTimes(1);
    expect(actions.createUser.mock.calls[0][0].email).toBe('noor@example.org');
  });

  it('CONTROL-F4A6437E2E1B the family picker offers "not yet" and every family, and the family picked is the one the invited user joins', async () => {
    const { modal } = await openAddUser();
    const family = field(modal, t('usersToolbar.addDirectlyToAFamilyOptional'));
    expect(family.type).toBe('select');
    expect(family.props.name).toBe('familyId');
    expect(family.props.defaultValue).toBe('');
    expect(options(family)).toEqual([
      ['', t('usersToolbar.donTAddToA')],
      ['fam-rivera', 'The Rivera Family'],
      ['fam-okafor', 'Okafor household'],
    ]);
    await submit(form(modal), { email: 'noor@example.org', familyId: 'fam-okafor' });
    expect(actions.createUser).toHaveBeenCalledTimes(1);
    expect(actions.createUser).toHaveBeenCalledWith({ email: 'noor@example.org', familyId: 'fam-okafor', role: 'adult' });
  });

  it('CONTROL-CD11EB8D3934 the role picker offers the invitable roles by name, and the role picked is the one the user joins the family with', async () => {
    const { modal } = await openAddUser();
    const role = field(modal, t('usersToolbar.roleInThatFamily'));
    expect(role.type).toBe('select');
    expect(role.props.name).toBe('role');
    expect(role.props.defaultValue).toBe('adult');
    expect(INVITABLE_ROLES).toEqual(['adult', 'teen', 'caregiver', 'guest']);
    expect(options(role)).toEqual([['adult', 'Adult'], ['teen', 'Teen'], ['caregiver', 'Caregiver'], ['guest', 'Guest']]);
    await submit(form(modal), { email: 'noor@example.org', familyId: 'fam-rivera', role: 'caregiver' });
    expect(actions.createUser).toHaveBeenCalledTimes(1);
    expect(actions.createUser).toHaveBeenCalledWith({ email: 'noor@example.org', familyId: 'fam-rivera', role: 'caregiver' });
  });

  it('an invite with no family picked sends neither a family nor a role, whatever the role picker says', async () => {
    const { modal } = await openAddUser();
    expect(field(modal, t('usersToolbar.roleInThatFamily')).props.name).toBe('role');
    await submit(form(modal), { email: 'noor@example.org', role: 'guest' });
    expect(actions.createUser).toHaveBeenCalledWith({ email: 'noor@example.org', familyId: undefined, role: undefined });
  });

  it('CONTROL-8891E92B94D6 submitting the invite form sends the invite, says so, closes the dialog and refreshes the list', async () => {
    const { modal } = await openAddUser();
    expect(field(modal, t('usersToolbar.email')).props.name).toBe('email');
    expect(field(modal, t('usersToolbar.addDirectlyToAFamilyOptional')).props.name).toBe('familyId');
    expect(field(modal, t('usersToolbar.roleInThatFamily')).props.name).toBe('role');
    await submit(form(modal), { email: 'noor@example.org', familyId: 'fam-okafor', role: 'teen' });
    expect(actions.createUser).toHaveBeenCalledTimes(1);
    expect(actions.createUser).toHaveBeenCalledWith({ email: 'noor@example.org', familyId: 'fam-okafor', role: 'teen' });
    expect(actions.createFamily).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([t('usersToolbar.inviteSentTheyLlGet')]);
    expect(h.toasts.error).toEqual([]);
    expect(dialogs(toolbar())).toHaveLength(0);
    expect(actions.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-14DAFA5CB05A the Send invite button is the invite form\'s submit, and is disabled and loading while the invite is being sent', async () => {
    const { modal } = await openAddUser();
    const send = byName(modal, t('usersToolbar.sendInvite'), 'button');
    expect(send.props.type).toBe('submit');
    expect(nodes(form(modal)).filter((node) => node.type === 'button' && node.props.type === 'submit')).toEqual([send]);
    expect(send.props.disabled).toBe(false);
    expect(send.props['data-loading']).toBe(false);

    const call = held<{ ok: true }>();
    actions.createUser.mockReturnValue(call.promise);
    const sending = submit(form(modal), { email: 'noor@example.org' });
    await settle();
    const busy = byName(dialog(toolbar(), t('usersToolbar.addNewUser')), t('usersToolbar.sendInvite'), 'button');
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['data-loading']).toBe(true);
    expect(h.toasts.success).toEqual([]);

    call.answer({ ok: true });
    await sending;
    expect(actions.createUser).toHaveBeenCalledTimes(1);
    expect(h.toasts.success).toEqual([t('usersToolbar.inviteSentTheyLlGet')]);
    expect(dialogs(toolbar())).toHaveLength(0);
  });

  it('a refused invite shows the server\'s reason, keeps the dialog open and gives the Send invite button back', async () => {
    actions.createUser.mockResolvedValue({ ok: false, error: 'Enter a valid email address.' });
    const { modal } = await openAddUser();
    expect(field(modal, t('usersToolbar.email')).props.name).toBe('email');
    await submit(form(modal), { email: 'not-an-address' });
    expect(actions.createUser).toHaveBeenCalledWith({ email: 'not-an-address', familyId: undefined, role: undefined });
    expect(h.toasts.error).toEqual(['Enter a valid email address.']);
    expect(h.toasts.success).toEqual([]);
    const after = dialog(toolbar(), t('usersToolbar.addNewUser'));
    const send = byName(after, t('usersToolbar.sendInvite'), 'button');
    expect(send.props.disabled).toBe(false);
    expect(send.props['data-loading']).toBe(false);
  });

  it('CONTROL-797AD5A962C1 the Create Family button opens the family dialog, with its fields and nothing created yet', async () => {
    const { tree, modal } = await openCreateFamily();
    expect(dialogs(tree)).toHaveLength(1);
    expect(nodes(modal).filter((node) => node.type === 'form')).toHaveLength(1);
    expect(nodes(modal).filter((node) => node.type === 'label')).toHaveLength(3);
    expect(field(modal, t('usersToolbar.familyName')).props.name).toBe('name');
    expect(actions.createFamily).not.toHaveBeenCalled();
  });

  it('CONTROL-CF5C46B56FD2 the Create a family dialog closes through the Modal\'s own onClose', async () => {
    const { modal } = await openCreateFamily();
    expect(typeof modal.props.onClose).toBe('function');
    (modal.props.onClose as () => void)();
    expect(dialogs(toolbar())).toHaveLength(0);
    expect(actions.createFamily).not.toHaveBeenCalled();
  });

  it('CONTROL-640A1E2DACB8 the family dialog\'s Cancel button closes it without creating a family', async () => {
    const { modal } = await openCreateFamily();
    const cancel = byName(modal, t('usersToolbar.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(toolbar())).toHaveLength(0);
    expect(actions.createFamily).not.toHaveBeenCalled();
    expect(actions.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-5F0E3A74AF7B the Family name field is named name, and the name typed is the family\'s name', async () => {
    const { modal } = await openCreateFamily();
    const name = field(modal, t('usersToolbar.familyName'));
    expect(name.type).toBe('input');
    expect(name.props.name).toBe('name');
    expect(name.props.placeholder).toBe(t('usersToolbar.theRiveraFamily'));
    expect(name.props.defaultValue).toBeUndefined();
    await submit(form(modal), { name: 'The Nakamura Family' });
    expect(actions.createFamily).toHaveBeenCalledTimes(1);
    expect(actions.createFamily.mock.calls[0][0].name).toBe('The Nakamura Family');
  });

  it('CONTROL-15AA09E2289A the Owner\'s email field is an email input named ownerEmail, and the address typed is the owner looked up', async () => {
    const { modal } = await openCreateFamily();
    const owner = field(modal, t('usersToolbar.ownersEmail'));
    expect(owner.type).toBe('input');
    expect(owner.props.name).toBe('ownerEmail');
    expect(owner.props.type).toBe('email');
    expect(owner.props.defaultValue).toBeUndefined();
    await submit(form(modal), { ownerEmail: 'kenji@example.org' });
    expect(actions.createFamily).toHaveBeenCalledTimes(1);
    expect(actions.createFamily.mock.calls[0][0].ownerEmail).toBe('kenji@example.org');
  });

  it('CONTROL-E14E95A5C892 the Time zone field is named timezone and starts at New York, and the zone typed is the family\'s zone', async () => {
    const { modal } = await openCreateFamily();
    const zone = field(modal, t('usersToolbar.timeZone'));
    expect(zone.type).toBe('input');
    expect(zone.props.name).toBe('timezone');
    expect(zone.props.defaultValue).toBe('America/New_York');
    await submit(form(modal), { timezone: 'Asia/Tokyo' });
    expect(actions.createFamily).toHaveBeenCalledTimes(1);
    expect(actions.createFamily.mock.calls[0][0].timezone).toBe('Asia/Tokyo');
  });

  it('CONTROL-899B36BE73A2 submitting the family form creates the family, says so, closes the dialog and refreshes the list', async () => {
    const { modal } = await openCreateFamily();
    expect(field(modal, t('usersToolbar.familyName')).props.name).toBe('name');
    expect(field(modal, t('usersToolbar.ownersEmail')).props.name).toBe('ownerEmail');
    expect(field(modal, t('usersToolbar.timeZone')).props.name).toBe('timezone');
    await submit(form(modal), { name: 'The Nakamura Family', ownerEmail: 'kenji@example.org', timezone: 'Asia/Tokyo' });
    expect(actions.createFamily).toHaveBeenCalledTimes(1);
    expect(actions.createFamily).toHaveBeenCalledWith({ name: 'The Nakamura Family', timezone: 'Asia/Tokyo', ownerEmail: 'kenji@example.org' });
    expect(actions.createUser).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([t('usersToolbar.familyCreated')]);
    expect(h.toasts.error).toEqual([]);
    expect(dialogs(toolbar())).toHaveLength(0);
    expect(actions.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-826D88DF845A the dialog\'s Create Family button is the family form\'s submit, and is disabled and loading while the family is being created', async () => {
    const { modal } = await openCreateFamily();
    const create = byName(modal, t('usersToolbar.createFamily'), 'button');
    expect(create.props.type).toBe('submit');
    expect(nodes(form(modal)).filter((node) => node.type === 'button' && node.props.type === 'submit')).toEqual([create]);
    expect(create.props.disabled).toBe(false);
    expect(create.props['data-loading']).toBe(false);

    const call = held<{ ok: true }>();
    actions.createFamily.mockReturnValue(call.promise);
    const creating = submit(form(modal), { name: 'The Nakamura Family', ownerEmail: 'kenji@example.org' });
    await settle();
    const busy = byName(dialog(toolbar(), t('usersToolbar.createAFamily')), t('usersToolbar.createFamily'), 'button');
    expect(busy.props.type).toBe('submit');
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['data-loading']).toBe(true);
    expect(h.toasts.success).toEqual([]);

    call.answer({ ok: true });
    await creating;
    expect(actions.createFamily).toHaveBeenCalledTimes(1);
    expect(actions.createFamily).toHaveBeenCalledWith({ name: 'The Nakamura Family', timezone: 'America/New_York', ownerEmail: 'kenji@example.org' });
    expect(h.toasts.success).toEqual([t('usersToolbar.familyCreated')]);
    expect(dialogs(toolbar())).toHaveLength(0);
  });

  it('a refused family shows the server\'s reason, keeps the dialog open, refreshes nothing and gives the Create Family button back', async () => {
    actions.createFamily.mockResolvedValue({ ok: false, error: 'No account found with that email.' });
    const { modal } = await openCreateFamily();
    expect(field(modal, t('usersToolbar.ownersEmail')).props.name).toBe('ownerEmail');
    await submit(form(modal), { name: 'The Nakamura Family', ownerEmail: 'nobody@example.org' });
    expect(h.toasts.error).toEqual(['No account found with that email.']);
    expect(h.toasts.success).toEqual([]);
    expect(actions.refresh).not.toHaveBeenCalled();
    const after = dialog(toolbar(), t('usersToolbar.createAFamily'));
    const create = byName(after, t('usersToolbar.createFamily'), 'button');
    expect(create.props.disabled).toBe(false);
    expect(create.props['data-loading']).toBe(false);
  });
  it('an invite the server said went half way (account made, family join failed) refreshes the list, so the new account shows', async () => {
    actions.createUser.mockResolvedValue({ ok: false, error: t('actions.userCreatedButJoiningThe') });
    const { modal } = await openAddUser();
    expect(field(modal, t('usersToolbar.addDirectlyToAFamilyOptional')).props.name).toBe('familyId');
    await submit(form(modal), { email: 'noor@example.org', familyId: 'fam-okafor', role: 'teen' });
    expect(h.toasts.error).toEqual(['User created, but joining the family failed.']);
    expect(h.toasts.success).toEqual([]);
    expect(actions.refresh).toHaveBeenCalledTimes(1);
    // The dialog stays, with the reason on screen and the button usable.
    const send = byName(dialog(toolbar(), t('usersToolbar.addNewUser')), t('usersToolbar.sendInvite'), 'button');
    expect(send.props.disabled).toBe(false);
  });

  it('an invite that never answers (the call throws) says so, gives the Send invite button back and refreshes the list', async () => {
    actions.createUser.mockRejectedValue(new TypeError('Failed to fetch'));
    const { modal } = await openAddUser();
    expect(field(modal, t('usersToolbar.email')).props.name).toBe('email');
    await submit(form(modal), { email: 'noor@example.org' });
    expect(actions.createUser).toHaveBeenCalledTimes(1);
    expect(t('usersToolbar.noAnswer')).toBe('No answer came back, so this may or may not have gone through. Check the list before trying again.');
    expect(h.toasts.error).toEqual([t('usersToolbar.noAnswer')]);
    expect(h.toasts.success).toEqual([]);
    const send = byName(dialog(toolbar(), t('usersToolbar.addNewUser')), t('usersToolbar.sendInvite'), 'button');
    expect(send.props.disabled).toBe(false);
    expect(send.props['data-loading']).toBe(false);
    // The invite may have gone out all the same: the list is read again.
    expect(actions.refresh).toHaveBeenCalledTimes(1);
  });

  it('a family creation that never answers (the call throws) says so, gives the Create Family button back and refreshes the list', async () => {
    actions.createFamily.mockRejectedValue(new TypeError('Failed to fetch'));
    const { modal } = await openCreateFamily();
    expect(field(modal, t('usersToolbar.familyName')).props.name).toBe('name');
    await submit(form(modal), { name: 'The Nakamura Family', ownerEmail: 'kenji@example.org' });
    expect(actions.createFamily).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual([t('usersToolbar.noAnswer')]);
    expect(h.toasts.success).toEqual([]);
    const create = byName(dialog(toolbar(), t('usersToolbar.createAFamily')), t('usersToolbar.createFamily'), 'button');
    expect(create.props.disabled).toBe(false);
    expect(create.props['data-loading']).toBe(false);
    expect(actions.refresh).toHaveBeenCalledTimes(1);
  });
});
