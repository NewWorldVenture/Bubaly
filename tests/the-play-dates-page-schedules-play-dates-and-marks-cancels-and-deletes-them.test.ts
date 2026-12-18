// components/family/play-dates-view.tsx — the Play Dates page. It lists the
// family's play dates as Upcoming and Past cards, lets a member schedule one in
// a dialog, move one along (planned → confirmed → completed), call one off and
// delete it, and offers a retry when the list cannot be read.
//
// The real PlayDatesView, rendered with tests/helpers/module-harness.tsx. The
// real server actions run behind it against an in-memory database, so each
// control is checked by what it saved AND by what the screen then shows. Who
// may do what is covered in
// tests/a-play-date-is-arranged-by-the-household-and-called-off-by-its-author.test.ts.
//
// Every date here is built from LOCAL parts: the page reads a datetime-local
// field in the browser's zone and prints it in the same zone, so the sentence
// on the card is the same in UTC, Los Angeles and Tokyo.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const session = vi.hoisted(() => ({ role: 'parent', userId: 'user-parent', gate: null as Promise<void> | null }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// English unless a test reads the page in another language (`lang.code`).
const lang = vi.hoisted(() => ({ code: null as string | null }));
vi.mock('@/components/i18n/locale-provider', async () => {
  const base = (await import('./helpers/module-harness')).localeProviderModule(h);
  const { getMessages } = await import('@/lib/i18n/messages');
  const { translate: tr } = await import('@/lib/i18n/translate');
  const english = base.useTranslations();
  return {
    ...base,
    useTranslations: () => (key: string, params?: Record<string, string | number>) =>
      lang.code ? tr(getMessages(lang.code as never), key, params) : english(key, params),
  };
});
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
// The REAL ErrorState, so its own "Try again" button is the one pressed.
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await import('@/components/ui/states-client')).ErrorState,
}));
// The server side of the actions: the session and the database.
vi.mock('next/cache', () => ({ revalidatePath() {} }));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => h.db }));
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => {
    if (session.gate) await session.gate;
    return {
      user: { id: session.userId, email: null }, memberships: [],
      active: { familyId: h.app.familyId, role: session.role, member: { id: `member-${session.role}` }, family: { id: h.app.familyId, timezone: 'UTC' } },
    };
  },
}));
vi.mock('@/lib/i18n/server', async () => {
  const messages = await import('@/lib/i18n/messages');
  const { translate: tr } = await import('@/lib/i18n/translate');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => tr(messages.SOURCE_MESSAGES, key, params) };
});

const { PlayDatesView } = await import('@/components/family/play-dates-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const SCHEDULE_PLAY_DATE = 'Schedule play date';
const NOT_SAVED = t('errors.thatChangeWasNotSaved');
const GUEST_REFUSED = 'Guests can view this, but not change it.';

let db: InMemorySupabase;
let asked: string[];
let answer: boolean;

const local = (month: number, day: number, hour: number, minute: number) => new Date(2026, month - 1, day, hour, minute).toISOString();
const UPCOMING = local(11, 7, 15, 0);
const PAST = local(9, 5, 10, 30);

const playDate = (id: string, over: Record<string, unknown> = {}) => ({
  id, family_id: h.app.familyId, member_id: null, title: `Play date ${id}`, with_kids: null, location: null, place_id: null,
  starts_at: UPCOMING, ends_at: null, status: 'planned', contact_name: null, contact_phone: null, notes: null, created_by: 'user-parent',
  created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-01T00:00:00.000Z', ...over,
});

const screen = () => render(h.hooks, createElement(PlayDatesView));
/** What the page says, with the narrow spaces Intl puts before AM/PM flattened. */
const shown = (tree: ReactNode) => text(tree).replace(/\s+/g, ' ');
const saved = () => db.table('play_dates');
const row = (id: string) => saved().find((r) => r.id === id);

function dialogs(tree: ReactNode): Node[] {
  return nodes(tree).filter((node) => node.props.role === 'dialog');
}
function dialog(tree: ReactNode): Node {
  const open = dialogs(tree);
  expect(open).toHaveLength(1);
  return open[0];
}
/** The one card showing this title. */
function card(tree: ReactNode, title: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className ?? '').startsWith('group ') && text(node).includes(title));
  expect(cards).toHaveLength(1);
  return cards[0];
}
/** The control inside the <label> that reads exactly `label`, in the open dialog. */
function field(tree: ReactNode, label: string): Node {
  const labels = nodes(dialog(tree)).filter((node) => node.type === 'label' && [node.props.children].flat()[0] === label);
  expect(labels).toHaveLength(1);
  const control = nodes([labels[0].props.children].flat()[1] as ReactNode)[0];
  expect(['input', 'select', 'textarea']).toContain(control.type);
  // The label points at its control (the Field hands it the id).
  expect(control.props.id).toBe('field');
  return control;
}
/** Type into (or pick from) the field under `label`, as the reader would. */
function type(label: string, value: string): void {
  change(field(screen(), label), value);
  expect(field(screen(), label).props.value).toBe(value);
}
async function openDialog(): Promise<void> {
  await click(byName(screen(), SCHEDULE_PLAY_DATE, 'button'));
  expect(dialog(screen()).props['aria-label']).toBe(SCHEDULE_PLAY_DATE);
}
/** The dialog's own submit button, which must sit inside its form. */
function scheduleButton(tree: ReactNode): Node {
  const button = byName(dialog(tree), 'Schedule', 'button');
  expect(button.props.type).toBe('submit');
  expect(nodes(form(tree))).toContain(button);
  return button;
}
/** Open the dialog and give it the two things it requires. */
async function openWithTitleAndTime(): Promise<void> {
  await openDialog();
  type('Title', 'Baseline title');
  type('When', '2026-11-21T11:15');
}
async function pressSchedule(): Promise<void> {
  const tree = screen();
  expect(scheduleButton(tree).props.disabled).toBe(false);
  await submit(form(tree));
}

function as(role: string) {
  session.role = role;
  session.userId = `user-${role}`;
  (h.app as unknown as { role: string }).role = role;
  h.app.userId = `user-${role}`;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T12:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  asked = []; answer = true; session.gate = null;
  vi.stubGlobal('confirm', (message: string) => { asked.push(message); return answer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  h.app.members = [
    { id: 'member-ada', family_id: h.app.familyId, display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null },
    { id: 'member-mina', family_id: h.app.familyId, display_name: 'Mina', role: 'child', is_active: true, color: null, birthday: null },
  ];
  db.seed('family_members', h.app.members.map((member) => ({ ...member, user_id: `user-of-${String(member.id)}` })));
  as('parent');
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the list of play dates', () => {
  it('shows what is coming up before what is past, each with its time, place, friends, notes and status', () => {
    db.seed('play_dates', [
      playDate('pd-old', { title: 'Museum trip', starts_at: PAST, status: 'completed' }),
      playDate('pd-new', { title: 'Park after school', with_kids: 'Emma', location: 'Riverside Park', notes: 'Bring a ball', member_id: 'member-mina' }),
    ]);
    const tree = screen();
    const words = shown(tree);
    expect(at(words, 'Upcoming')).toBeLessThan(at(words, 'Park after school'));
    expect(at(words, 'Park after school')).toBeLessThan(at(words, 'Past'));
    expect(at(words, 'Past')).toBeLessThan(at(words, 'Museum trip'));
    const upcoming = shown(card(tree, 'Park after school'));
    expect(upcoming).toContain('Sat, Nov 7, 3:00 PM');
    expect(upcoming).toContain('Riverside Park');
    expect(upcoming).toContain('Emma');
    expect(upcoming).toContain('Bring a ball');
    expect(upcoming).toContain('Mina');
    expect(upcoming).toContain('Planned');
    const past = shown(card(tree, 'Museum trip'));
    expect(past).toContain('Sat, Sep 5, 10:30 AM');
    expect(past).toContain('Completed');
  });

  it('the contact link on a card dials the contact phone and is named after the contact', () => {
    db.seed('play_dates', [
      playDate('pd-named', { title: 'With a name', contact_name: 'Sam Rivera', contact_phone: '555-0100' }),
      playDate('pd-bare', { title: 'Number only', contact_phone: '555-0199' }),
      playDate('pd-none', { title: 'No contact' }),
    ]);
    const tree = screen();
    const named = nodes(card(tree, 'With a name')).filter((node) => node.type === 'a');
    expect(named).toHaveLength(1);
    expect(named[0].props.href).toBe('tel:555-0100');
    expect(text(named[0]).trim()).toBe('Sam Rivera');
    const bare = nodes(card(tree, 'Number only')).filter((node) => node.type === 'a');
    expect(bare).toHaveLength(1);
    expect(bare[0].props.href).toBe('tel:555-0199');
    expect(text(bare[0]).trim()).toBe('555-0199');
    expect(nodes(card(tree, 'No contact')).filter((node) => node.type === 'a')).toHaveLength(0);
  });

  it('the Try again button on a failed read reads the family\'s play dates again and shows them', async () => {
    db.seed('play_dates', [playDate('pd-1', { title: 'Park after school' }), playDate('pd-x', { title: 'Someone else\'s', family_id: 'another-family' })]);
    h.rows.play_dates = [];
    h.readErrors.play_dates = 'network down';
    let tree = screen();
    const alert = shown(tree);
    expect(alert).toContain('Could not load play dates. Refresh and try again.');
    expect(alert).not.toContain('No play dates yet');
    expect(alert).not.toContain('Park after school');
    await click(byName(tree, 'Try again', 'button'));
    expect(h.refreshes).toEqual(['play_dates']);
    tree = screen();
    expect(shown(tree)).not.toContain('Could not load play dates');
    expect(shown(card(tree, 'Park after school'))).toContain('Sat, Nov 7, 3:00 PM');
    expect(shown(tree)).not.toContain('Someone else\'s');
  });
});

describe('moving a play date along, calling it off and deleting it', () => {
  it('the Mark button moves a planned play date to confirmed, then to completed, and the card follows', async () => {
    db.seed('play_dates', [playDate('pd-1', { title: 'Park after school' })]);
    let tree = screen();
    await click(byName(card(tree, 'Park after school'), 'Mark confirmed', 'button'));
    expect(row('pd-1')?.status).toBe('confirmed');
    expect(h.toasts.success).toEqual(['Updated']);
    tree = screen();
    expect(shown(card(tree, 'Park after school'))).toContain('Confirmed');
    expect(allByName(tree, 'Mark confirmed')).toHaveLength(0);
    await click(byName(card(tree, 'Park after school'), 'Mark completed', 'button'));
    expect(row('pd-1')?.status).toBe('completed');
    tree = screen();
    const words = shown(tree);
    // A finished play date is no longer coming up.
    expect(at(words, 'Past')).toBeLessThan(at(words, 'Park after school'));
    expect(words).toContain('Nothing coming up');
    expect(shown(card(tree, 'Park after school'))).toContain('Completed');
    expect(allByName(tree, /^Mark /)).toHaveLength(0);
    expect(h.toasts.error).toEqual([]);
  });

  it('the Mark button reads whole in each language, not an English status tacked on', async () => {
    db.seed('play_dates', [playDate('pd-1', { title: 'Park after school' }), playDate('pd-2', { title: 'Zoo trip', status: 'confirmed' })]);
    lang.code = 'de-DE';
    try {
      const tree = screen();
      byName(card(tree, 'Park after school'), 'Als bestätigt markieren', 'button');
      byName(card(tree, 'Zoo trip'), 'Als erledigt markieren', 'button');
      expect(allByName(tree, /confirmed|completed/)).toHaveLength(0);
    } finally {
      lang.code = null;
    }
  });

  it('the Mark button says the change was not saved when the play date is gone, and does not say Updated', async () => {
    db.seed('play_dates', [playDate('pd-1', { title: 'Park after school' })]);
    const tree = screen();
    db.table('play_dates').splice(0, 1);
    await click(byName(card(tree, 'Park after school'), 'Mark confirmed', 'button'));
    expect(h.toasts.error).toEqual([NOT_SAVED]);
    expect(h.toasts.success).toEqual([]);
  });

  it('the Cancel button on a card calls the play date off and moves it to Past as Cancelled', async () => {
    db.seed('play_dates', [playDate('pd-1', { title: 'Park after school' }), playDate('pd-2', { title: 'Pool party', starts_at: local(11, 8, 13, 0) })]);
    let tree = screen();
    await click(byName(card(tree, 'Pool party'), 'Cancel', 'button'));
    expect(row('pd-2')?.status).toBe('cancelled');
    expect(row('pd-1')?.status).toBe('planned');
    expect(h.toasts.success).toEqual(['Updated']);
    tree = screen();
    const words = shown(tree);
    expect(at(words, 'Park after school')).toBeLessThan(at(words, 'Past'));
    expect(at(words, 'Past')).toBeLessThan(at(words, 'Pool party'));
    const called = card(tree, 'Pool party');
    expect(shown(called)).toContain('Cancelled');
    // Nothing more to move along or call off on it; the other card keeps both.
    expect(allByName(called, 'Cancel')).toHaveLength(0);
    expect(allByName(called, /^Mark /)).toHaveLength(0);
    expect(allByName(card(tree, 'Park after school'), 'Cancel')).toHaveLength(1);
  });

  it('the Cancel button on a card shows the refusal when the server will not call it off', async () => {
    db.seed('play_dates', [playDate('pd-1', { title: 'Park after school' })]);
    const tree = screen();
    session.role = 'guest';
    await click(byName(card(tree, 'Park after school'), 'Cancel', 'button'));
    expect(h.toasts.error).toEqual([GUEST_REFUSED]);
    expect(h.toasts.success).toEqual([]);
    expect(row('pd-1')?.status).toBe('planned');
    expect(shown(card(screen(), 'Park after school'))).toContain('Planned');
  });

  it('the Delete button asks first, keeps the play date on No, and removes it from the list on Yes', async () => {
    db.seed('play_dates', [playDate('pd-1', { title: 'Park after school' }), playDate('pd-2', { title: 'Pool party' })]);
    let tree = screen();
    const bin = byName(card(tree, 'Pool party'), 'Delete', 'button');
    answer = false;
    await click(bin);
    expect(asked).toEqual(['Delete this play date?']);
    expect(saved()).toHaveLength(2);
    expect(h.toasts.success).toEqual([]);
    expect(shown(screen())).toContain('Pool party');

    answer = true;
    await click(bin);
    expect(asked).toHaveLength(2);
    expect(saved().map((r) => r.id)).toEqual(['pd-1']);
    expect(h.toasts.success).toEqual(['Deleted']);
    tree = screen();
    expect(shown(tree)).not.toContain('Pool party');
    expect(shown(tree)).toContain('Park after school');
  });

  it('the Delete button says the change was not saved when the server refuses, and keeps the card', async () => {
    db.seed('play_dates', [playDate('pd-1', { title: 'Park after school' })]);
    const tree = screen();
    session.role = 'guest';
    await click(byName(card(tree, 'Park after school'), 'Delete', 'button'));
    expect(h.toasts.error).toEqual([GUEST_REFUSED]);
    expect(h.toasts.success).toEqual([]);
    expect(saved()).toHaveLength(1);
    expect(shown(screen())).toContain('Park after school');
  });
});

describe('opening and closing the schedule dialog', () => {
  it('the Schedule play date button in the header opens the dialog', async () => {
    db.seed('play_dates', [playDate('pd-1')]);
    let tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    const buttons = allByName(tree, SCHEDULE_PLAY_DATE, 'button');
    expect(buttons).toHaveLength(1);
    expect(nodes(nodes(tree).filter((node) => node.type === 'header')[0])).toContain(buttons[0]);
    await click(buttons[0]);
    tree = screen();
    expect(dialog(tree).props['aria-label']).toBe(SCHEDULE_PLAY_DATE);
    expect(field(tree, 'Title').props.value).toBe('');
  });

  it('the Schedule play date button in the empty state opens the dialog', async () => {
    let tree = screen();
    expect(shown(tree)).toContain('No play dates yet');
    const buttons = allByName(tree, SCHEDULE_PLAY_DATE, 'button');
    expect(buttons).toHaveLength(2);
    const header = nodes(nodes(tree).filter((node) => node.type === 'header')[0]);
    expect(header).toContain(buttons[0]);
    expect(header).not.toContain(buttons[1]);
    await click(buttons[1]);
    tree = screen();
    expect(dialog(tree).props['aria-label']).toBe(SCHEDULE_PLAY_DATE);
  });

  it('closing the dialog itself (Escape, the X, the backdrop) takes it away and saves nothing', async () => {
    await openWithTitleAndTime();
    (dialog(screen()).props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(saved()).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('the Cancel button in the dialog is not a submit, closes the dialog and saves nothing', async () => {
    await openWithTitleAndTime();
    const cancel = byName(dialog(screen()), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(saved()).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });
});

describe('scheduling a play date', () => {
  it('the form saves the play date for the signed-in member, says so, closes and lists it', async () => {
    await openWithTitleAndTime();
    await pressSchedule();
    expect(saved()).toHaveLength(1);
    expect(saved()[0]).toMatchObject({
      family_id: h.app.familyId, created_by: 'user-parent', title: 'Baseline title', starts_at: local(11, 21, 11, 15),
      member_id: null, with_kids: null, location: null, contact_name: null, contact_phone: null, notes: null,
    });
    expect(h.toasts.success).toEqual(['Play date scheduled']);
    expect(h.toasts.error).toEqual([]);
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(shown(card(tree, 'Baseline title'))).toContain('Sat, Nov 21, 11:15 AM');
    expect(shown(tree)).not.toContain('No play dates yet');
  });

  it('the Title field is required, focused first, and its trimmed text becomes the play date\'s title', async () => {
    await openWithTitleAndTime();
    const title = field(screen(), 'Title');
    expect(title.type).toBe('input');
    expect(title.props.required).toBe(true);
    expect(title.props.autoFocus).toBe(true);
    type('Title', '  Sleepover at Noor\'s  ');
    await pressSchedule();
    expect(saved()[0].title).toBe('Sleepover at Noor\'s');
    expect(text(card(screen(), 'Sleepover at Noor\'s'))).toContain('Sleepover at Noor\'s');
  });

  it('the Child select offers every family member and saves the one picked, whose name shows on the card', async () => {
    await openWithTitleAndTime();
    const child = field(screen(), 'Child');
    expect(child.type).toBe('select');
    expect(child.props.value).toBe('');
    const options = nodes(child.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((option) => [option.props.value, text(option)])).toEqual([['', '—'], ['member-ada', 'Ada'], ['member-mina', 'Mina']]);
    type('Child', 'member-mina');
    await pressSchedule();
    expect(saved()[0].member_id).toBe('member-mina');
    const added = shown(card(screen(), 'Baseline title'));
    expect(added).toContain('Mina');
    expect(added).not.toContain('Ada');
  });

  it('the When field is a required date-and-time whose value is the time saved and the time shown', async () => {
    await openWithTitleAndTime();
    const when = field(screen(), 'When');
    expect(when.props.type).toBe('datetime-local');
    expect(when.props.required).toBe(true);
    type('When', '2026-12-05T16:40');
    await pressSchedule();
    expect(saved()[0].starts_at).toBe(local(12, 5, 16, 40));
    expect(shown(card(screen(), 'Baseline title'))).toContain('Sat, Dec 5, 4:40 PM');
  });

  it('the With field saves the friends coming, and the card names them', async () => {
    await openWithTitleAndTime();
    expect(field(screen(), 'With').type).toBe('input');
    type('With', ' Noor & Kofi ');
    await pressSchedule();
    expect(saved()[0].with_kids).toBe('Noor & Kofi');
    expect(shown(card(screen(), 'Baseline title'))).toContain('Noor & Kofi');
  });

  it('the Location field saves where it is, and the card shows it', async () => {
    await openWithTitleAndTime();
    expect(field(screen(), 'Location').type).toBe('input');
    type('Location', ' Harbour playground ');
    await pressSchedule();
    expect(saved()[0].location).toBe('Harbour playground');
    expect(shown(card(screen(), 'Baseline title'))).toContain('Harbour playground');
  });

  it('the Contact name field saves the other parent\'s name, which names the phone link on the card', async () => {
    await openWithTitleAndTime();
    expect(field(screen(), 'Contact name').type).toBe('input');
    type('Contact name', ' Priya Nair ');
    type('Contact phone', '555-0142');
    await pressSchedule();
    expect(saved()[0].contact_name).toBe('Priya Nair');
    const links = nodes(card(screen(), 'Baseline title')).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    expect(text(links[0]).trim()).toBe('Priya Nair');
  });

  it('the Contact phone field saves the number, and the card links to it', async () => {
    await openWithTitleAndTime();
    expect(field(screen(), 'Contact phone').type).toBe('input');
    type('Contact phone', ' +44 20 7946 0958 ');
    await pressSchedule();
    expect(saved()[0].contact_phone).toBe('+44 20 7946 0958');
    const links = nodes(card(screen(), 'Baseline title')).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    expect(links[0].props.href).toBe('tel:+44 20 7946 0958');
    expect(text(links[0]).trim()).toBe('+44 20 7946 0958');
  });

  it('the Notes box saves the note, and the card shows it', async () => {
    await openWithTitleAndTime();
    expect(field(screen(), 'Notes').type).toBe('textarea');
    type('Notes', ' Nut allergy: no peanut snacks ');
    await pressSchedule();
    expect(saved()[0].notes).toBe('Nut allergy: no peanut snacks');
    expect(shown(card(screen(), 'Baseline title'))).toContain('Nut allergy: no peanut snacks');
  });

  it('the Schedule button is the form\'s submit and stays disabled until there is a title and a time', async () => {
    await openDialog();
    expect(scheduleButton(screen()).props.disabled).toBe(true);
    type('Title', '   ');
    type('When', '2026-11-21T11:15');
    expect(scheduleButton(screen()).props.disabled).toBe(true);
    // Enter in a field still reaches the handler: it asks for what is missing.
    await submit(form(screen()));
    expect(h.toasts.error).toEqual(['Add a title and date/time']);
    expect(saved()).toEqual([]);
    expect(dialogs(screen())).toHaveLength(1);
    type('Title', 'Park after school');
    type('When', '');
    expect(scheduleButton(screen()).props.disabled).toBe(true);
    type('When', '2026-11-21T11:15');
    expect(scheduleButton(screen()).props.disabled).toBe(false);
  });

  it('the Schedule button shows it is saving and cannot be pressed twice while the save is in flight', async () => {
    await openWithTitleAndTime();
    let release = () => {};
    session.gate = new Promise<void>((resolve) => { release = resolve; });
    const tree = screen();
    expect(scheduleButton(tree).props['data-loading']).toBe(false);
    const saving = submit(form(tree));
    await settle();
    const busy = scheduleButton(screen());
    expect(busy.props['data-loading']).toBe(true);
    expect(busy.props.disabled).toBe(true);
    expect(saved()).toEqual([]);
    release();
    await saving;
    expect(saved()).toHaveLength(1);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('the form shows the server\'s refusal, keeps the dialog open with what was typed, and saves nothing', async () => {
    await openWithTitleAndTime();
    type('Notes', 'Typed before the refusal');
    session.role = 'guest';
    await pressSchedule();
    expect(h.toasts.error).toEqual([GUEST_REFUSED]);
    expect(h.toasts.success).toEqual([]);
    expect(saved()).toEqual([]);
    const tree = screen();
    expect(field(tree, 'Title').props.value).toBe('Baseline title');
    expect(field(tree, 'Notes').props.value).toBe('Typed before the refusal');
    // Not stuck saving: it can be sent again.
    expect(scheduleButton(tree).props.disabled).toBe(false);
    expect(scheduleButton(tree).props['data-loading']).toBe(false);
  });
});
