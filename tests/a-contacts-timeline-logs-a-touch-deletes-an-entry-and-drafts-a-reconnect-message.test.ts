// components/modules/contact-timeline-module.tsx — one contact's relationship
// timeline (/dashboard/contacts/[id]). A member opens the composer and logs a
// visit, call, message, gift, favor or note; deletes an entry they logged; and
// asks for an AI-drafted reconnect message in one of three tones, which they
// can copy or regenerate. Every control is driven here the way a user would
// drive it, and the outcome is read from the server action's arguments and
// from the screen.
//
// The REAL ContactTimelineModule (and ContactTimelineReadError), rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// three server actions, the router, next/link, the confirm dialog, the locale
// provider and the shared ErrorState. The timeline itself is a prop the server
// page reads; after a write the action's own revalidatePath re-renders the page,
// so what this file asserts after a write is what the CLIENT is responsible
// for: the composer closing, the row's spinner clearing, the error shown.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { Tables } from '@/lib/database.types';
import type { ContactHealth, TimelineEntry } from '@/lib/contacts/timeline';
import { allByName, byName, click, form, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const x = vi.hoisted(() => ({
  /** Every question the confirm dialog was asked. */
  asked: [] as { title?: string; body?: string }[],
  /** What escaped a transition: in the browser, the route error page. */
  escaped: [] as unknown[],
}));

// `useTransition` as React runs an async action: pending until the action's
// promise settles, per component. The shared harness's version is never
// pending, and this screen's disabled states are all `pending`.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [running, setRunning] = react.useState(0);
      return [running > 0, (action: () => unknown) => {
        setRunning((n) => n + 1);
        void Promise.resolve().then(action).catch((cause: unknown) => { x.escaped.push(cause); }).finally(() => setRunning((n) => n - 1));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: { title?: string; body?: string }) => { x.asked.push(question); return h.confirmAnswer; },
}));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/components/ui/states', async () => {
  const { createElement: el } = await import('react');
  return {
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});
const actions = vi.hoisted(() => ({
  logInteractionAction: vi.fn<(fd: FormData) => Promise<void>>(),
  deleteInteractionAction: vi.fn<(input: { id: string; contactId: string }) => Promise<void>>(),
  draftReconnectMessageAction: vi.fn<(contactId: string, tone?: string) => Promise<{ ok: true; message: string; tone: string } | { ok: false; error: string }>>(),
}));
vi.mock('@/app/(app)/dashboard/contacts/[id]/actions', () => actions);

const { ContactTimelineModule, ContactTimelineReadError } = await import('@/components/modules/contact-timeline-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const CONTACT = {
  id: 'contact-7', family_id: h.app.familyId, name: 'Grandma Rose', relationship: 'Grandmother',
  organization: null, specialty: null, birthday_month: 2, birthday_day: 29,
} as unknown as Tables<'family_contacts'>;
const HEALTH: ContactHealth = { lastTouch: '2026-06-15', daysSince: 40, cadenceDays: 30, status: 'due', suggestion: 'About time for a call with Grandma Rose.' };
const DINNER: TimelineEntry = { id: 'int-aaa', kind: 'visit', date: '2026-06-15', title: 'Sunday dinner', detail: 'Brought pie', amount: null };
const SCARF: TimelineEntry = { id: 'int-bbb', kind: 'gift', date: '2026-05-01', title: 'Birthday scarf', detail: null, amount: 42.5 };
const EMAIL: TimelineEntry = { id: 'comm-ccc', kind: 'communication', date: '2026-04-02', title: 'Heard from them · email', detail: null, amount: null };
const BIRTHDAY: TimelineEntry = { id: 'bday-2026', kind: 'birthday', date: '2026-02-28', title: 'Turns 80', detail: null, amount: null };
const TIMELINE = [DINNER, SCARF, EMAIL, BIRTHDAY];

let timeline: TimelineEntry[];
const screen = () => render(h.hooks, createElement(ContactTimelineModule, {
  contact: CONTACT, timeline, health: HEALTH, interactionIds: ['aaa', 'bbb'],
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Evening of the 10th in Los Angeles, already the 11th in UTC and in Tokyo.
  vi.setSystemTime(new Date('2026-10-11T02:30:00Z'));
  resetHookSlots(h.hooks);
  h.confirmAnswer = true; h.timeZone = 'America/Los_Angeles';
  x.asked = []; x.escaped = [];
  timeline = TIMELINE;
  vi.clearAllMocks();
  actions.logInteractionAction.mockResolvedValue(undefined);
  actions.deleteInteractionAction.mockResolvedValue(undefined);
  actions.draftReconnectMessageAction.mockImplementation(async (_id, tone) => ({ ok: true, message: `A ${tone} hello`, tone: String(tone) }));
});
afterEach(() => {
  // Nothing a test did may have thrown past the component into the route's error page.
  expect(x.escaped).toEqual([]);
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map(text);
const forms = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'form');
const fields = (formNode: Node) => nodes(formNode.props.children as ReactNode).filter((node) => typeof node.props.name === 'string');
/** A composer field by the name the user reads: its aria-label, or its placeholder. */
function field(formNode: Node, name: string): Node {
  const found = fields(formNode).filter((node) => node.props['aria-label'] === name || node.props.placeholder === name);
  expect(found).toHaveLength(1);
  return found[0];
}
const radios = (formNode: Node) => fields(formNode).filter((node) => node.props.type === 'radio');
/** The kind radio inside the <label> whose visible text is `name`. */
function kind(formNode: Node, name: string): Node {
  const labels = nodes(formNode.props.children as ReactNode).filter((node) => node.type === 'label' && text(node).trim() === name);
  expect(labels).toHaveLength(1);
  const inside = nodes(labels[0].props.children as ReactNode).filter((node) => node.type === 'input');
  expect(inside).toHaveLength(1);
  return inside[0];
}

/**
 * Submit the composer as the browser does: `new FormData(form)` holds every
 * named field that EXISTS in the form — what was typed into it, else its
 * default — and only the checked radio. `typed` and `picked` are elements of
 * this same tree, so a field that is not on the screen cannot be filled.
 */
async function send(formNode: Node, typed: [Node, string][] = [], picked?: Node): Promise<FormData> {
  const all = fields(formNode);
  for (const [node] of typed) expect(all).toContain(node);
  if (picked) expect(all).toContain(picked);
  const entered = new Map(typed);
  const fd = new FormData();
  for (const node of all) {
    const name = node.props.name as string;
    if (node.props.type === 'radio') {
      if (picked ? node === picked : node.props.defaultChecked === true) fd.append(name, String(node.props.value));
    } else {
      fd.append(name, entered.get(node) ?? String(node.props.value ?? node.props.defaultValue ?? ''));
    }
  }
  (formNode.props.action as (data: FormData) => void)(fd);
  await settle();
  return fd;
}

async function openComposer(): Promise<Node> {
  await click(byName(screen(), 'Log a touch', 'button'));
  return form(screen());
}
/** The last FormData the log action received, as a plain object. */
const logged = () => Object.fromEntries(actions.logInteractionAction.mock.calls.at(-1)![0].entries());
function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
/** The row of the timeline that shows `title`. */
function row(tree: ReactNode, title: string): Node {
  const rows = nodes(tree).filter((node) => node.type === 'li' && has(node, title));
  expect(rows).toHaveLength(1);
  return rows[0];
}
async function openDraft(): Promise<ReactNode> {
  await click(byName(screen(), 'Draft a message with AI', 'button'));
  return screen();
}

describe('the read-failure state', () => {
  it('CONTROL-9F2A668E57AE says the history could not be loaded and its Try again refreshes the route', async () => {
    const tree = render(h.hooks, createElement(ContactTimelineReadError));
    expect(alerts(tree)).toEqual([`${t('contactTimeline.historyUnavailable')}Try again`]);
    expect(buttons(tree)).toHaveLength(1);
    expect(router.refresh).not.toHaveBeenCalled();
    await click(byName(tree, 'Try again', 'button'));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('a contact’s timeline', () => {
  it('shows who the contact is, their health and each entry with a date that is the stored day', () => {
    const tree = screen();
    const heading = nodes(tree).filter((node) => node.type === 'h1');
    expect(heading.map(text)).toEqual(['Grandma Rose']);
    expect(text(tree)).toContain('Grandmother · 🎂 Feb 29');
    expect(text(tree)).toContain('Due for a touch');
    expect(text(tree)).toContain('last touch 40 days ago · usual rhythm: ~30d');
    expect(text(tree)).toContain(HEALTH.suggestion);
    expect(text(row(tree, 'Sunday dinner'))).toBe('Sunday dinnerJun 15, 2026Brought pie');
    expect(text(row(tree, 'Birthday scarf'))).toBe('Birthday scarf · $42.50May 1, 2026');
    expect(text(row(tree, 'Heard from them'))).toBe('Heard from them · emailApr 2, 2026');
    expect(forms(tree)).toHaveLength(0);
    expect(alerts(tree)).toEqual([]);
  });

  it('says so when nothing has been logged yet', () => {
    timeline = [];
    const tree = screen();
    expect(text(tree)).toContain(t('contactTimeline.nothingHereYetLogYourFirst'));
    expect(nodes(tree).filter((node) => node.type === 'li')).toHaveLength(0);
    expect(allByName(tree, 'Delete entry')).toHaveLength(0);
  });

  it('CONTROL-5B72021927B6 the All contacts link goes back to the contacts list', () => {
    const tree = screen();
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const back = byName(tree, 'All contacts', 'a');
    expect(back).toBe(links[0]);
    expect(back.props.href).toBe('/dashboard/contacts');
    expect(existsSync('app/(app)/dashboard/contacts/page.tsx')).toBe(true);
  });

  it('CONTROL-4DD946B1A9FF the Log a touch button opens the composer, turns into Close, and closes it again', async () => {
    const closed = screen();
    expect(forms(closed)).toHaveLength(0);
    expect(allByName(closed, 'Close', 'button')).toHaveLength(0);
    await click(byName(closed, 'Log a touch', 'button'));

    const open = screen();
    expect(forms(open)).toHaveLength(1);
    expect(allByName(open, 'Log a touch', 'button')).toHaveLength(0);
    await click(byName(open, 'Close', 'button'));

    const again = screen();
    expect(forms(again)).toHaveLength(0);
    expect(allByName(again, 'Log a touch', 'button')).toHaveLength(1);
    expect(actions.logInteractionAction).not.toHaveBeenCalled();
  });
});

describe('the log-a-touch composer', () => {
  it('CONTROL-0E3B13079452 submitting the form logs the touch and closes the composer', async () => {
    const composer = await openComposer();
    expect(typeof composer.props.action).toBe('function');
    const sent = await send(composer, [[field(composer, t('contactTimeline.whatHappenedEGSundayDinner')), 'Walk in the park']]);
    expect(actions.logInteractionAction).toHaveBeenCalledTimes(1);
    expect(actions.logInteractionAction).toHaveBeenCalledWith(sent);
    expect(logged()).toEqual({ contact_id: 'contact-7', kind: 'visit', title: 'Walk in the park', occurred_on: '2026-10-10', amount: '', note: '' });

    const after = screen();
    expect(forms(after)).toHaveLength(0);
    expect(allByName(after, 'Log a touch', 'button')).toHaveLength(1);
    expect(alerts(after)).toEqual([]);
  });

  it('CONTROL-0E3B13079452 a refused log keeps the composer open and shows the reason beside the timeline', async () => {
    actions.logInteractionAction.mockRejectedValueOnce(new Error('Could not log that interaction.'));
    const composer = await openComposer();
    await send(composer, [[field(composer, t('contactTimeline.whatHappenedEGSundayDinner')), 'Walk in the park']]);
    const after = screen();
    expect(alerts(after)).toEqual(['Could not log that interaction.']);
    expect(forms(after)).toHaveLength(1);
    expect(byName(after, 'Log it', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-0E3B13079452 a log that fails without a reason still says something went wrong', async () => {
    actions.logInteractionAction.mockRejectedValueOnce(new Error(''));
    const composer = await openComposer();
    await send(composer, [[field(composer, t('contactTimeline.whatHappenedEGSundayDinner')), 'Walk in the park']]);
    expect(alerts(screen())).toEqual(['Something went wrong']);
  });

  it('CONTROL-45C7C605250F the hidden contact field files the touch under the contact on screen', async () => {
    const composer = await openComposer();
    const hidden = fields(composer).filter((node) => node.props.type === 'hidden');
    expect(hidden).toHaveLength(1);
    expect(hidden[0].props.name).toBe('contact_id');
    expect(hidden[0].props.value).toBe('contact-7');
    await send(composer, [[field(composer, t('contactTimeline.whatHappenedEGSundayDinner')), 'Phone catch-up']]);
    expect(logged().contact_id).toBe('contact-7');
  });

  it('CONTROL-B5FF4D356959 each kind is a label a member can read, wrapping its own radio, with Visit chosen to start', async () => {
    const composer = await openComposer();
    const labels = nodes(composer.props.children as ReactNode).filter((node) => node.type === 'label');
    expect(labels.map((node) => text(node).trim())).toEqual(['Visit', 'Call', 'Message', 'Gift', 'Favor', 'Note']);
    expect(['Visit', 'Call', 'Message', 'Gift', 'Favor', 'Note'].map((name) => kind(composer, name).props.value))
      .toEqual(['visit', 'call', 'message', 'gift', 'favor', 'note']);
    expect(radios(composer).filter((node) => node.props.defaultChecked === true)).toEqual([kind(composer, 'Visit')]);
    // Tapping the Favor label checks the radio inside it; that kind is what is logged.
    await send(composer, [[field(composer, t('contactTimeline.whatHappenedEGSundayDinner')), 'Drove her to the clinic']], kind(composer, 'Favor'));
    expect(logged()).toMatchObject({ kind: 'favor', title: 'Drove her to the clinic' });
  });

  it('CONTROL-552B2D363A99 the kind radios are one group named kind, and the one picked is the kind logged', async () => {
    const composer = await openComposer();
    expect(radios(composer)).toHaveLength(6);
    expect(radios(composer).map((node) => node.props.name)).toEqual(Array(6).fill('kind'));
    const gift = kind(composer, 'Gift');
    expect(gift.props.name).toBe('kind');
    expect(gift.props.value).toBe('gift');
    const sent = await send(composer, [[field(composer, t('contactTimeline.whatHappenedEGSundayDinner')), 'Flowers']], gift);
    expect(sent.getAll('kind')).toEqual(['gift']);
    expect(logged().kind).toBe('gift');
  });

  it('CONTROL-34366635601F the What happened field is required and what is typed there is the title logged', async () => {
    const composer = await openComposer();
    const title = field(composer, "What happened? e.g. Sunday dinner at Grandma's");
    expect(title.type).toBe('input');
    expect(title.props.name).toBe('title');
    expect(title.props.required).toBe(true);
    expect(title.props.defaultValue ?? title.props.value ?? '').toBe('');
    await send(composer, [[title, 'Helped move the piano']]);
    expect(logged().title).toBe('Helped move the piano');
  });

  it('CONTROL-AABC3DAA6ACD the Date field starts on the family’s today and the day picked is the day logged', async () => {
    const composer = await openComposer();
    const date = field(composer, 'Date');
    expect(date.props.name).toBe('occurred_on');
    expect(date.props.type).toBe('date');
    // 02:30 UTC on the 11th is still the 10th for a family in Los Angeles.
    expect(date.props.defaultValue).toBe('2026-10-10');
    await send(composer, [[field(composer, t('contactTimeline.whatHappenedEGSundayDinner')), 'Lunch'], [date, '2026-09-27']]);
    expect(logged().occurred_on).toBe('2026-09-27');
  });

  it('CONTROL-92251B3E0A74 the gift amount field takes dollars and cents and sends the amount typed', async () => {
    const composer = await openComposer();
    const amount = field(composer, '$ (gifts — optional)');
    expect(amount.props.name).toBe('amount');
    expect(amount.props.type).toBe('number');
    expect(amount.props.step).toBe('0.01');
    expect(amount.props.min).toBe('0');
    expect(amount.props.required).toBeUndefined();
    await send(composer, [[field(composer, t('contactTimeline.whatHappenedEGSundayDinner')), 'Scarf'], [amount, '37.25']], kind(composer, 'Gift'));
    expect(logged().amount).toBe('37.25');
  });

  it('CONTROL-93A1A9B4E81D the optional note field sends the note typed', async () => {
    const composer = await openComposer();
    const note = field(composer, 'Note — optional');
    expect(note.type).toBe('input');
    expect(note.props.name).toBe('note');
    expect(note.props.required).toBeUndefined();
    await send(composer, [[field(composer, t('contactTimeline.whatHappenedEGSundayDinner')), 'Called'], [note, 'She asked about the garden']], kind(composer, 'Call'));
    expect(logged()).toMatchObject({ kind: 'call', note: 'She asked about the garden' });
  });

  it('CONTROL-36C7C2A5E4E7 Log it is the form’s submit button and is disabled while the log is being saved', async () => {
    const saving = deferred<void>();
    actions.logInteractionAction.mockReturnValueOnce(saving.promise);
    const composer = await openComposer();
    const submitButtons = nodes(composer.props.children as ReactNode).filter((node) => node.type === 'button');
    expect(submitButtons).toHaveLength(1);
    const logIt = byName(composer, 'Log it', 'button');
    expect(logIt).toBe(submitButtons[0]);
    expect(logIt.props.type).toBe('submit');
    expect(logIt.props.disabled).toBe(false);

    await send(composer, [[field(composer, t('contactTimeline.whatHappenedEGSundayDinner')), 'Tea']]);
    const during = screen();
    expect(forms(during)).toHaveLength(1);
    expect(byName(during, 'Log it', 'button').props.disabled).toBe(true);

    saving.resolve();
    await settle();
    const after = screen();
    expect(forms(after)).toHaveLength(0);
    expect(actions.logInteractionAction).toHaveBeenCalledTimes(1);
  });
});

describe('deleting a logged entry', () => {
  it('CONTROL-1C57610C1DAB only entries the family logged carry a Delete entry button', () => {
    const tree = screen();
    expect(allByName(tree, 'Delete entry', 'button')).toHaveLength(2);
    expect(allByName(row(tree, 'Sunday dinner'), 'Delete entry', 'button')).toHaveLength(1);
    expect(allByName(row(tree, 'Birthday scarf'), 'Delete entry', 'button')).toHaveLength(1);
    expect(buttons(row(tree, 'Heard from them'))).toHaveLength(0);
    expect(buttons(row(tree, 'Turns 80'))).toHaveLength(0);
  });

  it('CONTROL-1C57610C1DAB Delete entry asks first, naming the entry, then deletes that entry of this contact', async () => {
    const tree = screen();
    await click(byName(row(tree, 'Birthday scarf'), 'Delete entry', 'button'));
    expect(x.asked).toEqual([{ title: 'Delete “Birthday scarf”?', body: 'This can’t be undone.' }]);
    expect(actions.deleteInteractionAction).toHaveBeenCalledTimes(1);
    expect(actions.deleteInteractionAction).toHaveBeenCalledWith({ id: 'bbb', contactId: 'contact-7' });
    const after = screen();
    expect(alerts(after)).toEqual([]);
    expect(allByName(after, 'Delete entry', 'button').map((node) => node.props.disabled)).toEqual([false, false]);
  });

  it('CONTROL-1C57610C1DAB answering no to the question deletes nothing', async () => {
    h.confirmAnswer = false;
    await click(byName(row(screen(), 'Sunday dinner'), 'Delete entry', 'button'));
    expect(x.asked).toEqual([{ title: 'Delete “Sunday dinner”?', body: 'This can’t be undone.' }]);
    expect(actions.deleteInteractionAction).not.toHaveBeenCalled();
    expect(text(row(screen(), 'Sunday dinner'))).toContain('Sunday dinner');
  });

  it('CONTROL-1C57610C1DAB while one entry is being deleted only its own button is disabled', async () => {
    const deleting = deferred<void>();
    actions.deleteInteractionAction.mockReturnValueOnce(deleting.promise);
    await click(byName(row(screen(), 'Sunday dinner'), 'Delete entry', 'button'));
    const during = screen();
    expect(byName(row(during, 'Sunday dinner'), 'Delete entry', 'button').props.disabled).toBe(true);
    expect(byName(row(during, 'Birthday scarf'), 'Delete entry', 'button').props.disabled).toBe(false);
    deleting.resolve();
    await settle();
    expect(byName(row(screen(), 'Sunday dinner'), 'Delete entry', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-1C57610C1DAB a refused delete shows the reason, keeps the entry and frees its button', async () => {
    actions.deleteInteractionAction.mockRejectedValueOnce(new Error('Could not delete that interaction.'));
    await click(byName(row(screen(), 'Sunday dinner'), 'Delete entry', 'button'));
    const after = screen();
    expect(alerts(after)).toEqual(['Could not delete that interaction.']);
    expect(byName(row(after, 'Sunday dinner'), 'Delete entry', 'button').props.disabled).toBe(false);

    // The next attempt clears the old reason before it runs.
    await click(byName(row(after, 'Sunday dinner'), 'Delete entry', 'button'));
    expect(actions.deleteInteractionAction).toHaveBeenCalledTimes(2);
    expect(alerts(screen())).toEqual([]);
  });
});

describe('the AI reconnect draft', () => {
  it('CONTROL-4E3492FFF496 Draft a message with AI asks for a warm draft for this contact and shows it', async () => {
    const before = screen();
    expect(has(before, 'AI draft for')).toBe(false);
    const draftButton = byName(before, 'Draft a message with AI', 'button');
    expect(draftButton.props.disabled).toBe(false);
    await click(draftButton);
    expect(actions.draftReconnectMessageAction).toHaveBeenCalledTimes(1);
    expect(actions.draftReconnectMessageAction).toHaveBeenCalledWith('contact-7', 'warm');
    const after = screen();
    expect(text(after)).toContain('AI draft for Grandma Rose');
    expect(text(after)).toContain('A warm hello');
    expect(text(after)).toContain(t('contactTimeline.aiDraftGroundedInYourLogged'));
    expect(allByName(after, 'Draft a message with AI')).toHaveLength(0);
    expect(alerts(after)).toEqual([]);
  });

  it('CONTROL-4E3492FFF496 the draft button is disabled while the first draft is being written', async () => {
    const writing = deferred<{ ok: true; message: string; tone: string }>();
    actions.draftReconnectMessageAction.mockReturnValueOnce(writing.promise);
    await click(byName(screen(), 'Draft a message with AI', 'button'));
    expect(byName(screen(), 'Draft a message with AI', 'button').props.disabled).toBe(true);
    writing.resolve({ ok: true, message: 'Thinking of you', tone: 'warm' });
    await settle();
    expect(text(screen())).toContain('Thinking of you');
  });

  it('CONTROL-6C5C31B9577C each tone button redrafts in its own tone and shows that tone’s message', async () => {
    const open = await openDraft();
    expect(['Warm', 'Brief', 'Playful'].map((name) => allByName(open, name, 'button').length)).toEqual([1, 1, 1]);

    await click(byName(open, 'Brief', 'button'));
    expect(actions.draftReconnectMessageAction).toHaveBeenLastCalledWith('contact-7', 'brief');
    const brief = screen();
    expect(text(brief)).toContain('A brief hello');
    expect(text(brief)).not.toContain('A warm hello');

    await click(byName(brief, 'Playful', 'button'));
    expect(actions.draftReconnectMessageAction).toHaveBeenLastCalledWith('contact-7', 'playful');
    const playful = screen();
    expect(text(playful)).toContain('A playful hello');

    await click(byName(playful, 'Warm', 'button'));
    expect(actions.draftReconnectMessageAction).toHaveBeenLastCalledWith('contact-7', 'warm');
    expect(text(screen())).toContain('A warm hello');
    expect(actions.draftReconnectMessageAction).toHaveBeenCalledTimes(4);
  });

  it('CONTROL-6C5C31B9577C the tone buttons are disabled while a redraft is running and the old draft stays readable', async () => {
    const open = await openDraft();
    const writing = deferred<{ ok: true; message: string; tone: string }>();
    actions.draftReconnectMessageAction.mockReturnValueOnce(writing.promise);
    await click(byName(open, 'Playful', 'button'));
    const during = screen();
    expect(['Warm', 'Brief', 'Playful'].map((name) => byName(during, name, 'button').props.disabled)).toEqual([true, true, true]);
    expect(text(during)).toContain('A warm hello');
    writing.resolve({ ok: true, message: 'Knock knock', tone: 'playful' });
    await settle();
    const after = screen();
    expect(text(after)).toContain('Knock knock');
    expect(['Warm', 'Brief', 'Playful'].map((name) => byName(after, name, 'button').props.disabled)).toEqual([false, false, false]);
  });

  it('CONTROL-9E88FC3D4E21 Close draft puts the draft away and brings the draft button back', async () => {
    const open = await openDraft();
    const close = byName(open, 'Close draft', 'button');
    expect(close.props['aria-label']).toBe('Close draft');
    await click(close);
    const closed = screen();
    expect(has(closed, 'AI draft for')).toBe(false);
    expect(has(closed, 'A warm hello')).toBe(false);
    expect(allByName(closed, 'Draft a message with AI', 'button')).toHaveLength(1);
    expect(actions.draftReconnectMessageAction).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-18EE655FCA4D a refused draft shows the reason with a Try again that asks again in the same tone', async () => {
    actions.draftReconnectMessageAction.mockResolvedValueOnce({ ok: false, error: 'AI isn’t configured yet.' });
    const refused = await openDraft();
    expect(alerts(refused)).toEqual(['AI isn’t configured yet.']);
    expect(allByName(refused, 'Copy', 'button')).toHaveLength(0);
    const retry = byName(refused, 'Try again', 'button');
    expect(retry.props.disabled).toBe(false);

    await click(retry);
    expect(actions.draftReconnectMessageAction).toHaveBeenCalledTimes(2);
    expect(actions.draftReconnectMessageAction).toHaveBeenLastCalledWith('contact-7', 'warm');
    const after = screen();
    expect(alerts(after)).toEqual([]);
    expect(text(after)).toContain('A warm hello');
    expect(allByName(after, 'Try again', 'button')).toHaveLength(0);
  });

  it('CONTROL-18EE655FCA4D Try again after a refused tone change retries that tone', async () => {
    const open = await openDraft();
    actions.draftReconnectMessageAction.mockResolvedValueOnce({ ok: false, error: 'Too many requests right now.' });
    await click(byName(open, 'Brief', 'button'));
    const refused = screen();
    expect(alerts(refused)).toEqual(['Too many requests right now.']);
    await click(byName(refused, 'Try again', 'button'));
    expect(actions.draftReconnectMessageAction).toHaveBeenLastCalledWith('contact-7', 'brief');
    expect(text(screen())).toContain('A brief hello');
  });

  it('CONTROL-CD6623F73A08 Copy puts the drafted message on the clipboard and says Copied for a moment', async () => {
    const writeText = vi.fn(async (_value: string) => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const open = await openDraft();
    const copy = byName(open, 'Copy', 'button');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await (copy.props.onClick as () => Promise<void>)();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith('A warm hello');
    const copied = screen();
    expect(allByName(copied, 'Copied', 'button')).toHaveLength(1);
    expect(allByName(copied, 'Copy', 'button')).toHaveLength(0);
    vi.advanceTimersByTime(1500);
    const later = screen();
    expect(allByName(later, 'Copy', 'button')).toHaveLength(1);
    expect(allByName(later, 'Copied', 'button')).toHaveLength(0);
  });

  it('CONTROL-245F42C331BE Regenerate asks for a fresh draft in the tone showing and replaces the message', async () => {
    const open = await openDraft();
    await click(byName(open, 'Brief', 'button'));
    actions.draftReconnectMessageAction.mockResolvedValueOnce({ ok: true, message: 'Coffee soon?', tone: 'brief' });
    const regenerate = byName(screen(), 'Regenerate', 'button');
    expect(regenerate.props.disabled).toBe(false);
    await click(regenerate);
    expect(actions.draftReconnectMessageAction).toHaveBeenCalledTimes(3);
    expect(actions.draftReconnectMessageAction).toHaveBeenLastCalledWith('contact-7', 'brief');
    const after = screen();
    expect(text(after)).toContain('Coffee soon?');
    expect(text(after)).not.toContain('A brief hello');
  });

  it('CONTROL-245F42C331BE Regenerate is disabled while the fresh draft is being written', async () => {
    const open = await openDraft();
    const writing = deferred<{ ok: true; message: string; tone: string }>();
    actions.draftReconnectMessageAction.mockReturnValueOnce(writing.promise);
    await click(byName(open, 'Regenerate', 'button'));
    expect(byName(screen(), 'Regenerate', 'button').props.disabled).toBe(true);
    writing.resolve({ ok: true, message: 'Second try', tone: 'warm' });
    await settle();
    const after = screen();
    expect(byName(after, 'Regenerate', 'button').props.disabled).toBe(false);
    expect(text(after)).toContain('Second try');
  });
});

describe('what a member is told when something does not go through', () => {
  it('CONTROL-0E3B13079452 a log that succeeds on the second try takes the first try’s error off the screen', async () => {
    actions.logInteractionAction.mockRejectedValueOnce(new Error('Could not log that interaction.'));
    const composer = await openComposer();
    await send(composer, [[field(composer, t('contactTimeline.whatHappenedEGSundayDinner')), 'Walk in the park']]);
    const refused = screen();
    expect(alerts(refused)).toEqual(['Could not log that interaction.']);

    const retry = form(refused);
    await send(retry, [[field(retry, t('contactTimeline.whatHappenedEGSundayDinner')), 'Walk in the park']]);
    expect(actions.logInteractionAction).toHaveBeenCalledTimes(2);
    const after = screen();
    expect(forms(after)).toHaveLength(0);
    expect(alerts(after)).toEqual([]);
  });

  it('CONTROL-34366635601F a title of only spaces is refused on the screen instead of closing the composer with nothing saved', async () => {
    const composer = await openComposer();
    const title = field(composer, t('contactTimeline.whatHappenedEGSundayDinner'));
    expect(title.props.name).toBe('title');
    await send(composer, [[title, '   ']]);
    // The action returns without saving when the trimmed title is empty, so
    // sending it and closing would look exactly like a saved touch.
    expect(actions.logInteractionAction).not.toHaveBeenCalled();
    const after = screen();
    expect(forms(after)).toHaveLength(1);
    expect(alerts(after)).toEqual(['A title is required.']);

    const retry = form(after);
    await send(retry, [[field(retry, t('contactTimeline.whatHappenedEGSundayDinner')), '  Tea  ']]);
    expect(logged().title).toBe('  Tea  ');
    const saved = screen();
    expect(forms(saved)).toHaveLength(0);
    expect(alerts(saved)).toEqual([]);
  });

  it('CONTROL-4E3492FFF496 a draft request that never reaches the server shows an error with Try again, not the route’s error page', async () => {
    actions.draftReconnectMessageAction.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(screen(), 'Draft a message with AI', 'button'));
    expect(x.escaped).toEqual([]);
    const failed = screen();
    expect(alerts(failed)).toEqual(['Could not draft a message. Please try again.']);
    const retry = byName(failed, 'Try again', 'button');
    expect(retry.props.disabled).toBe(false);
    await click(retry);
    const after = screen();
    expect(alerts(after)).toEqual([]);
    expect(text(after)).toContain('A warm hello');
  });

  it('CONTROL-245F42C331BE a regenerate that never reaches the server shows the error in place of the old draft', async () => {
    const open = await openDraft();
    actions.draftReconnectMessageAction.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(open, 'Regenerate', 'button'));
    expect(x.escaped).toEqual([]);
    const failed = screen();
    expect(alerts(failed)).toEqual(['Could not draft a message. Please try again.']);
    expect(byName(failed, 'Try again', 'button').props.disabled).toBe(false);
  });
});
