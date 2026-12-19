// components/modules/settings-module.tsx — the Settings page. Eight tabs; the
// two this file owns are Profile (the account's name, phone and photo, and the
// dashboard that opens by default) and Family (the family's name, its member
// list with an editor and a remove button, the invite dialog and the "refer a
// family" nudge that follows an invite). Every control on those two tabs and
// in the two dialogs is driven here the way a user would: click, type, pick,
// submit; and the outcome is read back from the server action, the database,
// the screen and the toasts.
//
// The REAL SettingsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the server
// actions, the Supabase client, app context, toast, the locale provider, the UI
// primitives (plain host elements), and the panels and pickers this module
// only places on the page (each a named element carrying the props it was
// handed, so the test can read them and call their callbacks).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Check } from 'lucide-react';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ dashboard: vi.fn(), profile: vi.fn(), update: vi.fn(), remove: vi.fn() }));
/** A child this module only places: a named element carrying its props. */
const placed = vi.hoisted(() => ({
  part: (name: string) => async () => {
    const { createElement: el } = await import('react');
    return (props: Record<string, unknown>) => el('div', { 'data-part': name, ...props });
  },
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/badge', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/card', async () => {
  const { createElement: el } = await import('react');
  return { Card: ({ children, id }: { children: ReactNode; id?: string }) => el('section', { id }, children) };
});
vi.mock('@/components/ui/avatar-picker', async () => ({ AvatarPicker: await placed.part('avatar-picker')() }));
vi.mock('@/components/ui/phone-input', async () => ({ PhoneInput: await placed.part('phone-input')() }));
vi.mock('@/components/settings/ai-settings', async () => ({ AISettingsPanel: await placed.part('ai')() }));
vi.mock('@/components/dashboard/calendar-sync-panel', async () => ({ CalendarSyncPanel: await placed.part('calendar')() }));
vi.mock('@/components/settings/app-lock-settings', async () => ({ AppLockSettings: await placed.part('app-lock')() }));
vi.mock('@/components/settings/security-panel', async () => ({ SecurityPanel: await placed.part('security')() }));
vi.mock('@/components/settings/privacy-center', async () => ({ PrivacyCenter: await placed.part('privacy')() }));
vi.mock('@/components/settings/navigation-choices', async () => ({ NavigationChoices: await placed.part('navigation')() }));
vi.mock('@/components/settings/notification-email-preference', async () => ({ NotificationEmailPreference: await placed.part('notifications')() }));
vi.mock('@/components/family/invite-form', async () => ({ InviteForm: await placed.part('invite-form')() }));
vi.mock('@/components/family/pending-invites', async () => ({ PendingInvites: await placed.part('pending-invites')() }));
vi.mock('@/app/(app)/actions', () => ({ setDefaultDashboardAction: actions.dashboard, updateMyProfileAction: actions.profile }));
vi.mock('@/app/(app)/family/member-actions', () => ({ updateFamilyMemberAction: actions.update, removeFamilyMemberAction: actions.remove }));

const { SettingsModule } = await import('@/components/modules/settings-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = '0f0f0f0f-0000-4000-8000-000000000011';
const row = (id: string, display_name: string, role: string, user_id: string | null, extra: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, user_id, role, is_active: true, display_name, color: null, birthday: null, email: null, phone: null,
  created_at: `2026-01-0${id.length}T00:00:00.000Z`, updated_at: `2026-10-01T00:00:0${id.length}.000Z`, ...extra,
});
const DAD = row('dad', 'Dad', 'parent', 'u-dad');
const MUM = row('mum_', 'Ada', 'parent', 'user-1');
const KIT = row('kit__', 'Kit', 'teen', null, { birthday: '2012-03-04' });
const GONE = row('gone__', 'Gone', 'adult', 'u-gone', { is_active: false });
const PROFILE = { id: 'user-1', full_name: 'Ada Lovelace King', phone: '+31612345678', avatar_url: 'https://cdn.invalid/ada.png' };
const fail = { code: 'XX000', message: 'database unavailable' };

let db: InMemorySupabase;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let reload: ReturnType<typeof vi.fn<() => void>>;
let replaceState: ReturnType<typeof vi.fn>;
let confirmAnswer: boolean;
let confirmed: string[];
let location: { hash: string; reload: () => void };

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  db.seed('profiles', [{ ...PROFILE }]);
  db.seed('families', [{ id: FAMILY, name: 'Fixture family' }]);
  db.seed('family_members', [{ ...DAD }, { ...MUM }, { ...KIT }, { ...GONE }]);
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  for (const action of Object.values(actions)) action.mockReset();
  Object.assign(h.app, {
    familyId: FAMILY, userId: 'user-1', role: 'parent', userEmail: 'ada@example.test', defaultDashboard: 'personal',
    family: { id: FAMILY, name: 'Fixture family' }, members: [{ ...DAD }, { ...MUM }, { ...KIT }, { ...GONE }],
    // What AppProvider's refreshMembers does: re-read the active roster.
    refreshMembers: async () => {
      const { data } = await db.from('family_members').select('*').eq('family_id', FAMILY).eq('is_active', true).order('created_at');
      if (data) h.app.members = data as typeof h.app.members;
    },
  });
  reload = vi.fn<() => void>();
  replaceState = vi.fn();
  location = { hash: '', reload };
  confirmAnswer = true;
  confirmed = [];
  vi.stubGlobal('window', { location, history: { replaceState } });
  vi.stubGlobal('confirm', (message: string) => { confirmed.push(message); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = (props: Record<string, unknown> = {}) => render(h.hooks, createElement(SettingsModule, props));
/** The page once its profile read has answered. */
async function loaded(props: Record<string, unknown> = {}): Promise<ReactNode> {
  screen(props);
  await settle();
  return screen(props);
}
/** The page on the Family tab, opened the way a user does: by its tab. */
async function familyTab(props: Record<string, unknown> = {}): Promise<ReactNode> {
  await click(tabNamed(await loaded(props), t('settingsModule.tabFamily')));
  return screen(props);
}
const tabs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'tab');
const tabNamed = (tree: ReactNode, name: string) => {
  const found = tabs(tree).filter((node) => text(node).trim() === name);
  expect(found).toHaveLength(1);
  return found[0];
};
const selectedTabs = (tree: ReactNode) => tabs(tree).filter((node) => node.props['aria-selected'] === true).map((node) => text(node).trim());
const part = (tree: ReactNode, name: string) => nodes(tree).filter((node) => node.props['data-part'] === name);
const onePart = (tree: ReactNode, name: string): Node => {
  const found = part(tree, name);
  expect(found).toHaveLength(1);
  return found[0];
};
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert');
/** One line per listed member: name, role, and the "You" badge. (The avatar stub repeats the name; it is left out.) */
const roster = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li')
  .map((node) => text((node.props.children as ReactNode[]).slice(1)));
const stored = (id: string) => db.table('family_members').find((member) => member.id === id)!;

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrappers = nodes(tree).filter((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  expect(wrappers.map(() => label)).toEqual([label]);
  const control = nodes(wrappers[0].props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.props['data-part'] !== undefined);
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
/** The one submit button of a form. */
function submitButton(formNode: Node): Node {
  const found = nodes(formNode.props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
}
const profileForm = (tree: ReactNode) => {
  const forms = nodes(tree).filter((node) => node.type === 'form');
  expect(forms).toHaveLength(1);
  return forms[0];
};
const dashboardChoice = (tree: ReactNode, label: string) => byName(tree, new RegExp(`^${label}`), 'button');
const isChosen = (button: Node) => nodes(button.props.children as ReactNode).some((node) => node.type === Check);
/** A promise the test settles by hand, to look at the screen while a save is in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('the settings tabs', () => {
  it('CONTROL-4CE7518734D4 each tab button shows its own section, marks itself selected and keeps the tab in the URL hash', async () => {
    const first = await loaded();
    const list = nodes(first).filter((node) => node.props.role === 'tablist');
    expect(list.map((node) => node.props['aria-label'])).toEqual([t('settings.settingsSections')]);
    expect(tabs(first).map((node) => text(node).trim())).toEqual([
      'Profile', 'Family', 'Bubaly AI', 'Navigation Choices', 'Notifications', 'Calendar', 'Security', 'Privacy',
    ]);
    expect(tabs(first).every((node) => node.type === 'button' && node.props.type === 'button')).toBe(true);
    expect(selectedTabs(first)).toEqual(['Profile']);
    expect(has(first, t('settings.yourProfile'))).toBe(true);

    const sections: [string, string, string[]][] = [
      [t('settingsModule.tabFamily'), '#members', ['pending-invites']],
      [t('settingsModule.tabAi'), '#ai', ['ai']],
      [t('settingsModule.tabNavigation'), '#navigation', ['navigation']],
      [t('notifications.notifications'), '#notifications', ['notifications']],
      [t('settingsModule.tabCalendar'), '#calendar', ['calendar']],
      [t('settingsModule.tabSecurity'), '#app-lock', ['security', 'app-lock']],
      [t('settingsModule.tabPrivacy'), '#privacy', ['privacy']],
    ];
    const everySection = sections.flatMap(([, , parts]) => parts);
    expect(sections).toHaveLength(7);
    for (const [name, hash, parts] of sections) {
      await click(tabNamed(screen(), name));
      const tree = screen();
      expect(selectedTabs(tree)).toEqual([name]);
      expect(replaceState).toHaveBeenLastCalledWith(null, '', hash);
      expect(everySection.filter((p) => part(tree, p).length > 0)).toEqual(parts);
      expect(has(tree, t('settings.yourProfile'))).toBe(false);
    }
    expect(replaceState).toHaveBeenCalledTimes(7);
    expect(onePart(await familyTab(), 'pending-invites').props).toMatchObject({ familyId: FAMILY, reloadKey: 0 });
    expect(has(screen(), t('settings.familyMembers'))).toBe(true);
    expect(onePart((await click(tabNamed(screen(), t('settingsModule.tabAi'))), screen()), 'ai').props.role).toBe('parent');

    await click(tabNamed(screen(), t('settingsModule.tabProfile')));
    expect(selectedTabs(screen())).toEqual(['Profile']);
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '#profile');
    expect(has(screen(), t('settings.yourProfile'))).toBe(true);
  });

  it('CONTROL-4CE7518734D4 a deep link opens its tab: #two-step lands on Security and #families on Family', async () => {
    location.hash = '#two-step';
    expect(selectedTabs(await loaded())).toEqual(['Security']);
    resetHookSlots(h.hooks);
    location.hash = '#FAMILIES';
    const tree = await loaded();
    expect(selectedTabs(tree)).toEqual(['Family']);
    expect(roster(tree)).toHaveLength(3);
  });
});

describe('the profile card', () => {
  it('CONTROL-B01A6B13A90F a failed profile read says so, keeps the form shut, and Try again reads it again', async () => {
    faultOn = (table) => (table === 'profiles' ? fail : null);
    const broken = await loaded();
    expect(alerts(broken).map((node) => text(node).trim())).toEqual([`${t('settings.couldntLoadYourProfileEditingIs')} ${t('settings.tryAgain')}`]);
    expect(field(broken, t('settings.firstName')).props).toMatchObject({ value: '', disabled: true });
    expect(submitButton(profileForm(broken)).props.disabled).toBe(true);
    // A submit that gets past the disabled button (Enter in a field) writes nothing.
    await submit(profileForm(broken));
    expect(actions.profile).not.toHaveBeenCalled();

    // Still failing: the alert comes back rather than a blank, editable form.
    const retry = byName(broken, t('settings.tryAgain'), 'button');
    expect(retry.props.type).toBe('button');
    await click(retry);
    screen();
    await settle();
    expect(alerts(screen())).toHaveLength(1);

    faultOn = null;
    await click(byName(screen(), t('settings.tryAgain'), 'button'));
    screen();
    await settle();
    const healed = screen();
    expect(alerts(healed)).toHaveLength(0);
    expect(field(healed, t('settings.firstName')).props).toMatchObject({ value: 'Ada', disabled: false });
    expect(field(healed, t('settings.lastName')).props.value).toBe('Lovelace King');
    expect(submitButton(profileForm(healed)).props.disabled).toBe(false);
  });

  it('CONTROL-A644803C9084 submitting the profile form saves the loaded values, says so, and reports a refusal', async () => {
    actions.profile.mockResolvedValue({ ok: true });
    await submit(profileForm(await loaded()));
    expect(actions.profile.mock.calls).toEqual([[{ firstName: 'Ada', lastName: 'Lovelace King', phone: '+31612345678', avatarUrl: 'https://cdn.invalid/ada.png' }]]);
    expect(h.toasts).toEqual({ success: [t('settingsModule.profileUpdated')], error: [] });
    expect(submitButton(profileForm(screen())).props['data-loading']).toBe(false);

    actions.profile.mockResolvedValue({ ok: false, error: 'First name is required' });
    await submit(profileForm(screen()));
    expect(h.toasts).toEqual({ success: [t('settingsModule.profileUpdated')], error: ['First name is required'] });
    expect(field(screen(), t('settings.firstName')).props.value).toBe('Ada');
  });

  it('CONTROL-A644803C9084 a saved first name is the name the Family tab lists for you', async () => {
    // What updateMyProfileAction does on the server: the member row is renamed too.
    actions.profile.mockImplementation(async ({ firstName }: { firstName: string }) => {
      await db.from('family_members').update({ display_name: firstName }).eq('user_id', 'user-1');
      return { ok: true };
    });
    change(field(await loaded(), t('settings.firstName')), 'Augusta');
    await submit(profileForm(screen()));
    expect(stored(MUM.id).display_name).toBe('Augusta');

    await click(tabNamed(screen(), t('settingsModule.tabFamily')));
    expect(roster(screen())).toEqual([`Dad${t('trustRole.parent')}`, `Augusta${t('trustRole.parent')}You`, `Kit${t('trustRole.teen')}`]);
  });

  it('CONTROL-A644803C9084 CONTROL-5F6C2101F288 a save that never reaches the server is reported and Save profile is usable again', async () => {
    actions.profile.mockRejectedValueOnce(new Error('network down'));
    await submit(profileForm(await loaded()));
    expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
    expect(submitButton(profileForm(screen())).props).toMatchObject({ disabled: false, 'data-loading': false });

    actions.profile.mockResolvedValue({ ok: true });
    await submit(profileForm(screen()));
    expect(h.toasts.success).toEqual([t('settingsModule.profileUpdated')]);
  });

  it('CONTROL-A644803C9084 an account with no profile row yet starts from the member name', async () => {
    db.replace('profiles', []);
    const tree = await loaded();
    expect(alerts(tree)).toHaveLength(0);
    expect(field(tree, t('settings.firstName')).props).toMatchObject({ value: 'Ada', disabled: false });
    expect(field(tree, t('settings.lastName')).props.value).toBe('');
  });

  it('CONTROL-ABDB4C5B59E8 the photo picker starts from the saved photo and name, and the photo picked is the one saved', async () => {
    actions.profile.mockResolvedValue({ ok: true });
    const picker = onePart(await loaded(), 'avatar-picker');
    expect(picker.props).toMatchObject({ defaultValue: 'https://cdn.invalid/ada.png', displayName: 'Ada Lovelace King' });

    (picker.props.onChange as (url: string) => void)('https://cdn.invalid/new-face.png');
    await submit(profileForm(screen()));
    expect(actions.profile).toHaveBeenLastCalledWith(expect.objectContaining({ avatarUrl: 'https://cdn.invalid/new-face.png', firstName: 'Ada' }));

    // "Remove photo" hands back an empty string, and that is what is saved.
    (onePart(screen(), 'avatar-picker').props.onChange as (url: string) => void)('');
    await submit(profileForm(screen()));
    expect(actions.profile).toHaveBeenLastCalledWith(expect.objectContaining({ avatarUrl: '' }));
  });

  it('CONTROL-ABDB4C5B59E8 the photo picker is not offered until the profile has been read', async () => {
    faultOn = (table) => (table === 'profiles' ? fail : null);
    expect(part(await loaded(), 'avatar-picker')).toHaveLength(0);
  });

  it('CONTROL-2D2FDB917C29 typing in First name shows the new name, renames the photo initials, and saves it', async () => {
    actions.profile.mockResolvedValue({ ok: true });
    const input = field(await loaded(), t('settings.firstName'));
    expect(input.props).toMatchObject({ id: 'field', value: 'Ada', placeholder: t('settings.jordan') });
    change(input, 'Augusta');
    const typed = screen();
    expect(field(typed, t('settings.firstName')).props.value).toBe('Augusta');
    expect(onePart(typed, 'avatar-picker').props.displayName).toBe('Augusta Lovelace King');
    await submit(profileForm(typed));
    expect(actions.profile.mock.calls).toEqual([[expect.objectContaining({ firstName: 'Augusta', lastName: 'Lovelace King' })]]);
  });

  it('CONTROL-31744E6C7138 typing in Last name shows the new name and saves it', async () => {
    actions.profile.mockResolvedValue({ ok: true });
    const input = field(await loaded(), t('settings.lastName'));
    expect(input.props).toMatchObject({ id: 'field', value: 'Lovelace King', placeholder: t('settings.rivera') });
    change(input, 'Byron');
    const typed = screen();
    expect(field(typed, t('settings.lastName')).props.value).toBe('Byron');
    expect(onePart(typed, 'avatar-picker').props.displayName).toBe('Ada Byron');
    await submit(profileForm(typed));
    expect(actions.profile.mock.calls).toEqual([[expect.objectContaining({ firstName: 'Ada', lastName: 'Byron' })]]);
  });

  it('CONTROL-1D658EE2D93B the phone field opens on the saved country and number, and the number entered is the one saved', async () => {
    actions.profile.mockResolvedValue({ ok: true });
    const phone = field(await loaded(), t('settings.contactPhone'));
    expect(phone.props).toMatchObject({ 'data-part': 'phone-input', defaultDialCode: '+31', defaultCountryCode: 'NL', defaultLocalNumber: '612345678' });

    (phone.props.onChange as (e164: string) => void)('+4915112345678');
    const typed = screen();
    expect(field(typed, t('settings.contactPhone')).props).toMatchObject({ defaultDialCode: '+49', defaultCountryCode: 'DE', defaultLocalNumber: '15112345678' });
    await submit(profileForm(typed));
    expect(actions.profile.mock.calls).toEqual([[expect.objectContaining({ phone: '+4915112345678', firstName: 'Ada' })]]);
  });

  it('CONTROL-1D658EE2D93B an account with no saved phone gets a phone field with no country forced on it', async () => {
    db.replace('profiles', [{ ...PROFILE, phone: null }]);
    const phone = field(await loaded(), t('settings.contactPhone'));
    expect(phone.props).toMatchObject({ 'data-part': 'phone-input', defaultDialCode: '', defaultLocalNumber: '' });
    expect(phone.props.defaultCountryCode).toBeUndefined();
  });

  it('CONTROL-4693CB74DE0C until the profile is read the phone field is a disabled, empty telephone box', async () => {
    faultOn = (table) => (table === 'profiles' ? fail : null);
    const tree = await loaded();
    const phone = field(tree, t('settings.contactPhone'));
    expect(phone.type).toBe('input');
    expect(phone.props).toMatchObject({ type: 'tel', inputMode: 'tel', value: '', disabled: true });
    expect(phone.props.onChange).toBeUndefined();
    expect(part(tree, 'phone-input')).toHaveLength(0);
  });

  it('CONTROL-D96BE17A25BE the email box shows the sign-in address read-only', async () => {
    const email = field(await loaded(), t('settings.email'));
    expect(email.props).toMatchObject({ id: 'field', value: 'ada@example.test', readOnly: true });
    expect(email.props.onChange).toBeUndefined();
    expect(email.props.disabled).toBeUndefined();

    Object.assign(h.app, { userEmail: null });
    expect(field(screen(), t('settings.email')).props.value).toBe('');
  });

  it('CONTROL-5F6C2101F288 Save profile is the form\'s submit button, and is busy and unclickable while the save is in flight', async () => {
    const pending = deferred<{ ok: boolean }>();
    actions.profile.mockReturnValue(pending.promise);
    const tree = await loaded();
    const save = submitButton(profileForm(tree));
    expect(text(save)).toBe(t('settings.saveProfile'));
    expect(save.props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });

    const saving = submit(profileForm(tree));
    await settle();
    expect(submitButton(profileForm(screen())).props).toMatchObject({ disabled: true, 'data-loading': true });
    expect(h.toasts.success).toEqual([]);

    pending.resolve({ ok: true });
    await saving;
    expect(submitButton(profileForm(screen())).props).toMatchObject({ disabled: false, 'data-loading': false });
    expect(h.toasts.success).toEqual([t('settingsModule.profileUpdated')]);
  });
});

describe('the default dashboard card', () => {
  it('CONTROL-E0BC123ABD50 choosing a dashboard saves it, moves the tick to it, and is locked while the save is in flight', async () => {
    const pending = deferred<{ ok: boolean }>();
    actions.dashboard.mockReturnValue(pending.promise);
    const tree = await loaded();
    const mine = dashboardChoice(tree, 'Parent Dashboard');
    const shared = dashboardChoice(tree, 'Family Dashboard');
    expect(mine.props.type).toBe('button');
    expect(text(mine)).toContain(t('dashboards.personalDescription'));
    expect(text(shared)).toContain(t('dashboards.familyDescription'));
    expect([isChosen(mine), isChosen(shared)]).toEqual([true, false]);

    // The one already chosen is not saved again.
    await click(mine);
    expect(actions.dashboard).not.toHaveBeenCalled();

    const choosing = click(shared);
    await settle();
    const during = screen();
    expect(actions.dashboard.mock.calls).toEqual([['family']]);
    expect([dashboardChoice(during, 'Parent Dashboard').props.disabled, dashboardChoice(during, 'Family Dashboard').props.disabled]).toEqual([true, true]);
    // A second press while saving does not send a second save.
    await click(dashboardChoice(during, 'Parent Dashboard'));
    expect(actions.dashboard).toHaveBeenCalledTimes(1);

    pending.resolve({ ok: true });
    await choosing;
    const after = screen();
    expect([isChosen(dashboardChoice(after, 'Parent Dashboard')), isChosen(dashboardChoice(after, 'Family Dashboard'))]).toEqual([false, true]);
    expect(dashboardChoice(after, 'Family Dashboard').props.disabled).toBe(false);
    expect(h.toasts).toEqual({ success: [t('settingsModule.defaultDashboardUpdated')], error: [] });

    // And back again: the other direction lands on the other dashboard.
    actions.dashboard.mockResolvedValue({ ok: true });
    await click(dashboardChoice(after, 'Parent Dashboard'));
    expect(actions.dashboard).toHaveBeenLastCalledWith('personal');
    expect(isChosen(dashboardChoice(screen(), 'Parent Dashboard'))).toBe(true);
  });

  it('CONTROL-E0BC123ABD50 a dashboard the server refuses goes back to the one that was chosen, with the reason', async () => {
    actions.dashboard.mockResolvedValue({ ok: false, error: 'Not signed in' });
    Object.assign(h.app, { defaultDashboard: 'family', role: 'caregiver' });
    const tree = await loaded();
    expect(isChosen(dashboardChoice(tree, 'Family Dashboard'))).toBe(true);

    await click(dashboardChoice(tree, 'Caregiver Dashboard'));
    const after = screen();
    expect(actions.dashboard.mock.calls).toEqual([['personal']]);
    expect([isChosen(dashboardChoice(after, 'Caregiver Dashboard')), isChosen(dashboardChoice(after, 'Family Dashboard'))]).toEqual([false, true]);
    expect(dashboardChoice(after, 'Caregiver Dashboard').props.disabled).toBe(false);
    expect(h.toasts).toEqual({ success: [], error: ['Not signed in'] });
  });

  it('CONTROL-E0BC123ABD50 a choice that never reaches the server is reported, goes back, and can be made again', async () => {
    actions.dashboard.mockRejectedValueOnce(new Error('network down'));
    await click(dashboardChoice(await loaded(), 'Family Dashboard'));
    const after = screen();
    expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
    expect([isChosen(dashboardChoice(after, 'Parent Dashboard')), isChosen(dashboardChoice(after, 'Family Dashboard'))]).toEqual([true, false]);
    expect([dashboardChoice(after, 'Parent Dashboard').props.disabled, dashboardChoice(after, 'Family Dashboard').props.disabled]).toEqual([false, false]);

    actions.dashboard.mockResolvedValue({ ok: true });
    await click(dashboardChoice(after, 'Family Dashboard'));
    expect(isChosen(dashboardChoice(screen(), 'Family Dashboard'))).toBe(true);
    expect(h.toasts.success).toEqual([t('settingsModule.defaultDashboardUpdated')]);
  });
});

describe('the family name card', () => {
  it('CONTROL-1B46D94302E1 submitting the family name form renames the family, and a refused or lost write is reported', async () => {
    const tree = await familyTab();
    expect(has(tree, t('settings.familySettings'))).toBe(true);
    const nameForm = form(tree);
    expect(field(nameForm, t('settings.familyName')).props.name).toBe('name');

    await submit(nameForm, { name: '  Rivera-Okafor household ' });
    expect(db.table('families').map((f) => [f.id, f.name])).toEqual([[FAMILY, 'Rivera-Okafor household']]);
    expect(h.toasts).toEqual({ success: [t('settingsModule.familyNameUpdated')], error: [] });
    // The page is reloaded so the box, and the sidebar, take the new name.
    expect(reload).toHaveBeenCalledTimes(1);

    // The database refuses the write.
    faultOn = (table, calls) => (table === 'families' && calls.some((c) => c.method === 'update') ? fail : null);
    await submit(form(screen()), { name: 'Refused name' });
    expect(h.toasts.error).toEqual([describeDbError(fail)]);
    faultOn = null;

    // The write matched no row (RLS filters it): not "updated" either.
    db.replace('families', []);
    await submit(form(screen()), { name: 'Nobody home' });
    expect(h.toasts.error).toEqual([describeDbError(fail), t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toHaveLength(1);
    // Neither failure reloads its own message away.
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-1B46D94302E1 only a parent is offered the family name form', async () => {
    Object.assign(h.app, { role: 'adult' });
    const tree = await familyTab();
    expect(has(tree, t('settings.familySettings'))).toBe(false);
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(0);
    expect(roster(tree)).toHaveLength(3);
  });

  it('CONTROL-F93DC0DD2687 the Family name box starts on the current name and a blank name is refused before any write', async () => {
    const tree = await familyTab();
    const input = field(form(tree), t('settings.familyName'));
    expect(input.props).toMatchObject({ id: 'field', name: 'name', defaultValue: 'Fixture family' });

    await submit(form(tree), { name: '   ' });
    expect(h.toasts).toEqual({ success: [], error: [t('settingsModule.nameIsRequired')] });
    expect(h.calls.filter((call) => call.table === 'families')).toHaveLength(0);
    expect(db.table('families').map((f) => [f.id, f.name])).toEqual([[FAMILY, 'Fixture family']]);

    await submit(form(screen()), { name: 'The Lovelaces' });
    expect(db.table('families').map((f) => [f.id, f.name])).toEqual([[FAMILY, 'The Lovelaces']]);
  });

  it('CONTROL-04B110FE1CEC Save is the family name form\'s submit button and is busy while the write is in flight', async () => {
    const tree = await familyTab();
    const save = submitButton(form(tree));
    expect(text(save)).toBe(t('settings.save'));
    expect(save.props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });

    const saving = submit(form(tree), { name: 'Slow save' });
    expect(submitButton(form(screen())).props).toMatchObject({ disabled: true, 'data-loading': true });
    await saving;
    expect(submitButton(form(screen())).props).toMatchObject({ disabled: false, 'data-loading': false });
    expect(db.table('families')[0].name).toBe('Slow save');
  });
});

describe('the family members card', () => {
  it('CONTROL-117EE47C230F Invite opens the invite dialog, and is offered only to a parent', async () => {
    const tree = await familyTab();
    expect(dialogs(tree)).toHaveLength(0);
    await click(byName(tree, t('settings.invite'), 'button'));
    expect(dialogTitles(screen())).toEqual([t('settings.inviteFamilyMember')]);

    resetHookSlots(h.hooks);
    Object.assign(h.app, { role: 'adult' });
    const asAdult = await familyTab();
    expect(allByName(asAdult, t('settings.invite'), 'button')).toHaveLength(0);
    // An adult still manages invites, so the pending list stays.
    expect(part(asAdult, 'pending-invites')).toHaveLength(1);

    resetHookSlots(h.hooks);
    Object.assign(h.app, { role: 'teen' });
    expect(part(await familyTab(), 'pending-invites')).toHaveLength(0);
  });

  it('CONTROL-CB572D425CBE the pencil on a member opens the editor on that member, and a non-parent gets no pencil', async () => {
    const tree = await familyTab();
    expect(roster(tree)).toEqual([`Dad${t('trustRole.parent')}`, `Ada${t('trustRole.parent')}You`, `Kit${t('trustRole.teen')}`]);
    const pencils = allByName(tree, t('settings.editMember'), 'button');
    expect(pencils).toHaveLength(3);

    await click(pencils[2]);
    const kit = screen();
    expect(dialogTitles(kit)).toEqual([t('settings.editFamilyMember')]);
    expect(field(dialogs(kit)[0], t('settings.name')).props.defaultValue).toBe('Kit');
    expect(field(dialogs(kit)[0], t('settings.role')).props.defaultValue).toBe('teen');

    // Closed and opened on another row, it is that row's member.
    (dialogs(kit)[0].props.onClose as () => void)();
    await click(allByName(screen(), t('settings.editMember'), 'button')[0]);
    expect(field(dialogs(screen())[0], t('settings.name')).props.defaultValue).toBe('Dad');

    resetHookSlots(h.hooks);
    Object.assign(h.app, { role: 'adult' });
    expect(allByName(await familyTab(), t('settings.editMember'), 'button')).toHaveLength(0);
  });

  it('CONTROL-0016A3255C87 the bin removes that member after a confirm, reloads the list, and is never offered on your own row', async () => {
    actions.remove.mockResolvedValue({ ok: true, loginRevocation: 'none', locationForgotten: true, invitesRevoked: true, botRetired: true });
    const tree = await familyTab();
    const bins = allByName(tree, t('settings.removeMember'), 'button');
    // Three rows, two bins: Dad's and Kit's, none on Ada's own.
    expect(bins).toHaveLength(2);
    const ownRow = nodes(tree).filter((node) => node.type === 'li')[1];
    expect(text(ownRow)).toContain('Ada');
    expect(allByName(ownRow, t('settings.removeMember'))).toHaveLength(0);

    confirmAnswer = false;
    await click(bins[1]);
    expect(confirmed).toEqual([t('settingsModule.removeThisMemberFromThe')]);
    expect(actions.remove).not.toHaveBeenCalled();

    confirmAnswer = true;
    await click(bins[1]);
    expect(actions.remove.mock.calls).toEqual([[{ memberId: KIT.id }]]);
    expect(h.toasts).toEqual({ success: [t('settingsModule.memberRemoved')], error: [] });
    expect(reload).toHaveBeenCalledTimes(1);

    await click(bins[0]);
    expect(actions.remove).toHaveBeenLastCalledWith({ memberId: DAD.id });
  });

  it('CONTROL-0016A3255C87 a removal the server refuses, or that never answers, is reported and nothing reloads', async () => {
    actions.remove.mockResolvedValueOnce({ ok: false, error: 'Only a parent or adult can remove a member.' });
    const tree = await familyTab();
    await click(allByName(tree, t('settings.removeMember'), 'button')[0]);
    expect(h.toasts.error).toEqual(['Only a parent or adult can remove a member.']);

    actions.remove.mockRejectedValueOnce(new Error('network down'));
    await click(allByName(screen(), t('settings.removeMember'), 'button')[0]);
    expect(h.toasts).toEqual({ success: [], error: ['Only a parent or adult can remove a member.', t('errors.thatChangeWasNotSaved')] });
    expect(reload).not.toHaveBeenCalled();
    expect(roster(screen())).toHaveLength(3);
  });

  it('CONTROL-0016A3255C87 a removal whose follow-up failed warns, and the removed member leaves the list without a reload', async () => {
    actions.remove.mockImplementation(async ({ memberId }: { memberId: string }) => {
      await db.from('family_members').update({ is_active: false }).eq('id', memberId);
      return { ok: true, loginRevocation: 'none', locationForgotten: true, invitesRevoked: false, botRetired: true };
    });
    await click(allByName(await familyTab(), t('settings.removeMember'), 'button')[0]);
    expect(h.toasts).toEqual({ success: [], error: [t('familyModule.removedButInviteStillOpen')] });
    expect(reload).not.toHaveBeenCalled();
    expect(roster(screen())).toEqual([`Ada${t('trustRole.parent')}You`, `Kit${t('trustRole.teen')}`]);
  });
});

describe('the invite dialog and the referral nudge', () => {
  const referralCta = (tree: ReactNode) => nodes(tree).filter((node) => node.props['data-testid'] === 'invite-referral-cta');
  async function inviteOpen(props: Record<string, unknown> = {}): Promise<ReactNode> {
    await click(byName(await familyTab(props), t('settings.invite'), 'button'));
    return screen(props);
  }
  async function inviteSent(emailed: boolean, props: Record<string, unknown> = {}): Promise<ReactNode> {
    (onePart(await inviteOpen(props), 'invite-form').props.onSent as (emailed: boolean) => void)(emailed);
    return screen(props);
  }

  it('CONTROL-9C6F2AB7C2DF a sent invite closes the dialog, says so, refreshes the pending list and offers the referral', async () => {
    expect(referralCta(await inviteOpen())).toHaveLength(0);
    (onePart(screen(), 'invite-form').props.onSent as (emailed: boolean) => void)(true);
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(h.toasts).toEqual({ success: [t('settingsModule.inviteSent')], error: [] });
    expect(onePart(tree, 'pending-invites').props.reloadKey).toBe(1);
    expect(referralCta(tree)).toHaveLength(1);
  });

  it('CONTROL-9C6F2AB7C2DF an invite that was made but not emailed is not called sent', async () => {
    const tree = await inviteSent(false);
    expect(dialogs(tree)).toHaveLength(0);
    expect(h.toasts).toEqual({ success: [], error: [t('actions.couldNotSendTheInvite')] });
    // The invite row exists either way, so the pending list is re-read.
    expect(onePart(tree, 'pending-invites').props.reloadKey).toBe(1);
  });

  it('CONTROL-DA499676E35A the invite dialog is titled, and closing it (Escape, the X, the backdrop) takes it away', async () => {
    const tree = await inviteOpen();
    expect(dialogTitles(tree)).toEqual([t('settings.inviteFamilyMember')]);
    (dialogs(tree)[0].props.onClose as () => void)();
    const closed = screen();
    expect(dialogs(closed)).toHaveLength(0);
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(referralCta(closed)).toHaveLength(0);
    expect(onePart(closed, 'pending-invites').props.reloadKey).toBe(0);
  });

  it('CONTROL-3D58F291FBB7 the invite form is given this family and this user, and its Cancel closes the dialog', async () => {
    const inviteForm = onePart(dialogs(await inviteOpen())[0], 'invite-form');
    expect(inviteForm.props).toMatchObject({ familyId: FAMILY, userId: 'user-1' });
    (inviteForm.props.onCancel as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-4BAE4B75639B after an invite, Refer a family links to the referrals page beside the amounts the program pays', async () => {
    const props = { referralConfig: { enabled: true, referrerRewardCents: 2500, referredRewardCents: 1500, rewardLabel: '$25 credit' } };
    const cta = referralCta(await inviteSent(true, props));
    expect(cta).toHaveLength(1);
    expect(cta[0].props.role).toBe('status');
    const link = byName(cta[0], t('settingsModule.referAFamily'), 'a');
    expect(link.props.href).toBe('/referrals');
    expect(text(cta[0])).toContain(t('settingsModule.knowAnotherFamily'));
    expect(text(cta[0])).toContain(t('settingsModule.giveGetWhenTheyUpgrade', { give: '$15.00', get: '$25.00' }));
  });

  it('CONTROL-4BAE4B75639B with the referral program switched off there is no link to it', async () => {
    const props = { referralConfig: { enabled: false, referrerRewardCents: 1000, referredRewardCents: 1000, rewardLabel: '$10 credit' } };
    const tree = await inviteSent(true, props);
    expect(h.toasts.success).toEqual([t('settingsModule.inviteSent')]);
    expect(referralCta(tree)).toHaveLength(0);
    expect(allByName(tree, t('settingsModule.referAFamily'), 'a')).toHaveLength(0);
  });

  it('CONTROL-B8B18F45D2EF Dismiss takes the referral nudge away', async () => {
    const tree = await inviteSent(true);
    expect(text(referralCta(tree)[0])).toContain(t('settingsModule.giveGetWhenTheyUpgrade', { give: '$10.00', get: '$10.00' }));
    const dismiss = byName(referralCta(tree)[0], t('settingsModule.dismiss'), 'button');
    expect(dismiss.props.type).toBe('button');
    await click(dismiss);
    const after = screen();
    expect(referralCta(after)).toHaveLength(0);
    expect(roster(after)).toHaveLength(3);
  });
});

describe('the member editor', () => {
  /** The editor open on a member, by their place in the list, once its kid-login read has answered. */
  async function editing(index: number): Promise<Node> {
    await click(allByName(await familyTab(), t('settings.editMember'), 'button')[index]);
    screen();
    await settle();
    const open = dialogs(screen());
    expect(open).toHaveLength(1);
    return open[0];
  }
  const done = { ok: true, invitesRevoked: true };

  it('CONTROL-A0A82EE21C0D the editor opens on the member picked and a saved edit closes it, says so and reloads the list', async () => {
    actions.update.mockResolvedValue(done);
    const dialog = await editing(2);
    expect(field(dialog, t('settings.name')).props.defaultValue).toBe('Kit');
    expect(field(dialog, t('settings.birthday')).props.defaultValue).toBe('2012-03-04');

    await submit(form(dialog));
    // Untouched, it sends the member as they are, with the row version it opened.
    expect(actions.update.mock.calls).toEqual([[{ memberId: KIT.id, expectedUpdatedAt: KIT.updated_at, changes: { display_name: 'Kit', role: 'teen', birthday: '2012-03-04' } }]]);
    expect(h.toasts).toEqual({ success: [t('settingsModule.memberUpdated')], error: [] });
    expect(dialogs(screen())).toHaveLength(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-2AC70C7D05DC the editor dialog is titled, and closing it (Escape, the X, the backdrop) takes it away without saving', async () => {
    const dialog = await editing(0);
    expect(dialog.props['aria-label']).toBe(t('settings.editFamilyMember'));
    (dialog.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(actions.update).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(roster(screen())).toHaveLength(3);
  });

  it('CONTROL-701F2D461206 submitting the editor reports a refusal or a lost answer and stays open, and warns when an invite stayed open', async () => {
    actions.update.mockResolvedValueOnce({ ok: false, error: 'That member changed meanwhile.' });
    const dialog = await editing(0);
    await submit(form(dialog), { display_name: 'Father' });
    expect(h.toasts).toEqual({ success: [], error: ['That member changed meanwhile.'] });
    expect(dialogs(screen())).toHaveLength(1);

    actions.update.mockRejectedValueOnce(new Error('network down'));
    await submit(form(dialogs(screen())[0]), { display_name: 'Father' });
    expect(h.toasts.error).toEqual(['That member changed meanwhile.', t('errors.thatChangeWasNotSaved')]);
    expect(dialogs(screen())).toHaveLength(1);
    expect(submitButton(form(dialogs(screen())[0])).props.disabled).toBe(false);
    expect(reload).not.toHaveBeenCalled();

    // Saved, but an invite Dad sent at his old role could not be revoked: the
    // warning stays on screen (no reload) and the list is re-read to show the save.
    actions.update.mockImplementationOnce(async ({ memberId, changes }: { memberId: string; changes: Record<string, unknown> }) => {
      await db.from('family_members').update(changes).eq('id', memberId);
      return { ok: true, invitesRevoked: false };
    });
    await submit(form(dialogs(screen())[0]), { display_name: 'Father', role: 'adult' });
    expect(h.toasts).toEqual({ success: [], error: ['That member changed meanwhile.', t('errors.thatChangeWasNotSaved'), t('familyModule.roleChangedButInviteStillOpen')] });
    expect(reload).not.toHaveBeenCalled();
    expect(dialogs(screen())).toHaveLength(0);
    expect(roster(screen())[0]).toBe(`Father${t('trustRole.adult')}`);
  });

  it('CONTROL-8B2628D3337B the Name box starts on the member\'s name, saves the name typed, and refuses a blank one', async () => {
    actions.update.mockResolvedValue(done);
    const dialog = await editing(2);
    const input = field(dialog, t('settings.name'));
    expect(input.props).toMatchObject({ id: 'field', name: 'display_name', defaultValue: 'Kit', autoFocus: true });

    await submit(form(dialog), { display_name: '   ' });
    expect(h.toasts).toEqual({ success: [], error: [t('settingsModule.nameIsRequired')] });
    expect(actions.update).not.toHaveBeenCalled();
    expect(dialogs(screen())).toHaveLength(1);

    await submit(form(dialogs(screen())[0]), { display_name: '  Kit Marlowe ' });
    expect(actions.update.mock.calls).toEqual([[expect.objectContaining({ memberId: KIT.id, changes: { display_name: 'Kit Marlowe', role: 'teen', birthday: '2012-03-04' } })]]);
  });

  it('CONTROL-151B75BA5172 the Role box offers a parent every role, starts on the member\'s own, and saves the one picked', async () => {
    actions.update.mockResolvedValue(done);
    const dialog = await editing(2);
    const select = field(dialog, t('settings.role'));
    expect(select.type).toBe('select');
    expect(select.props).toMatchObject({ id: 'field', name: 'role', defaultValue: 'teen' });
    expect(optionValues(select)).toEqual(['parent', 'adult', 'teen', 'child', 'caregiver', 'guest']);
    expect(nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node)))
      .toEqual(['parent', 'adult', 'teen', 'child', 'caregiver', 'guest'].map((role) => t(`trustRole.${role}`)));

    await submit(form(dialog), { role: 'caregiver' });
    expect(actions.update.mock.calls).toEqual([[expect.objectContaining({ memberId: KIT.id, changes: expect.objectContaining({ role: 'caregiver', display_name: 'Kit' }) })]]);
  });

  it('CONTROL-151B75BA5172 a member who signs in with a kid PIN is not offered parent or adult, and one sent anyway is refused', async () => {
    db.seed('child_logins', [{ id: 'login-1', member_id: KIT.id, family_id: FAMILY }]);
    const dialog = await editing(2);
    expect(optionValues(field(dialog, t('settings.role')))).toEqual(['teen', 'child', 'caregiver', 'guest']);

    await submit(form(dialog), { role: 'adult' });
    expect(actions.update).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
    expect(dialogs(screen())).toHaveLength(1);
  });

  it('CONTROL-D9A9761D418A the Birthday box is a date starting on the member\'s birthday, saves the date picked, and clears to none', async () => {
    actions.update.mockResolvedValue(done);
    const dialog = await editing(2);
    const input = field(dialog, t('settings.birthday'));
    expect(input.props).toMatchObject({ id: 'field', name: 'birthday', type: 'date', defaultValue: '2012-03-04' });

    await submit(form(dialog), { birthday: '2011-12-31' });
    expect(actions.update).toHaveBeenLastCalledWith(expect.objectContaining({ changes: { display_name: 'Kit', role: 'teen', birthday: '2011-12-31' } }));

    resetHookSlots(h.hooks);
    const again = await editing(2);
    await submit(form(again), { birthday: '' });
    expect(actions.update).toHaveBeenLastCalledWith(expect.objectContaining({ changes: { display_name: 'Kit', role: 'teen', birthday: null } }));

    // A member with no birthday on file opens on an empty date.
    resetHookSlots(h.hooks);
    expect(field(await editing(0), t('settings.birthday')).props.defaultValue).toBe('');
  });

  it('CONTROL-8008DFF74B9D Cancel closes the editor and saves nothing', async () => {
    const dialog = await editing(2);
    const cancel = byName(dialog, t('settings.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(actions.update).not.toHaveBeenCalled();
    expect(stored(KIT.id)).toMatchObject({ display_name: 'Kit', role: 'teen' });
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-F05E167371B4 the editor\'s save button is the form\'s submit and cannot be pressed twice while the save is in flight', async () => {
    const pending = deferred<{ ok: boolean; invitesRevoked: boolean }>();
    actions.update.mockReturnValue(pending.promise);
    const dialog = await editing(2);
    const save = submitButton(form(dialog));
    expect(save.props).toMatchObject({ type: 'submit', disabled: false });
    const idle = text(save);

    const saving = submit(form(dialog), { display_name: 'Kit M' });
    await settle();
    const busy = submitButton(form(dialogs(screen())[0]));
    expect(busy.props.disabled).toBe(true);
    expect(text(busy)).not.toBe(idle);

    pending.resolve(done);
    await saving;
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(dialogs(screen())).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('settingsModule.memberUpdated')]);
  });
});
