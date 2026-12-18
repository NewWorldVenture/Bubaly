// components/onboarding/onboarding-wizard.tsx — the six-step setup a new
// account walks: profile, family name, calendar preview, household details,
// members and an optional PIN, then the celebration screen. Nothing is written
// until Finish, which hands the whole draft to finalizeOnboardingAction.
//
// The REAL OnboardingWizard (and its real AvatarPicker, ConnectedCalendar and
// DoOneThingCard), rendered with tests/helpers/module-harness.tsx. Only module
// boundaries are replaced: the two server-action modules, the router, the
// Supabase client the telemetry writes through, toast, the locale provider,
// next/link and the Button primitive (a plain <button>). Every control is
// driven the way a user would — click, type, pick, Enter — and the outcome is
// read from the screen and from the payload Finish sends.
import { createElement, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { MEMBER_COLORS } from '@/lib/onboarding/draft';
import {
  DRAFT_STORAGE_KEY, emptyDraft, serializeDraftState,
  type FinalizePayload, type OnboardingDraft, type OnboardingStep,
} from '@/lib/onboarding/flow';
import type { BriefEvent, FirstBrief } from '@/lib/onboarding/first-brief';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const api = vi.hoisted(() => ({
  finalize: vi.fn(), preview: vi.fn(), startConnection: vi.fn(), previewConnected: vi.fn(),
  push: vi.fn(), refresh: vi.fn(), assign: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: api.push, refresh: api.refresh }) }));
vi.mock('@/app/onboarding/actions', () => ({ previewCalendarImportAction: api.preview, finalizeOnboardingAction: api.finalize }));
vi.mock('@/app/onboarding/calendar-actions', () => ({ startCalendarConnectionAction: api.startConnection, previewConnectedCalendarAction: api.previewConnected }));

const { OnboardingWizard } = await import('@/components/onboarding/onboarding-wizard');

type WizardProps = Parameters<typeof OnboardingWizard>[0];
const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const OWNER = { userId: '11111111-1111-4111-8111-111111111111', familyId: null };
/** The zone the wizard detects from the browser, which is this process's. */
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const ORDER: Exclude<OnboardingStep, 'done'>[] = ['profile', 'family', 'value', 'about', 'members', 'pin'];
const TITLE: Record<Exclude<OnboardingStep, 'done'>, string> = {
  profile: 'Create your profile', family: 'Name your family', value: 'See your week come together',
  about: 'About your family', members: 'Add your family', pin: 'Protect your profile',
};
const SKIP_PIN = t('onboardingCopy.skipPin');
const SKIP_CALENDAR = t('onboardingCopy.skipCalendar');

const EVENTS: BriefEvent[] = [{ title: 'Swim lesson', start: '2026-12-18T16:00:00.000Z', end: '2026-12-18T17:00:00.000Z', location: 'Town pool' }];
// No `display` metadata, so the screen shows these canonical strings in any zone.
const BRIEF: FirstBrief = {
  now: '2026-12-18T09:00:00.000Z', headline: 'One thing on today and a clear evening', todayCount: 1, weekCount: 4,
  timeline: [{ title: 'Swim lesson', start: EVENTS[0].start, end: EVENTS[0].end ?? null, allDay: false, location: 'Town pool', timeLabel: '4:00 PM' }],
  conflicts: [], actions: [], opportunities: [], dinnerIdeas: [], timeSavedMinutes: 25,
};
const ICS = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Swim lesson\nEND:VEVENT\nEND:VCALENDAR';

let storage: Map<string, string>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.db = createInMemorySupabase();
  h.toasts = { success: [], error: [] };
  storage = new Map();
  vi.stubGlobal('window', { location: { assign: api.assign } });
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  });
  for (const mock of Object.values(api)) mock.mockReset();
  api.finalize.mockResolvedValue({ ok: true, data: { familyId: 'family-1', unsentInvites: [] } });
});
afterEach(() => { vi.unstubAllGlobals(); });

/** One wizard on screen: `show` is the current render, `press` clicks by accessible name. */
function drive(props: WizardProps = {}) {
  const show = () => render(h.hooks, createElement(OnboardingWizard, { expectedOwner: OWNER, ...props }));
  const press = async (name: string | RegExp) => { await click(byName(show(), name, 'button')); return show(); };
  return { show, press };
}
type Driver = ReturnType<typeof drive>;

/** Open the wizard where a returning user left it: the component's own resume. */
function resumeAt(step: Exclude<OnboardingStep, 'done'>, draft: Partial<OnboardingDraft> = {}) {
  storage.set(DRAFT_STORAGE_KEY, serializeDraftState(step, emptyDraft({ name: 'Ada Lovelace', familyName: 'Ada family', color: MEMBER_COLORS[0], ...draft }), true));
}

const heading = (tree: ReactNode) => text(nodes(tree).find((node) => node.type === 'h1')).trim();

/** Continue through every remaining step, Finish on the last, and return what Finish sent. */
async function finishFrom(d: Driver, step: Exclude<OnboardingStep, 'done'>): Promise<FinalizePayload> {
  const remaining = ORDER.slice(ORDER.indexOf(step));
  expect(remaining[remaining.length - 1]).toBe('pin');
  for (const at of remaining) {
    expect(heading(d.show())).toBe(TITLE[at]);
    await d.press(at === 'pin' ? 'Finish setup' : 'Continue');
  }
  expect(api.finalize).toHaveBeenCalledTimes(1);
  expect(api.finalize.mock.calls[0][1]).toEqual(OWNER);
  return api.finalize.mock.calls[0][0] as FinalizePayload;
}

/** A <label> by the words the user reads, and the control it wraps. */
function labelled(tree: ReactNode, label: string): { label: Node; control: Node } {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && text(node).startsWith(label));
  if (!wrapper) throw new Error(`no label reading ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`label ${label} wraps no control`);
  return { label: wrapper, control };
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => String(node.props.value));
const keyDown = (field: Node, key: string) => {
  const preventDefault = vi.fn();
  (field.props.onKeyDown as (event: unknown) => void)({ key, preventDefault });
  return preventDefault;
};
const byPlaceholder = (tree: ReactNode, placeholder: string): Node => {
  const found = nodes(tree).find((node) => node.type === 'input' && node.props.placeholder === placeholder);
  if (!found) throw new Error(`no input with placeholder ${placeholder}`);
  return found;
};
/** The eight colour swatches of the profile step, in order. */
const swatches = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button'
  && typeof (node.props.style as { backgroundColor?: string } | undefined)?.backgroundColor === 'string');
const swatchColour = (node: Node) => (node.props.style as { backgroundColor: string }).backgroundColor;
/** The number a stepper shows between its two buttons. */
function stepperValue(tree: ReactNode, label: string): string {
  const row = nodes(tree).find((node) => node.type === 'div' && Array.isArray(node.props.children)
    && (node.props.children as ReactNode[]).some((child) => isValidElement<Record<string, unknown>>(child) && child.props['aria-label'] === `Fewer ${label}`));
  if (!row) throw new Error(`no stepper for ${label}`);
  return text((row.props.children as ReactNode[])[1]);
}
/** The members step's list: [name or email, role line] per row. */
const memberRows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li')
  .map((row) => nodes(row.props.children as ReactNode).filter((node) => node.type === 'p').map((line) => text(line)));
const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map((node) => text(node));

describe('the wizard frame', () => {
  it('CONTROL-E92EFE0F8834 the Review family plans link goes to pricing when a calendar connection was unavailable and no plan is under review', () => {
    const tree = drive({ calendarStatus: 'unavailable' }).show();
    const link = links(tree).find((node) => node.props.href === '/pricing');
    expect(link && text(link)).toBe('Review family plans');
  });

  it('the Review family plans link is not offered with a plan already under review, or without the unavailable status', () => {
    expect(links(drive({ calendarStatus: 'unavailable', reviewPlan: 'plus_annual' }).show()).map((node) => node.props.href)).not.toContain('/pricing');
    resetHookSlots(h.hooks);
    expect(links(drive({ calendarStatus: 'cancelled' }).show()).map((node) => node.props.href)).not.toContain('/pricing');
  });

  it('CONTROL-90E6CAB91836 Back returns to the step before, where Continue goes to the step after, and the first step has no Back', async () => {
    resumeAt('about');
    const d = drive();
    expect(heading(d.show())).toBe('About your family');
    expect(heading(await d.press('Back'))).toBe('See your week come together');
    expect(heading(await d.press('Back'))).toBe('Name your family');
    expect(has(d.show(), 'Step 2 of 6')).toBe(true);
    expect(heading(await d.press('Continue'))).toBe('See your week come together');
    expect(heading(await d.press('Continue'))).toBe('About your family');
    expect(heading(await d.press('Continue'))).toBe('Add your family');

    await d.press('Back'); await d.press('Back'); await d.press('Back'); await d.press('Back');
    const first = d.show();
    expect(heading(first)).toBe('Create your profile');
    expect(allByName(first, 'Back', 'button')).toEqual([]);
  });

  it('CONTROL-87135D764F36 Continue waits for a name, moves on a step at a time, and on the last step is Finish setup, which sends the draft once and reports a refusal', async () => {
    const d = drive();
    const empty = d.show();
    expect(byName(empty, 'Continue', 'button').props.disabled).toBe(true);
    await click(byName(empty, 'Continue', 'button'));
    expect(heading(d.show())).toBe('Create your profile');

    change(labelled(d.show(), 'Your name').control, 'Grace Hopper');
    expect(byName(d.show(), 'Continue', 'button').props.disabled).toBe(false);
    expect(heading(await d.press('Continue'))).toBe('Name your family');
    await d.press('Continue'); await d.press('Continue'); await d.press('Continue');
    const last = await d.press('Continue');
    expect(heading(last)).toBe('Protect your profile');
    expect(allByName(last, 'Continue', 'button')).toEqual([]);
    expect(has(last, 'Step 6 of 6')).toBe(true);

    // Refused by the server: its sentence is shown and the user stays on the step.
    api.finalize.mockResolvedValueOnce({ ok: false, error: 'That family name is not allowed.' });
    const refused = await d.press('Finish setup');
    expect(h.toasts.error).toEqual(['That family name is not allowed.']);
    expect(heading(refused)).toBe('Protect your profile');
    expect(byName(refused, 'Finish setup', 'button').props.disabled).toBe(false);

    // The request itself failing is reported too.
    api.finalize.mockRejectedValueOnce(new Error('network down'));
    await d.press('Finish setup');
    expect(h.toasts.error).toEqual(['That family name is not allowed.', 'Could not finish setting up your space.']);
    expect(heading(d.show())).toBe('Protect your profile');

    // While the save is in flight every footer control is disabled and a second press sends nothing.
    let answer: (value: unknown) => void = () => {};
    api.finalize.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    api.finalize.mockClear();
    const saving = await d.press('Finish setup');
    expect(byName(saving, 'Finish setup', 'button').props.disabled).toBe(true);
    expect(byName(saving, 'Back', 'button').props.disabled).toBe(true);
    expect(byName(saving, SKIP_PIN, 'button').props.disabled).toBe(true);
    await click(byName(saving, 'Finish setup', 'button'));
    await click(byName(saving, SKIP_PIN, 'button'));
    expect(api.finalize).toHaveBeenCalledTimes(1);
    expect(api.finalize.mock.calls[0][0]).toMatchObject({ profile: { firstName: 'Grace Hopper' }, family: { name: 'The Grace Family', timezone: ZONE } });
    expect(api.finalize.mock.calls[0][1]).toEqual(OWNER);

    answer({ ok: true, data: { familyId: 'family-1' } });
    await settle();
    const done = d.show();
    expect(heading(done)).toBe(t('onboardingCopy.allSet', { name: 'Grace' }));
    expect(allByName(done, 'Finish setup', 'button')).toEqual([]);
    expect(h.toasts.error).toHaveLength(2);
    // The resumable draft is gone once the setup is saved.
    expect(storage.has(DRAFT_STORAGE_KEY)).toBe(false);
  });

  it('CONTROL-7B8A13A54057 the skip link moves past the calendar and the household step without answering them, finishes from the PIN step, and is not offered on the two required steps', async () => {
    const d = drive({ initialName: 'Ada' });
    expect(allByName(d.show(), /^Skip/, 'button')).toEqual([]);
    expect(allByName(await d.press('Continue'), /^Skip/, 'button')).toEqual([]);

    const value = await d.press('Continue');
    expect(allByName(value, /^Skip/, 'button').map((node) => text(node))).toEqual([SKIP_CALENDAR]);
    const about = await d.press(SKIP_CALENDAR);
    expect(heading(about)).toBe('About your family');

    // A stepper moved and the step then skipped is not an answer.
    await click(byName(about, 'More Adults', 'button'));
    expect(heading(await d.press('Skip for now'))).toBe('Add your family');
    const pin = await d.press('Skip for now');
    expect(heading(pin)).toBe('Protect your profile');
    expect(allByName(pin, /^Skip/, 'button').map((node) => text(node))).toEqual([SKIP_PIN]);

    // A half-typed PIN blocks Finish; skipping finishes without one.
    change(labelled(pin, 'Create a 4-digit PIN').control, '48');
    expect(byName(d.show(), 'Finish setup', 'button').props.disabled).toBe(true);
    const done = await d.press(SKIP_PIN);
    expect(api.finalize).toHaveBeenCalledTimes(1);
    const payload = api.finalize.mock.calls[0][0] as FinalizePayload;
    expect(payload.details).toMatchObject({ householdAdults: 2, householdAnswered: false });
    expect(payload.appearance.pin).toBeUndefined();
    expect(payload.calendarImport).toEqual({ source: '', events: [] });
    expect(heading(done)).toBe(t('onboardingCopy.allSet', { name: 'Ada' }));
  });
});

describe('step 1, the profile', () => {
  it('CONTROL-96AC5F116E42 the profile panel opens first, and Enter in the name field continues only once there is a name', () => {
    const d = drive();
    const tree = d.show();
    expect(heading(tree)).toBe('Create your profile');
    expect(has(tree, 'Step 1 of 6')).toBe(true);
    expect(nodes(tree).find((node) => node.props.role === 'progressbar')?.props).toMatchObject({ 'aria-valuenow': 17, 'aria-label': 'Setup progress: step 1 of 6' });

    const blocked = keyDown(labelled(tree, 'Your name').control, 'Enter');
    expect(blocked).toHaveBeenCalledTimes(1);
    expect(heading(d.show())).toBe('Create your profile');

    change(labelled(d.show(), 'Your name').control, 'Grace');
    expect(keyDown(labelled(d.show(), 'Your name').control, 'a')).not.toHaveBeenCalled();
    expect(heading(d.show())).toBe('Create your profile');
    expect(keyDown(labelled(d.show(), 'Your name').control, 'Enter')).toHaveBeenCalledTimes(1);
    const next = d.show();
    expect(heading(next)).toBe('Name your family');
    expect(text(nodes(next).find((node) => node.props.role === 'status'))).toBe('Step 2 of 6: Name your family');
  });

  it('CONTROL-48313A022999 the avatar picker previews the avatar picked, lets it be removed, and Finish saves the one left chosen', async () => {
    const d = drive({ initialName: 'Ada' });
    const preview = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'img' && node.props.alt === 'Your avatar').map((node) => node.props.src);
    const presetSrc = (tree: ReactNode, name: string) => nodes(byName(tree, name, 'button').props.children as ReactNode).find((node) => node.type === 'img')?.props.src as string;
    const first = d.show();
    expect(preview(first)).toEqual([]);
    const teal = presetSrc(first, 'Teal avatar');
    const amber = presetSrc(first, 'Amber avatar');
    expect(teal).not.toBe(amber);

    const picked = await d.press('Teal avatar');
    expect(preview(picked)).toEqual([teal]);
    expect(byName(picked, 'Teal avatar', 'button').props['aria-pressed']).toBe(true);
    expect(byName(picked, 'Amber avatar', 'button').props['aria-pressed']).toBe(false);

    const removed = await d.press('Remove avatar');
    expect(preview(removed)).toEqual([]);
    expect(allByName(removed, 'Remove avatar', 'button')).toEqual([]);

    expect(preview(await d.press('Amber avatar'))).toEqual([amber]);
    const payload = await finishFrom(d, 'profile');
    expect(payload.profile.avatarUrl).toBe(amber);
    expect(payload.appearance.avatarUrl).toBe(amber);
  });

  it('CONTROL-1FBBB16C883E the Your name label wraps the required name field, and what is typed there becomes the initials in the avatar preview', () => {
    const d = drive();
    const { label, control } = labelled(d.show(), 'Your name');
    expect(text(label)).toBe('Your name *');
    expect(control.type).toBe('input');
    expect(control.props).toMatchObject({ value: '', 'aria-required': 'true', placeholder: 'Jordan', autoFocus: true });
    const initialsShown = (tree: ReactNode) => text(nodes(tree).find((node) => node.type === 'div' && String(node.props.className).includes('rounded-full bg-brand/10')));
    expect(initialsShown(d.show())).toBe('Y');

    change(control, 'Grace Hopper');
    expect(initialsShown(d.show())).toBe('GH');
  });

  it('CONTROL-685504D86F7C the name field keeps what is typed, suggests the family name from it, and is saved as the first name', async () => {
    const d = drive();
    change(labelled(d.show(), 'Your name').control, '  Grace Hopper ');
    expect(labelled(d.show(), 'Your name').control.props.value).toBe('  Grace Hopper ');

    const family = await d.press('Continue');
    expect(labelled(family, 'Family name').control.props.value).toBe('The Grace Family');

    const payload = await finishFrom(d, 'family');
    expect(payload.profile).toMatchObject({ firstName: 'Grace Hopper', lastName: '' });
    expect(payload.family.name).toBe('The Grace Family');
    expect(has(d.show(), t('onboardingCopy.familyReady', { family: 'The Grace Family' }))).toBe(true);
  });

  it('CONTROL-F78A260C12EC the How old are you label wraps the optional age list, which opens on Prefer not to say', () => {
    const d = drive({ initialName: 'Ada' });
    const { label, control } = labelled(d.show(), 'How old are you?');
    expect(text(label).startsWith('How old are you? (optional)')).toBe(true);
    expect(control.type).toBe('select');
    expect(control.props.value).toBe('');
    const first = nodes(control.props.children as ReactNode).find((node) => node.type === 'option');
    expect(first && [first.props.value, text(first)]).toEqual(['', 'Prefer not to say']);

    change(control, '7');
    expect(labelled(d.show(), 'How old are you?').control.props.value).toBe('7');
  });

  it('CONTROL-8F2AB71B7ACB the age list offers 1 to 99 and the age picked is saved, where none picked is saved as no age', async () => {
    const d = drive({ initialName: 'Ada' });
    const select = labelled(d.show(), 'How old are you?').control;
    const values = optionValues(select);
    expect(values).toHaveLength(100);
    expect([values[0], values[1], values[99]]).toEqual(['', '1', '99']);

    change(select, '41');
    expect(labelled(d.show(), 'How old are you?').control.props.value).toBe('41');
    expect((await finishFrom(d, 'profile')).appearance.age).toBe(41);

    resetHookSlots(h.hooks);
    api.finalize.mockClear();
    storage.clear();
    expect((await finishFrom(drive({ initialName: 'Ada' }), 'profile')).appearance.age).toBeNull();
  });

  it('CONTROL-450202D84579 a colour swatch becomes the pressed one, colours the family tile on the next step, and is saved', async () => {
    const d = drive({ initialName: 'Ada' });
    const first = swatches(d.show());
    expect(first.map(swatchColour)).toEqual(MEMBER_COLORS);
    expect(first.map((node) => node.props['aria-pressed'])).toEqual([true, false, false, false, false, false, false, false]);

    await click(first[3]);
    expect(swatches(d.show()).map((node) => node.props['aria-pressed'])).toEqual([false, false, false, true, false, false, false, false]);
    await click(swatches(d.show())[6]);
    expect(swatches(d.show()).map((node) => node.props['aria-pressed'])).toEqual([false, false, false, false, false, false, true, false]);

    const family = await d.press('Continue');
    const tile = nodes(family).find((node) => node.type === 'div' && node.props['aria-hidden'] === 'true');
    expect(tile?.props.style).toEqual({ backgroundColor: MEMBER_COLORS[6] });
    expect((await finishFrom(d, 'family')).appearance.color).toBe('#b07cff');
  });
});

describe('step 2, the family', () => {
  it('CONTROL-98CC87D918A9 the family panel names the detected time zone, and Enter in the name field continues only with a name of two letters or more', () => {
    resumeAt('family');
    const d = drive();
    const tree = d.show();
    expect(heading(tree)).toBe('Name your family');
    const zoneLabel = ZONE === 'UTC' ? 'your local time' : ZONE.replace(/_/g, ' ');
    expect(has(tree, `Calendars and reminders will use ${zoneLabel}, detected automatically.`)).toBe(true);

    change(labelled(tree, 'Family name').control, 'H');
    expect(byName(d.show(), 'Continue', 'button').props.disabled).toBe(true);
    expect(keyDown(labelled(d.show(), 'Family name').control, 'Enter')).toHaveBeenCalledTimes(1);
    expect(heading(d.show())).toBe('Name your family');

    change(labelled(d.show(), 'Family name').control, 'Hopper House');
    expect(keyDown(labelled(d.show(), 'Family name').control, 'Enter')).toHaveBeenCalledTimes(1);
    expect(heading(d.show())).toBe('See your week come together');
  });

  it('CONTROL-FAD83D55C02D the Family name label wraps the required family field, and what is typed there is the family the invite notice names', async () => {
    resumeAt('family');
    const d = drive();
    const { label, control } = labelled(d.show(), 'Family name');
    expect(text(label)).toBe('Family name *');
    expect(control.type).toBe('input');
    expect(control.props).toMatchObject({ value: 'Ada family', 'aria-required': 'true', placeholder: 'The Smith Family', autoFocus: true });

    change(control, 'Hopper House');
    await d.press('Continue'); await d.press('Continue'); await d.press('Continue');
    expect(has(await d.press('Invite by email'), t('onboardingCopy.inviteEmailNotice', { family: 'Hopper House' }))).toBe(true);
  });

  it('CONTROL-093EF944EFD8 a family name typed by hand is kept when the profile name later changes, and is the name saved', async () => {
    const d = drive({ initialName: 'Grace' });
    const family = await d.press('Continue');
    expect(labelled(family, 'Family name').control.props.value).toBe('The Grace Family');

    change(labelled(family, 'Family name').control, 'Hopper House');
    expect(labelled(d.show(), 'Family name').control.props.value).toBe('Hopper House');

    change(labelled(await d.press('Back'), 'Your name').control, 'Ada');
    expect(labelled(await d.press('Continue'), 'Family name').control.props.value).toBe('Hopper House');

    const payload = await finishFrom(d, 'family');
    expect(payload.family).toEqual({ name: 'Hopper House', timezone: ZONE });
    expect(payload.profile.firstName).toBe('Ada');
    expect(has(d.show(), t('onboardingCopy.familyReady', { family: 'Hopper House' }))).toBe(true);
  });
});

describe('step 3, the calendar preview', () => {
  const previewed = (extra: Record<string, unknown> = {}) => ({ ok: true, data: { brief: BRIEF, events: EVENTS, source: 'paste', ...extra } });
  const pasteBox = (tree: ReactNode): Node => {
    const box = nodes(tree).find((node) => node.type === 'textarea');
    if (!box) throw new Error('the paste box is not on screen');
    return box;
  };

  it('CONTROL-0E0F716C1D56 the Paste your calendar export label points at the paste box', () => {
    resumeAt('value');
    const tree = drive().show();
    const label = nodes(tree).find((node) => node.type === 'label');
    expect(label && text(label).trim()).toBe('Paste your calendar export (.ics)');
    expect(label?.props.htmlFor).toBe('ics-paste');
    expect(pasteBox(tree).props.id).toBe('ics-paste');
  });

  it('CONTROL-193CF9EDA2B7 the paste box keeps what is pasted, and Build my day stays off until it holds more than blank space', () => {
    resumeAt('value');
    const d = drive();
    expect(pasteBox(d.show()).props.value).toBe('');
    expect(byName(d.show(), 'Build my day', 'button').props.disabled).toBe(true);

    change(pasteBox(d.show()), '   \n ');
    expect(byName(d.show(), 'Build my day', 'button').props.disabled).toBe(true);

    change(pasteBox(d.show()), ICS);
    expect(pasteBox(d.show()).props.value).toBe(ICS);
    expect(byName(d.show(), 'Build my day', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-2868216474D3 Build my day previews the pasted calendar, shows the day it built, and Finish imports those events', async () => {
    resumeAt('value');
    const d = drive();
    change(pasteBox(d.show()), ICS);

    let answer: (value: unknown) => void = () => {};
    api.preview.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    // The button's handler resolves only when the preview answers, so it is started, not awaited.
    const building = (byName(d.show(), 'Build my day', 'button').props.onClick as () => Promise<void>)();
    await settle();
    const loading = d.show();
    expect(api.preview.mock.calls).toEqual([[{ source: 'paste', icsText: ICS, timezone: ZONE }]]);
    expect(byName(loading, 'Build my day', 'button').props.disabled).toBe(true);
    expect(byName(loading, 'See it with a sample family week', 'button').props.disabled).toBe(true);
    await click(byName(loading, 'Build my day', 'button'));
    expect(api.preview).toHaveBeenCalledTimes(1);

    answer(previewed());
    await building;
    const built = d.show();
    expect(has(built, 'One thing on today and a clear evening')).toBe(true);
    expect(has(built, 'Estimated planning time: about 25 minutes.')).toBe(true);
    expect(nodes(built).filter((node) => node.type === 'li').map((row) => text(row))).toEqual(['Swim lesson · Town pool4:00 PM']);
    expect(nodes(built).filter((node) => node.type === 'textarea')).toEqual([]);
    expect(h.toasts.error).toEqual([]);

    expect((await finishFrom(d, 'value')).calendarImport).toEqual({ source: 'paste', events: EVENTS });
  });

  it('Build my day reports a calendar the server refused, an empty answer and a failed request, and leaves the paste in place', async () => {
    resumeAt('value');
    const d = drive();
    change(pasteBox(d.show()), ICS);

    api.preview.mockResolvedValueOnce({ ok: false, error: 'No events found in that calendar.' });
    const refused = await d.press('Build my day');
    expect(h.toasts.error).toEqual(['No events found in that calendar.']);
    expect(pasteBox(refused).props.value).toBe(ICS);
    expect(byName(refused, 'Build my day', 'button').props.disabled).toBe(false);

    api.preview.mockResolvedValueOnce({ ok: true });
    await d.press('Build my day');
    api.preview.mockRejectedValueOnce(new Error('network down'));
    const failed = await d.press('Build my day');
    expect(h.toasts.error).toEqual(['No events found in that calendar.', 'Could not read that calendar', 'Could not read that calendar']);
    expect(pasteBox(failed).props.value).toBe(ICS);
    expect(byName(failed, 'Build my day', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-1DD02C08530A See it with a sample family week previews the demo calendar without a paste, and Finish carries it as the demo', async () => {
    resumeAt('value');
    const d = drive();
    api.preview.mockResolvedValueOnce({ ok: true, data: { brief: BRIEF, events: EVENTS, source: 'demo' } });
    const built = await d.press('See it with a sample family week');
    expect(api.preview.mock.calls).toEqual([[{ source: 'demo', icsText: undefined, timezone: ZONE }]]);
    expect(has(built, 'One thing on today and a clear evening')).toBe(true);
    expect(allByName(built, 'See it with a sample family week', 'button')).toEqual([]);

    expect((await finishFrom(d, 'value')).calendarImport).toEqual({ source: 'demo', events: EVENTS });
  });

  it('See it with a sample family week reports a refused preview and stays available', async () => {
    resumeAt('value');
    const d = drive();
    api.preview.mockResolvedValueOnce({ ok: false, error: 'Not signed in' });
    const refused = await d.press('See it with a sample family week');
    expect(h.toasts.error).toEqual(['Not signed in']);
    expect(byName(refused, 'See it with a sample family week', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-AC1B1BE2127B the calendar panel says how the previewed import was read: the zone used for floating times, and that repeats are not expanded', async () => {
    resumeAt('value');
    const d = drive();
    const before = d.show();
    expect(heading(before)).toBe('See your week come together');
    expect(has(before, 'Step 3 of 6')).toBe(true);
    const floating = t('calendarImport.floatingDisclosure', { timezone: 'Europe/Paris' });
    const recurring = t('calendarImport.recurringDisclosure');
    expect(has(before, floating) || has(before, recurring)).toBe(false);

    change(pasteBox(before), ICS);
    api.preview.mockResolvedValueOnce(previewed({ disclosure: { floatingTimezone: 'Europe/Paris', recurring: true } }));
    const built = await d.press('Build my day');
    expect(has(built, floating)).toBe(true);
    expect(has(built, recurring)).toBe(true);
    // The disclosure is for the screen only: it is not part of what Finish sends.
    expect((await finishFrom(d, 'value')).calendarImport).toEqual({ source: 'paste', events: EVENTS });
  });

  it('CONTROL-11E862BAC3FE Import a different calendar drops the preview and its events and brings the empty paste box back', async () => {
    resumeAt('value');
    const d = drive();
    change(pasteBox(d.show()), ICS);
    api.preview.mockResolvedValueOnce(previewed({ disclosure: { recurring: true } }));
    const built = await d.press('Build my day');
    expect(has(built, 'Swim lesson')).toBe(true);

    const cleared = await d.press('Import a different calendar');
    expect(has(cleared, 'Swim lesson')).toBe(false);
    expect(has(cleared, t('calendarImport.recurringDisclosure'))).toBe(false);
    expect(pasteBox(cleared).props.value).toBe('');
    expect(byName(cleared, 'Build my day', 'button').props.disabled).toBe(true);
    expect(allByName(cleared, 'Import a different calendar', 'button')).toEqual([]);

    expect((await finishFrom(d, 'value')).calendarImport).toEqual({ source: '', events: [] });
  });

  it('CONTROL-7FD905A0C125 the connected-calendar block starts a connection for the provider pressed, with the family and name typed so far, and shows a refusal', async () => {
    resumeAt('value');
    const d = drive({ calendarProviders: ['google', 'microsoft'] });
    const tree = d.show();
    expect(has(tree, 'Connect your primary calendar')).toBe(true);
    expect(allByName(tree, /^Connect /, 'button').map((node) => text(node))).toEqual(['Connect Google Calendar', 'Connect Microsoft Calendar']);
    expect(alerts(tree)).toEqual([]);

    api.startConnection.mockResolvedValueOnce({ ok: false, error: 'Calendar connections are paused.' });
    const refused = await d.press('Connect Microsoft Calendar');
    expect(api.startConnection.mock.calls).toEqual([[
      { provider: 'microsoft', family: { name: 'Ada family', timezone: ZONE }, displayName: 'Ada Lovelace' }, { expectedOwner: OWNER },
    ]]);
    expect(alerts(refused)).toEqual(['Calendar connections are paused.']);
    expect(api.assign).not.toHaveBeenCalled();

    api.startConnection.mockResolvedValueOnce({ ok: true, url: 'https://accounts.example.invalid/consent' });
    const sent = await d.press('Connect Google Calendar');
    expect(api.startConnection.mock.calls[1][0]).toMatchObject({ provider: 'google' });
    expect(api.assign.mock.calls).toEqual([['https://accounts.example.invalid/consent']]);
    expect(alerts(sent)).toEqual([]);
  });

  it('the connected-calendar block is absent with no provider, and a returned connection is previewed and imported with its receipt', async () => {
    resumeAt('value');
    expect(has(drive().show(), 'Connect your primary calendar')).toBe(false);

    resetHookSlots(h.hooks);
    api.previewConnected.mockResolvedValueOnce({ ok: true, data: { events: EVENTS, receipt: 'signed-receipt', calendarName: 'Family calendar', brief: BRIEF } });
    const d = drive({ calendarAccountId: 'account-1' });
    d.show();
    await settle();
    const built = d.show();
    expect(api.previewConnected.mock.calls).toEqual([['account-1']]);
    expect(has(built, t('connectedCalendar.previewReady', { calendar: 'Family calendar' }))).toBe(true);
    expect(has(built, 'Swim lesson')).toBe(true);
    expect((await finishFrom(d, 'value')).calendarImport).toEqual({ source: 'url', events: EVENTS, receipt: 'signed-receipt' });
  });

  it('a connected calendar that cannot be read says so and offers a retry that reads it again', async () => {
    api.previewConnected.mockResolvedValueOnce({ ok: false, error: 'The calendar connection expired.' });
    const d = drive({ calendarAccountId: 'account-1' });
    d.show();
    await settle();
    const failed = d.show();
    expect(alerts(failed)).toEqual(['The calendar connection expired.']);

    api.previewConnected.mockResolvedValueOnce({ ok: true, data: { events: EVENTS, receipt: 'signed-receipt', calendarName: '', brief: BRIEF } });
    const built = await d.press('Retry calendar preview');
    expect(api.previewConnected).toHaveBeenCalledTimes(2);
    expect(has(built, t('onboardingCopy.primaryCalendarPreview'))).toBe(true);
    expect(alerts(built)).toEqual([]);
  });
});

describe('step 4, about the family', () => {
  it('CONTROL-3422C57AB47C the fewer button takes one off, is named for what it counts, and is off at the minimum', async () => {
    resumeAt('about', { adults: 3 });
    const d = drive();
    const start = d.show();
    expect(stepperValue(start, 'Adults')).toBe('3');
    const fewer = byName(start, 'Fewer Adults', 'button');
    expect(fewer.props.disabled).toBe(false);

    await click(fewer);
    expect(stepperValue(d.show(), 'Adults')).toBe('2');
    const floor = await d.press('Fewer Adults');
    expect(stepperValue(floor, 'Adults')).toBe('1');
    expect(byName(floor, 'Fewer Adults', 'button').props.disabled).toBe(true);
    expect(byName(floor, 'Fewer Kids', 'button').props.disabled).toBe(true);
    expect((await finishFrom(d, 'about')).details.householdAdults).toBe(1);
  });

  it('CONTROL-094C913F075F the more button adds one, is named for what it counts, and is off at twenty', async () => {
    resumeAt('about', { children: 18, childAges: Array.from({ length: 18 }, () => 0) });
    const d = drive();
    expect(stepperValue(d.show(), 'Kids')).toBe('18');
    expect(byName(d.show(), 'More Kids', 'button').props.disabled).toBe(false);

    expect(stepperValue(await d.press('More Kids'), 'Kids')).toBe('19');
    const ceiling = await d.press('More Kids');
    expect(stepperValue(ceiling, 'Kids')).toBe('20');
    expect(byName(ceiling, 'More Kids', 'button').props.disabled).toBe(true);
    expect(byName(ceiling, 'More Adults', 'button').props.disabled).toBe(false);
    expect(has(ceiling, '1 adult · 20 kids')).toBe(true);
    expect((await finishFrom(d, 'about')).details.householdChildren).toBe(20);
  });

  it('CONTROL-DFAE8A68436E the Adults stepper opens on one, cannot go below it, and Continue saves the count as the family’s answer', async () => {
    resumeAt('about');
    const d = drive();
    const start = d.show();
    expect(stepperValue(start, 'Adults')).toBe('1');
    expect(byName(start, 'Fewer Adults', 'button').props.disabled).toBe(true);
    expect(has(start, '1 adult')).toBe(true);

    await d.press('More Adults');
    const three = await d.press('More Adults');
    expect(stepperValue(three, 'Adults')).toBe('3');
    expect(stepperValue(three, 'Kids')).toBe('0');
    expect(has(three, '3 adults')).toBe(true);

    expect((await finishFrom(d, 'about')).details).toMatchObject({ householdAdults: 3, householdChildren: 0, householdAnswered: true });
  });

  it('CONTROL-3375E8FBF2B0 the Kids stepper opens on none, adds an age box per child, and keeps the ages already typed when a child is taken off', async () => {
    resumeAt('about');
    const d = drive();
    const start = d.show();
    expect(stepperValue(start, 'Kids')).toBe('0');
    expect(byName(start, 'Fewer Kids', 'button').props.disabled).toBe(true);
    expect(has(start, 'Kids’ ages')).toBe(false);

    await d.press('More Kids');
    const two = await d.press('More Kids');
    expect(stepperValue(two, 'Adults')).toBe('1');
    expect(has(two, '1 adult · 2 kids')).toBe(true);
    expect(allByName(two, /^Child \d+ age$/, 'input').map((node) => node.props['aria-label'])).toEqual(['Child 1 age', 'Child 2 age']);

    change(byName(two, 'Child 1 age', 'input'), '7');
    change(byName(d.show(), 'Child 2 age', 'input'), '9');
    const one = await d.press('Fewer Kids');
    expect(has(one, '1 adult · 1 kid')).toBe(true);
    expect(allByName(one, /^Child \d+ age$/, 'input').map((node) => node.props.value)).toEqual(['7']);

    const again = await d.press('More Kids');
    expect(allByName(again, /^Child \d+ age$/, 'input').map((node) => node.props.value)).toEqual(['7', '']);
    expect((await finishFrom(d, 'about')).details).toMatchObject({ householdChildren: 2, childAges: [7] });
  });

  it('CONTROL-ACAB411556B7 a child’s age box takes digits only, tops out at 21, and each child’s age is saved in order', async () => {
    resumeAt('about', { children: 3, childAges: [0, 0, 0] });
    const d = drive();
    const boxes = allByName(d.show(), /^Child \d+ age$/, 'input');
    expect(boxes.map((node) => [node.props['aria-label'], node.props.value, node.props.inputMode])).toEqual([
      ['Child 1 age', '', 'numeric'], ['Child 2 age', '', 'numeric'], ['Child 3 age', '', 'numeric'],
    ]);

    change(boxes[0], '1x2');
    change(byName(d.show(), 'Child 2 age', 'input'), '99');
    change(byName(d.show(), 'Child 3 age', 'input'), '5');
    expect(allByName(d.show(), /^Child \d+ age$/, 'input').map((node) => node.props.value)).toEqual(['12', '21', '5']);

    // Cleared again, the box is empty and that child has no age to save.
    change(byName(d.show(), 'Child 2 age', 'input'), 'abc');
    expect(allByName(d.show(), /^Child \d+ age$/, 'input').map((node) => node.props.value)).toEqual(['12', '', '5']);
    expect((await finishFrom(d, 'about')).details.childAges).toEqual([12, 5]);
  });

  it('CONTROL-AB871AA90852 a goal button adds that goal, shows it as picked, and takes it back off when pressed again', async () => {
    resumeAt('about');
    const d = drive();
    const picked = (tree: ReactNode) => allByName(tree, /./, 'button').filter((node) => String(node.props.className).includes('bg-brand/10')).map((node) => text(node));
    const start = d.show();
    expect(picked(start)).toEqual([]);
    expect(nodes(start).filter((node) => node.type === 'button' && String(node.props.className).includes('rounded-xl border px-3')).map((node) => text(node))).toEqual([
      '🧹Chores & allowance', '📅Shared calendar', '🍽️Meal planning', '🛒Groceries & lists',
      '💵Family budget', '💊Health & medications', '🎒School & homework', '⚽Sports & activities',
    ]);

    await d.press(/Meal planning$/);
    await d.press(/Family budget$/);
    expect(picked(await d.press(/School & homework$/))).toEqual(['🍽️Meal planning', '💵Family budget', '🎒School & homework']);
    expect(picked(await d.press(/Family budget$/))).toEqual(['🍽️Meal planning', '🎒School & homework']);

    expect((await finishFrom(d, 'about')).details.goals).toEqual(['meals', 'school']);
    expect(has(d.show(), t('onboardingCopy.sharedSpaceFocusOther', { count: 2 }))).toBe(true);
  });

  it('CONTROL-C6B06C769F3A the How did you hear about us label wraps the optional referral list, which opens on Select one', () => {
    resumeAt('about');
    const d = drive();
    const { label, control } = labelled(d.show(), 'How did you hear about us?');
    expect(text(label).startsWith('How did you hear about us? (optional)')).toBe(true);
    expect(control.type).toBe('select');
    expect(control.props.value).toBe('');
    const first = nodes(control.props.children as ReactNode).find((node) => node.type === 'option');
    expect(first && [first.props.value, text(first)]).toEqual(['', 'Select one…']);

    change(control, 'blog');
    expect(labelled(d.show(), 'How did you hear about us?').control.props.value).toBe('blog');
  });

  it('CONTROL-50F481A9219E the referral list offers the eight sources and the one picked is saved, where none picked saves none', async () => {
    resumeAt('about');
    const d = drive();
    const select = labelled(d.show(), 'How did you hear about us?').control;
    expect(optionValues(select)).toEqual(['', 'search', 'friend_family', 'social', 'app_store', 'blog', 'ad', 'podcast', 'other']);
    expect(nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node)).slice(1)).toEqual([
      'Search engine (Google, etc.)', 'Friend or family', 'Social media', 'App Store / Play Store', 'Blog or article', 'An ad', 'Podcast', 'Other',
    ]);

    change(select, 'podcast');
    expect(labelled(d.show(), 'How did you hear about us?').control.props.value).toBe('podcast');
    expect((await finishFrom(d, 'about')).details.referralSource).toBe('podcast');

    resetHookSlots(h.hooks);
    api.finalize.mockClear();
    resumeAt('about');
    expect((await finishFrom(drive(), 'about')).details.referralSource).toBeUndefined();
  });
});

describe('step 5, the members', () => {
  const nameBox = (tree: ReactNode) => byPlaceholder(tree, 'Name (e.g. Leo)');
  const emailBox = (tree: ReactNode) => byPlaceholder(tree, 'name@email.com');

  it('CONTROL-91F2FE79D500 Add a person shows the name form again after the invite form was open', async () => {
    resumeAt('members');
    const d = drive();
    const invite = await d.press('Invite by email');
    expect(nodes(invite).filter((node) => node.type === 'input').map((node) => node.props.placeholder)).toEqual(['name@email.com']);

    const person = await d.press('Add a person');
    expect(nodes(person).filter((node) => node.type === 'input').map((node) => node.props.placeholder)).toEqual(['Name (e.g. Leo)']);
    expect(allByName(person, 'Add', 'button')).toHaveLength(1);
    expect(allByName(person, 'Invite', 'button')).toEqual([]);
  });

  it('CONTROL-E392528F586F Invite by email swaps the name form for the email form and says who the invite is to join', async () => {
    resumeAt('members', { familyName: 'Hopper House' });
    const d = drive();
    const person = d.show();
    expect(nodes(person).filter((node) => node.type === 'input').map((node) => node.props.placeholder)).toEqual(['Name (e.g. Leo)']);
    expect(allByName(person, 'Invite', 'button')).toEqual([]);

    const invite = await d.press('Invite by email');
    expect(emailBox(invite).props.type).toBe('email');
    expect(allByName(invite, 'Invite', 'button')).toHaveLength(1);
    expect(allByName(invite, 'Add', 'button')).toEqual([]);
    expect(has(invite, t('onboardingCopy.inviteEmailNotice', { family: 'Hopper House' }))).toBe(true);
  });

  it('CONTROL-5DB92444CB08 the person name field adds the person on Enter, lists them, and empties itself; Enter on a blank name adds nobody', async () => {
    resumeAt('members');
    const d = drive();
    expect(nameBox(d.show()).props.value).toBe('');
    expect(keyDown(nameBox(d.show()), 'Enter')).toHaveBeenCalledTimes(1);
    expect(memberRows(d.show())).toEqual([]);

    change(nameBox(d.show()), '  Leo ');
    expect(nameBox(d.show()).props.value).toBe('  Leo ');
    expect(keyDown(nameBox(d.show()), 'x')).not.toHaveBeenCalled();
    expect(memberRows(d.show())).toEqual([]);
    expect(keyDown(nameBox(d.show()), 'Enter')).toHaveBeenCalledTimes(1);

    const added = d.show();
    expect(memberRows(added)).toEqual([['Leo', 'Child']]);
    expect(nameBox(added).props.value).toBe('');
    expect((await finishFrom(d, 'members')).members).toEqual([expect.objectContaining({ kind: 'local', name: 'Leo', role: 'child' })]);
  });

  it('CONTROL-9CF3B5E0179A the person Role list offers every role a profile without a login can have, the one picked is the one added, and it returns to Child', async () => {
    resumeAt('members');
    const d = drive();
    const role = byName(d.show(), 'Role', 'select');
    expect(role.props.value).toBe('child');
    expect(optionValues(role)).toEqual(['adult', 'teen', 'child', 'caregiver', 'guest']);
    expect(nodes(role.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node))).toEqual(['Adult', 'Teen', 'Child', 'Caregiver', 'Guest']);

    change(role, 'caregiver');
    expect(byName(d.show(), 'Role', 'select').props.value).toBe('caregiver');
    change(nameBox(d.show()), 'Nan');
    const added = await d.press('Add');
    expect(memberRows(added)).toEqual([['Nan', 'Caregiver']]);
    expect(byName(added, 'Role', 'select').props.value).toBe('child');
    expect((await finishFrom(d, 'members')).members).toEqual([expect.objectContaining({ kind: 'local', name: 'Nan', role: 'caregiver' })]);
  });

  it('CONTROL-9E2B6A592002 Add is off until a name is typed, then adds each person with the next colour, and Finish saves them', async () => {
    resumeAt('members');
    const d = drive();
    expect(byName(d.show(), 'Add', 'button').props.disabled).toBe(true);
    change(nameBox(d.show()), '   ');
    expect(byName(d.show(), 'Add', 'button').props.disabled).toBe(true);

    change(nameBox(d.show()), 'Mia');
    expect(byName(d.show(), 'Add', 'button').props.disabled).toBe(false);
    const one = await d.press('Add');
    expect(memberRows(one)).toEqual([['Mia', 'Child']]);
    expect(byName(one, 'Add', 'button').props.disabled).toBe(true);

    change(nameBox(one), 'Theo');
    change(byName(d.show(), 'Role', 'select'), 'teen');
    expect(memberRows(await d.press('Add'))).toEqual([['Mia', 'Child'], ['Theo', 'Teen']]);

    const payload = await finishFrom(d, 'members');
    expect(payload.members).toEqual([
      expect.objectContaining({ kind: 'local', name: 'Mia', role: 'child', color: MEMBER_COLORS[0] }),
      expect.objectContaining({ kind: 'local', name: 'Theo', role: 'teen', color: MEMBER_COLORS[1] }),
    ]);
    expect(has(d.show(), t('onboardingCopy.membersAddedOther', { count: 2 }))).toBe(true);
  });

  it('CONTROL-917AB1A07577 the invite email field adds the invite on Enter with the address tidied, lists it, and empties itself; Enter on a bad address adds nothing', async () => {
    resumeAt('members');
    const d = drive();
    await d.press('Invite by email');
    change(emailBox(d.show()), 'grandma@');
    expect(emailBox(d.show()).props.value).toBe('grandma@');
    expect(keyDown(emailBox(d.show()), 'Enter')).toHaveBeenCalledTimes(1);
    expect(memberRows(d.show())).toEqual([]);

    change(emailBox(d.show()), '  Grandma@Example.COM ');
    expect(keyDown(emailBox(d.show()), 'x')).not.toHaveBeenCalled();
    expect(memberRows(d.show())).toEqual([]);
    expect(keyDown(emailBox(d.show()), 'Enter')).toHaveBeenCalledTimes(1);

    const added = d.show();
    expect(memberRows(added)).toEqual([['grandma@example.com', 'Invite · Adult']]);
    expect(emailBox(added).props.value).toBe('');
    expect((await finishFrom(d, 'members')).members).toEqual([expect.objectContaining({ kind: 'invite', email: 'grandma@example.com', role: 'adult' })]);
  });

  it('CONTROL-87F0F4333C09 the invite Role list offers the roles that can sign in by email, the one picked is the one invited, and it returns to Adult', async () => {
    resumeAt('members');
    const d = drive();
    const role = byName(await d.press('Invite by email'), 'Role', 'select');
    expect(role.props.value).toBe('adult');
    expect(optionValues(role)).toEqual(['adult', 'teen', 'caregiver', 'guest']);

    change(role, 'guest');
    expect(byName(d.show(), 'Role', 'select').props.value).toBe('guest');
    change(emailBox(d.show()), 'sitter@example.com');
    const added = await d.press('Invite');
    expect(memberRows(added)).toEqual([['sitter@example.com', 'Invite · Guest']]);
    expect(byName(added, 'Role', 'select').props.value).toBe('adult');
    expect((await finishFrom(d, 'members')).members).toEqual([expect.objectContaining({ kind: 'invite', email: 'sitter@example.com', role: 'guest' })]);
  });

  it('CONTROL-56657E612FCE Invite is off until the address looks like an email, then queues the invite, and Finish saves it', async () => {
    resumeAt('members');
    const d = drive();
    expect(byName(await d.press('Invite by email'), 'Invite', 'button').props.disabled).toBe(true);
    change(emailBox(d.show()), 'not-an-email');
    expect(byName(d.show(), 'Invite', 'button').props.disabled).toBe(true);

    change(emailBox(d.show()), 'uncle@example.com');
    expect(byName(d.show(), 'Invite', 'button').props.disabled).toBe(false);
    const one = await d.press('Invite');
    expect(memberRows(one)).toEqual([['uncle@example.com', 'Invite · Adult']]);
    expect(byName(one, 'Invite', 'button').props.disabled).toBe(true);

    change(emailBox(one), 'aunt@example.com');
    expect(memberRows(await d.press('Invite'))).toEqual([['uncle@example.com', 'Invite · Adult'], ['aunt@example.com', 'Invite · Adult']]);

    const payload = await finishFrom(d, 'members');
    expect(payload.members.map((member) => [member.kind, member.kind === 'invite' ? member.email : member.name, member.role])).toEqual([
      ['invite', 'uncle@example.com', 'adult'], ['invite', 'aunt@example.com', 'adult'],
    ]);
  });

  it('CONTROL-384022FB2DEB a member’s remove button takes that member, and only that member, off the list and out of what Finish saves', async () => {
    resumeAt('members');
    const d = drive();
    change(nameBox(d.show()), 'Leo');
    await d.press('Add');
    change(nameBox(d.show()), 'Mia');
    await d.press('Add');
    change(nameBox(d.show()), 'Theo');
    const three = await d.press('Add');
    expect(memberRows(three)).toEqual([['Leo', 'Child'], ['Mia', 'Child'], ['Theo', 'Child']]);
    const removes = allByName(three, 'Remove', 'button');
    expect(removes).toHaveLength(3);

    await click(removes[1]);
    const two = d.show();
    expect(memberRows(two)).toEqual([['Leo', 'Child'], ['Theo', 'Child']]);
    await click(allByName(two, 'Remove', 'button')[0]);
    const one = d.show();
    expect(memberRows(one)).toEqual([['Theo', 'Child']]);
    expect(allByName(one, 'Remove', 'button')).toHaveLength(1);

    expect((await finishFrom(d, 'members')).members.map((member) => member.kind === 'local' && member.name)).toEqual(['Theo']);
    expect(has(d.show(), t('onboardingCopy.membersAddedOne', { count: 1 }))).toBe(true);
  });
});

describe('step 6, the PIN', () => {
  const pinBox = (tree: ReactNode) => labelled(tree, 'Create a 4-digit PIN').control;
  const confirmBox = (tree: ReactNode) => labelled(tree, 'Confirm PIN').control;

  it('CONTROL-6F54206C3704 the Create a 4-digit PIN label wraps the hidden numeric PIN field', () => {
    resumeAt('pin');
    const d = drive();
    const { label, control } = labelled(d.show(), 'Create a 4-digit PIN');
    expect(text(label)).toBe('Create a 4-digit PIN');
    expect(control.type).toBe('input');
    expect(control.props).toMatchObject({ value: '', type: 'password', inputMode: 'numeric' });
    expect(control).not.toBe(confirmBox(d.show()));

    change(control, '4826');
    expect(pinBox(d.show()).props.value).toBe('4826');
    expect(confirmBox(d.show()).props.value).toBe('');
  });

  it('CONTROL-BA38E096D9C0 the PIN field keeps four digits and nothing else, warns about an easy one, and a confirmed PIN is saved', async () => {
    resumeAt('pin');
    const d = drive();
    const weak = t('onboardingWizard.thatPinIsEasyToGuess');
    change(pinBox(d.show()), '12ab345');
    expect(pinBox(d.show()).props.value).toBe('1234');
    expect(has(d.show(), weak)).toBe(true);
    // Typed but not yet confirmed: Finish waits.
    expect(byName(d.show(), 'Finish setup', 'button').props.disabled).toBe(true);

    change(pinBox(d.show()), '4826');
    expect(has(d.show(), weak)).toBe(false);
    change(confirmBox(d.show()), '4826');
    expect(byName(d.show(), 'Finish setup', 'button').props.disabled).toBe(false);
    expect((await finishFrom(d, 'pin')).appearance.pin).toBe('4826');
  });

  it('skipping with a valid, matching PIN typed in both fields sends no PIN: only Finish sets one', async () => {
    resumeAt('pin');
    const d = drive();
    change(pinBox(d.show()), '4826');
    change(confirmBox(d.show()), '4826');
    // Finish would save this PIN; the person presses Skip instead.
    expect(byName(d.show(), 'Finish setup', 'button').props.disabled).toBe(false);
    const done = await d.press(SKIP_PIN);
    expect(api.finalize).toHaveBeenCalledTimes(1);
    const payload = api.finalize.mock.calls[0][0] as FinalizePayload;
    expect(payload.appearance.pin).toBeUndefined();
    expect(heading(done)).toBe(t('onboardingCopy.allSet', { name: 'Ada' }));
  });

  it('CONTROL-34BB55BEA75F the eye button shows both PIN fields as text and hides them again, and is named for what it will do', async () => {
    resumeAt('pin');
    const d = drive();
    change(pinBox(d.show()), '4826');
    change(confirmBox(d.show()), '4826');
    const hidden = d.show();
    expect([pinBox(hidden).props.type, confirmBox(hidden).props.type]).toEqual(['password', 'password']);
    expect(allByName(hidden, 'Hide PIN', 'button')).toEqual([]);
    expect(byName(hidden, 'Show PIN', 'button').props.type).toBe('button');

    const shown = await d.press('Show PIN');
    expect([pinBox(shown).props.type, confirmBox(shown).props.type]).toEqual(['text', 'text']);
    expect([pinBox(shown).props.value, confirmBox(shown).props.value]).toEqual(['4826', '4826']);
    expect(allByName(shown, 'Show PIN', 'button')).toEqual([]);

    const again = await d.press('Hide PIN');
    expect([pinBox(again).props.type, confirmBox(again).props.type]).toEqual(['password', 'password']);
    expect(allByName(again, 'Show PIN', 'button')).toHaveLength(1);
  });

  it('CONTROL-9B6B5993E7EA the Confirm PIN label wraps the second hidden numeric field', () => {
    resumeAt('pin');
    const d = drive();
    const { label, control } = labelled(d.show(), 'Confirm PIN');
    expect(text(label)).toBe('Confirm PIN');
    expect(control.type).toBe('input');
    expect(control.props).toMatchObject({ value: '', type: 'password', inputMode: 'numeric' });

    change(control, '7391');
    expect(confirmBox(d.show()).props.value).toBe('7391');
    expect(pinBox(d.show()).props.value).toBe('');
  });

  it('CONTROL-E1FD68549876 the Confirm PIN field keeps four digits, says when the two PINs differ, and only a match lets Finish save the PIN', async () => {
    resumeAt('pin');
    const d = drive();
    const mismatch = t('onboardingWizard.pinsDontMatch');
    change(pinBox(d.show()), '4826');
    change(confirmBox(d.show()), '48x2');
    expect(confirmBox(d.show()).props.value).toBe('482');
    expect(has(d.show(), mismatch)).toBe(false);
    expect(byName(d.show(), 'Finish setup', 'button').props.disabled).toBe(true);

    change(confirmBox(d.show()), '48279');
    const wrong = d.show();
    expect(confirmBox(wrong).props.value).toBe('4827');
    expect(has(wrong, mismatch)).toBe(true);
    expect(byName(wrong, 'Finish setup', 'button').props.disabled).toBe(true);
    await click(byName(wrong, 'Finish setup', 'button'));
    expect(api.finalize).not.toHaveBeenCalled();

    change(confirmBox(d.show()), '4826');
    expect(has(d.show(), mismatch)).toBe(false);
    expect((await finishFrom(d, 'pin')).appearance.pin).toBe('4826');
  });
});

describe('the celebration screen', () => {
  it('CONTROL-07190BBBB946 the done panel greets the member by first name and sums up the family, the people added and the brief the server built', async () => {
    resumeAt('members', { name: 'Grace Hopper', familyName: 'Hopper House', goals: ['meals'] });
    const d = drive();
    change(byPlaceholder(d.show(), 'Name (e.g. Leo)'), 'Leo');
    await d.press('Add');
    api.finalize.mockResolvedValueOnce({ ok: true, data: { familyId: 'family-1', brief: BRIEF, unsentInvites: [] } });
    await finishFrom(d, 'members');

    const done = d.show();
    expect(heading(done)).toBe(t('onboardingCopy.allSet', { name: 'Grace' }));
    expect(has(done, t('onboardingCopy.familyReady', { family: 'Hopper House' }))).toBe(true);
    expect(has(done, t('onboardingCopy.sharedSpaceFocusOne', { count: 1 }))).toBe(true);
    expect(has(done, t('onboardingCopy.membersAddedOne', { count: 1 }))).toBe(true);
    expect(has(done, 'One thing on today and a clear evening')).toBe(true);
    expect(has(done, 'about 25 min planning, estimated')).toBe(true);
    expect(has(done, '1 today')).toBe(true);
    // The step frame is gone: no progress bar, no footer.
    expect(nodes(done).filter((node) => node.props.role === 'progressbar')).toEqual([]);
    expect(allByName(done, /^(Back|Continue|Finish setup)$/, 'button')).toEqual([]);
    // The one next step points at the day the brief found something in.
    expect(has(done, 'See today, in order')).toBe(true);
  });

  it('CONTROL-050305A2B84D Review selected plan opens billing for the plan that was under review', async () => {
    resumeAt('pin');
    const d = drive({ reviewPlan: 'plus_annual' });
    await finishFrom(d, 'pin');
    expect(api.push).not.toHaveBeenCalled();

    await d.press('Review selected plan');
    expect(api.push.mock.calls).toEqual([['/dashboard/billing?view=manage&reviewPlan=plus_annual']]);
    expect(api.refresh).toHaveBeenCalledTimes(1);
  });

  it('Review selected plan is not offered when no plan is under review', async () => {
    resumeAt('pin');
    const d = drive();
    await finishFrom(d, 'pin');
    expect(allByName(d.show(), 'Review selected plan', 'button')).toEqual([]);
    expect(allByName(d.show(), 'Start exploring', 'button')).toHaveLength(1);
  });

  it('CONTROL-09B61547C846 Start exploring opens the dashboard, with or without a plan under review', async () => {
    resumeAt('pin');
    const d = drive({ reviewPlan: 'basic_monthly' });
    await finishFrom(d, 'pin');
    expect(api.push).not.toHaveBeenCalled();

    await d.press('Start exploring');
    expect(api.push.mock.calls).toEqual([['/dashboard']]);
    expect(api.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-8C39C09F9DA7 the kid login link names the children and teens added without an email and goes to family access; with none it is absent', async () => {
    resumeAt('members');
    const d = drive();
    const addPerson = async (name: string, role: string) => {
      change(byPlaceholder(d.show(), 'Name (e.g. Leo)'), name);
      change(byName(d.show(), 'Role', 'select'), role);
      await d.press('Add');
    };
    await addPerson('Leo Lovelace', 'child');
    await addPerson('Nan', 'caregiver');
    await addPerson('Mia', 'teen');
    await finishFrom(d, 'members');
    const withKids = links(d.show()).filter((node) => node.props.href === '/dashboard/family-access');
    expect(withKids.map((node) => text(node).trim())).toEqual([t('onboardingCopy.kidLogin', { names: 'Leo and Mia' })]);

    resetHookSlots(h.hooks);
    api.finalize.mockClear();
    resumeAt('members');
    const adultsOnly = drive();
    change(byPlaceholder(adultsOnly.show(), 'Name (e.g. Leo)'), 'Nan');
    change(byName(adultsOnly.show(), 'Role', 'select'), 'caregiver');
    await adultsOnly.press('Add');
    await finishFrom(adultsOnly, 'members');
    expect(heading(adultsOnly.show())).toBe(t('onboardingCopy.allSet', { name: 'Ada' }));
    expect(links(adultsOnly.show()).map((node) => node.props.href)).not.toContain('/dashboard/family-access');
  });
});
