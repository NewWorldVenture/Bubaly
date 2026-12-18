// components/modules/paperwork-module.tsx — the Paperwork Inbox. A parent
// pastes or captures a slip; the inbox lists what was filed under four status
// chips, most urgent first; each card offers one tap per extracted action
// (calendar event or reminder), an AI-drafted reply to view and copy, and Mark
// done / Archive / Reopen.
//
// The REAL PaperworkModule (and the real DocumentCapture inside its composer),
// rendered with tests/helpers/module-harness.tsx. Only module boundaries are
// replaced: the four server actions, the capture upload (a fetch), the router,
// app context, toast and the locale provider.
//
// THE SCREEN AFTER A WRITE. The inbox holds no list of its own: the page reads
// the rows and hands them in, and every action ends in revalidatePath, which
// re-renders the page with fresh rows. `store` is that read: an action mock
// changes it exactly as the action's own write would, and `screen()` renders
// the module with it again.
//
// WHAT STANDS IN FOR THE BROWSER. The suite has no DOM, and the composer reads
// one: its fields are uncontrolled, it checks the pasted text on the textarea
// element, and it hands focus back through refs. `paste()` builds that form
// from the fields the test LOCATED in the rendered tree, keyed by each field's
// own `name`, so a renamed or missing field sends nothing.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { refusalError } from '@/lib/actions/refusal';
import { stepUpPath } from '@/lib/auth/mfa';
import type { Json, Tables } from '@/lib/database.types';
import { byName, click, form, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  add: vi.fn(), materialize: vi.fn(), setStatus: vi.fn(), draft: vi.fn(), upload: vi.fn(), refresh: vi.fn(),
}));

// The harness's `useTransition` never reports pending. This module shows it (a
// submit that goes aria-disabled, a tap that cannot be repeated), so here it
// is pending from the moment the action starts until it settles, as in React.
vi.mock('react', async (original) => {
  const slotted = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return {
    ...slotted,
    useTransition: () => {
      const owner = h.hooks.slots;
      const index = h.hooks.cursor++;
      if (!(index in owner)) owner[index] = false;
      const start = (run: () => unknown) => {
        const running = run();
        if (running instanceof Promise) {
          owner[index] = true;
          const over = () => { owner[index] = false; };
          void running.then(over, over);
        }
      };
      return [owner[index], start];
    },
  };
});
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: server.refresh, push: vi.fn(), back: vi.fn() }) }));
vi.mock('@/app/(app)/dashboard/paperwork/actions', () => ({
  addPaperworkAction: server.add,
  materializePaperworkActionAction: server.materialize,
  setPaperworkStatusAction: server.setStatus,
  draftPaperworkReplyAction: server.draft,
}));
vi.mock('@/lib/capture/document-upload', async (original) => ({
  ...await original<typeof import('@/lib/capture/document-upload')>(),
  uploadCapturedDocument: server.upload,
}));

const { PaperworkModule } = await import('@/components/modules/paperwork-module');

type Item = Tables<'paperwork_items'>;
type Stored = { kind: string; label: string; due_on: string | null; amount: number | null; materialized_as: string | null; materialized_id: string | null };

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const HERE = '/dashboard/paperwork';

const open = (kind: string, label: string, due_on: string | null = null): Stored =>
  ({ kind, label, due_on, amount: null, materialized_as: null, materialized_id: null });

function row(over: Partial<Item> & { id: string; title: string }): Item {
  return {
    family_id: FAMILY, kind: 'school_notice', status: 'needs_action', urgency: 'normal', summary: 'stored summary',
    raw_text: null, due_on: null, amount: null, sender: null, actions: [], meta: {}, created_by: 'user-1',
    created_at: '2026-10-01T09:00:00Z', updated_at: '2026-10-01T09:00:00Z', ...over,
  };
}

// One row at least under every chip, and three under Needs action so the order
// is visible: the bill is due first but the slip is urgent.
const SLIP = row({
  id: 'slip', title: 'Museum trip slip', kind: 'permission_slip', urgency: 'urgent', due_on: '2026-10-13', sender: 'Lincoln Elementary',
  actions: [open('sign', 'Sign and return', '2026-10-13'), open('rsvp', 'RSVP')] as unknown as Json,
});
const BILL = row({
  id: 'bill', title: 'Clinic invoice', kind: 'bill_or_payment', due_on: '2026-10-05',
  actions: [{ ...open('pay', 'Make the payment'), materialized_as: 'reminder', materialized_id: 'reminder-9' }] as unknown as Json,
});
const TORN = row({
  id: 'torn', title: 'Half a scanned letter', due_on: '2026-10-09', raw_text: 'Dear families, on the ninth we',
  actions: [open('rsvp', 'RSVP')] as unknown as Json, meta: { extraction: { method: 'multimodal', truncated: true } },
});
const TEAM = row({ id: 'team', title: 'Soccer sign-up', kind: 'sports', status: 'in_progress', actions: [open('schedule', 'Put it on the calendar')] as unknown as Json });
const FLYER = row({ id: 'flyer', title: 'Harvest fair flyer', kind: 'event_flyer', status: 'done', meta: { draft_reply: 'Stored reply: we will be there.' } });
const OLD = row({ id: 'old', title: 'Last year’s notice', status: 'archived', actions: [open('review', 'Review it')] as unknown as Json });

let store: Item[];
let dom: { activeElement: unknown; body: object };
let goTo: ReturnType<typeof vi.fn>;
let clipboard: ReturnType<typeof vi.fn>;

/** A textarea as the composer's own check sees it. */
class TextArea {
  reportValidity = vi.fn(() => false);
  constructor(public value: string) {}
}
type FormElement = {
  isConnected: boolean;
  fields: Record<string, { value: string }>;
  elements: { namedItem: (name: string) => unknown };
  contains: (node: unknown) => boolean;
};
/** `new FormData(form)`: the current value of each named field the form holds. */
class FormValues {
  constructor(private readonly from: FormElement) {}
  get(name: string) { return name in this.from.fields ? this.from.fields[name].value : null; }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  Object.assign(h.app, { role: 'parent' });
  store = [BILL, TORN, SLIP, TEAM, FLYER, OLD];
  dom = { activeElement: null, body: {} };
  goTo = vi.fn();
  clipboard = vi.fn(async () => {});
  vi.stubGlobal('HTMLTextAreaElement', TextArea);
  vi.stubGlobal('FormData', FormValues);
  vi.stubGlobal('document', { get activeElement() { return dom.activeElement; }, get body() { return dom.body; } });
  vi.stubGlobal('window', { location: { assign: goTo, pathname: HERE, search: '' } });
  vi.stubGlobal('navigator', { clipboard: { writeText: clipboard } });

  // Each action's own write, applied to what the page would read back.
  const patch = (id: string, change: (item: Item) => Partial<Item>) => {
    store = store.map((item) => (item.id === id ? { ...item, ...change(item) } : item));
  };
  server.setStatus.mockReset().mockImplementation(async ({ itemId, status }: { itemId: string; status: string }) => {
    patch(itemId, () => ({ status }));
    return { ok: true };
  });
  server.materialize.mockReset().mockImplementation(async ({ itemId, actionIndex }: { itemId: string; actionIndex: number }) => {
    patch(itemId, (item) => ({
      actions: (item.actions as unknown as Stored[]).map((action, index) => (index !== actionIndex ? action : {
        ...action,
        materialized_as: action.kind === 'schedule' || action.kind === 'rsvp' ? 'calendar_event' : 'reminder',
        materialized_id: `made-${itemId}-${index}`,
      })) as unknown as Json,
    }));
    return { ok: true };
  });
  server.draft.mockReset().mockImplementation(async (itemId: string) => ({ ok: true, draft: `Drafted for ${itemId}: yes, she may go.` }));
  server.add.mockReset().mockImplementation(async (fd: FormValues) => {
    store = [...store, row({ id: `pasted-${store.length}`, title: String(fd.get('text')), sender: fd.get('sender') || null })];
    return { ok: true };
  });
  server.upload.mockReset().mockImplementation(async ({ file, sender }: { file: File; sender: string }) => {
    store = [...store, row({ id: 'captured', title: `Captured ${file.name}`, sender: sender || null })];
    return { ok: true, data: { id: 'captured', partial: false } };
  });
  server.refresh.mockReset();
});
afterEach(() => { vi.unstubAllGlobals(); });

const screen = (props: { ownOnly?: boolean } = {}) => render(h.hooks, createElement(PaperworkModule, { items: store, ...props }));
const titles = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h3').map(text);
const buttonNames = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button').map((node) => text(node).trim());

function card(tree: ReactNode, id: string): Node {
  const found = nodes(tree).find((node) => node.type === 'article' && node.props.id === `paperwork-${id}`);
  if (!found) throw new Error(`no card for ${id}`);
  return found;
}
/** A status chip: its label, then its count when it has one. */
function chip(tree: ReactNode, label: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'button' && new RegExp(`^${label}\\d*$`).test(text(node).trim()));
  expect(found, `one ${label} chip`).toHaveLength(1);
  return found[0];
}
const chipCount = (tree: ReactNode, label: string) => text(chip(tree, label)).trim().slice(label.length);
async function show(tree: ReactNode, label: string): Promise<ReactNode> {
  await click(chip(tree, label));
  return screen();
}
/** The line of one extracted action: its sentence, and its button or its stamp. */
function actionLine(cardNode: Node, sentence: string): Node {
  const found = nodes(cardNode).find((node) => node.type === 'div'
    && Array.isArray(node.props.children) && text((node.props.children as ReactNode[])[0]) === sentence);
  if (!found) throw new Error(`no action line reading ${sentence}`);
  return found;
}

async function openComposer(): Promise<ReactNode> {
  await click(byName(screen(), 'Add paperwork', 'button'));
  return screen();
}
function composer(tree: ReactNode) {
  const formNode = form(tree);
  const inside = nodes(formNode.props.children as ReactNode);
  const label = inside.filter((node) => node.type === 'label');
  const area = inside.filter((node) => node.type === 'textarea');
  const inputs = inside.filter((node) => node.type === 'input');
  const buttons = inside.filter((node) => node.type === 'button');
  expect([label.length, area.length, inputs.length, buttons.length]).toEqual([1, 1, 1, 1]);
  return { formNode, label: label[0], area: area[0], sender: inputs[0], submit: buttons[0] };
}
/**
 * Type into the composer's two fields and submit it, as the browser would:
 * the submit event's form holds each located field under that field's name.
 */
async function paste(tree: ReactNode, typed: { text: string; sender: string }, focus: 'on the submit' | 'elsewhere' = 'on the submit') {
  const { formNode, area, sender, submit } = composer(tree);
  const textarea = new TextArea(typed.text);
  const fields: Record<string, { value: string }> = {
    [String(area.props.name)]: textarea,
    [String(sender.props.name)]: { value: typed.sender },
  };
  const element: FormElement = {
    isConnected: true,
    fields,
    elements: { namedItem: (name) => fields[name] ?? null },
    contains: (node) => node === submit,
  };
  (formNode.props.ref as { current: unknown }).current = element;
  dom.activeElement = focus === 'on the submit' ? submit : { somewhere: 'else' };
  const preventDefault = vi.fn();
  await (formNode.props.onSubmit as (event: unknown) => unknown)({ preventDefault, currentTarget: element });
  await settle();
  return { textarea, preventDefault };
}
const composerIsOpen = (tree: ReactNode) => nodes(tree).some((node) => node.type === 'form');

describe('the paperwork inbox', () => {
  it('opens on what needs action, the urgent slip first and then by due date, with a count on every chip', () => {
    const tree = screen();
    expect(text(tree)).toContain(t('paperwork.paperworkInbox'));
    expect(titles(tree)).toEqual(['Museum trip slip', 'Clinic invoice', 'Half a scanned letter']);
    expect([chipCount(tree, 'Needs action'), chipCount(tree, 'In progress'), chipCount(tree, 'Done'), chipCount(tree, 'Archived')])
      .toEqual(['3', '1', '1', '1']);
    const slip = text(card(tree, 'slip'));
    expect(slip).toContain('Permission slip');
    expect(slip).toContain('Urgent');
    expect(slip).toContain('from Lincoln Elementary');
    expect(slip).toContain('Permission slip · sign and return + RSVP · due 2026-10-13 · from Lincoln Elementary');
    // Its two extracted actions, in the order they were stored.
    expect(at(slip, 'Sign and return · by 2026-10-13')).toBeLessThan(at(slip, 'Add to calendar'));
    expect(at(slip, 'Remind me')).toBeLessThan(at(slip, 'Add to calendar'));
    // Only a member who is shown just their own rows is told so.
    expect(text(tree)).not.toContain(t('householdMoney.onlyWhatYouAdded'));
    expect(text(screen({ ownOnly: true }))).toContain(t('householdMoney.onlyWhatYouAdded'));
  });

  it('CONTROL-93D4549D53FA each status chip lists only the paperwork in that status, and an empty status says so', async () => {
    let tree: ReactNode = await show(screen(), 'In progress');
    expect(titles(tree)).toEqual(['Soccer sign-up']);
    tree = await show(tree, 'Done');
    expect(titles(tree)).toEqual(['Harvest fair flyer']);
    tree = await show(tree, 'Archived');
    expect(titles(tree)).toEqual(['Last year’s notice']);
    tree = await show(tree, 'Needs action');
    expect(titles(tree)).toEqual(['Museum trip slip', 'Clinic invoice', 'Half a scanned letter']);

    store = [SLIP];
    tree = await show(screen(), 'Done');
    expect(titles(tree)).toEqual([]);
    expect(text(tree)).toContain('Nothing here yet.');
    expect(chipCount(tree, 'Done')).toBe('');
    store = [FLYER];
    tree = await show(screen(), 'Needs action');
    expect(titles(tree)).toEqual([]);
    expect(text(tree)).toContain('nothing needs your signature, payment, or reply');
  });

  it('CONTROL-5DA20C91336C a partly captured letter warns, offers its excerpt behind "View captured excerpt", and offers no action or reply', () => {
    const torn = card(screen(), 'torn');
    expect(text(nodes(torn).find((node) => node.props.role === 'note'))).toBe(t('paperwork.partialExtractionWarning'));
    const details = nodes(torn).filter((node) => node.type === 'details');
    expect(details).toHaveLength(1);
    const [summary, excerpt] = details[0].props.children as Node[];
    expect(summary.type).toBe('summary');
    expect(text(summary)).toBe('View captured excerpt');
    expect(text(excerpt)).toBe('Dear families, on the ninth we');
    // Its date and its extracted action cannot be trusted, so neither is shown.
    expect(text(torn)).not.toContain('2026-10-09');
    expect(buttonNames(torn)).toEqual(['Mark done', 'Archive']);
  });

  it('a guest, who is view-only, reads the inbox and is offered nothing that writes to it', async () => {
    Object.assign(h.app, { role: 'guest' });
    let tree: ReactNode = screen();
    expect(titles(tree)).toEqual(['Museum trip slip', 'Clinic invoice', 'Half a scanned letter']);
    // The four chips, and nothing else: no Add paperwork, no action, draft or status button.
    expect(buttonNames(tree)).toEqual(['Needs action3', 'In progress1', 'Done1', 'Archived1']);
    // What was already made is still read.
    expect(text(actionLine(card(tree, 'bill'), 'Make the payment'))).toContain('Reminder set');
    expect(text(card(tree, 'slip'))).toContain('Sign and return · by 2026-10-13');

    // A reply drafted earlier is reading, not writing: it can still be opened and copied.
    tree = await show(tree, 'Done');
    expect(buttonNames(card(tree, 'flyer'))).toEqual(['View AI reply']);
    await click(byName(card(tree, 'flyer'), 'View AI reply', 'button'));
    expect(text(card(screen(), 'flyer'))).toContain('Stored reply: we will be there.');
    expect(buttonNames(card(screen(), 'flyer'))).toEqual(['Hide AI reply', 'Copy reply']);
    tree = await show(screen(), 'Archived');
    expect(buttonNames(card(tree, 'old'))).toEqual([]);
    expect([server.add, server.materialize, server.setStatus, server.draft].map((action) => action.mock.calls.length)).toEqual([0, 0, 0, 0]);
  });

  it('every other role keeps the Add paperwork button', () => {
    Object.assign(h.app, { role: 'caregiver' });
    expect(buttonNames(screen())).toContain('Add paperwork');
    Object.assign(h.app, { role: 'teen' });
    expect(buttonNames(screen())).toContain('Add paperwork');
  });

  describe('one tap per extracted action', () => {
    it('CONTROL-5FDBA326D012 "Add to calendar" and "Remind me" each send their own action of the slip, and the line then reads On calendar or Reminder set', async () => {
      let slip = card(screen(), 'slip');
      const rsvp = byName(actionLine(slip, 'RSVP'), 'Add to calendar', 'button');
      const sign = byName(actionLine(slip, 'Sign and return · by 2026-10-13'), 'Remind me', 'button');
      expect([rsvp.props.disabled, sign.props.disabled]).toEqual([false, false]);
      // The bill's payment is already a reminder: a stamp, and nothing to tap.
      const paid = actionLine(card(screen(), 'bill'), 'Make the payment');
      expect(text(paid)).toContain('Reminder set');
      expect(buttonNames(paid)).toEqual([]);

      await click(rsvp);
      expect(server.materialize.mock.calls).toEqual([[{ itemId: 'slip', actionIndex: 1 }]]);
      slip = card(screen(), 'slip');
      expect(text(actionLine(slip, 'RSVP'))).toContain('On calendar');
      expect(buttonNames(actionLine(slip, 'RSVP'))).toEqual([]);
      expect(buttonNames(actionLine(slip, 'Sign and return · by 2026-10-13'))).toEqual(['Remind me']);

      await click(byName(actionLine(slip, 'Sign and return · by 2026-10-13'), 'Remind me', 'button'));
      expect(server.materialize.mock.calls[1]).toEqual([{ itemId: 'slip', actionIndex: 0 }]);
      slip = card(screen(), 'slip');
      expect(text(actionLine(slip, 'Sign and return · by 2026-10-13'))).toContain('Reminder set');
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-5FDBA326D012 the tapped action cannot be tapped again while it is being made, and its sibling still can', async () => {
      const making = deferred<{ ok: true }>();
      server.materialize.mockImplementation(() => making.promise);
      await click(byName(actionLine(card(screen(), 'slip'), 'RSVP'), 'Add to calendar', 'button'));
      const slip = card(screen(), 'slip');
      expect(byName(actionLine(slip, 'RSVP'), 'Add to calendar', 'button').props.disabled).toBe(true);
      expect(byName(actionLine(slip, 'Sign and return · by 2026-10-13'), 'Remind me', 'button').props.disabled).toBe(false);
      making.resolve({ ok: true });
      await settle();
      expect(byName(actionLine(card(screen(), 'slip'), 'RSVP'), 'Add to calendar', 'button').props.disabled).toBe(false);
    });

    it('CONTROL-5FDBA326D012 a refused or failed action says why and leaves the button ready, and a two-step refusal goes to the code page and back', async () => {
      server.materialize.mockImplementation(async () => ({ ok: false, error: t('actions.paperworkOnTheCalendarButNotMarked') }));
      await click(byName(actionLine(card(screen(), 'slip'), 'RSVP'), 'Add to calendar', 'button'));
      expect(h.toasts.error).toEqual([t('actions.paperworkOnTheCalendarButNotMarked')]);
      expect(goTo).not.toHaveBeenCalled();

      server.materialize.mockImplementation(async () => { throw new Error('Only a parent can add that to the calendar'); });
      await click(byName(actionLine(card(screen(), 'slip'), 'RSVP'), 'Add to calendar', 'button'));
      expect(h.toasts.error[1]).toBe('Only a parent can add that to the calendar');
      const after = byName(actionLine(card(screen(), 'slip'), 'RSVP'), 'Add to calendar', 'button');
      expect(after.props.disabled).toBe(false);

      server.materialize.mockImplementation(async () => ({ ok: false, error: t('actions.paperworkNeedsYourCodeAgain'), stepUp: '/auth/step-up' }));
      await click(after);
      expect(h.toasts.error[2]).toBe(t('actions.paperworkNeedsYourCodeAgain'));
      expect(goTo.mock.calls).toEqual([[stepUpPath(HERE)]]);
    });
  });

  describe('the AI-drafted reply', () => {
    it('CONTROL-C237036DF7EA "Draft reply with AI" asks once for that slip, shows the draft, and then hides and shows it without asking again', async () => {
      const ask = byName(card(screen(), 'slip'), 'Draft reply with AI', 'button');
      expect(ask.props.disabled).toBe(false);
      await click(ask);
      expect(server.draft.mock.calls).toEqual([['slip']]);
      expect(h.toasts.success).toEqual([t('paperworkModule.aiDraftedAReply')]);
      let tree = screen();
      expect(text(card(tree, 'slip'))).toContain('Drafted for slip: yes, she may go.');
      // The bill beside it has no draft, and is still offered one.
      expect(text(card(tree, 'bill'))).not.toContain('Drafted for');
      expect(buttonNames(card(tree, 'bill'))).toContain('Draft reply with AI');

      await click(byName(card(tree, 'slip'), 'Hide AI reply', 'button'));
      tree = screen();
      expect(text(card(tree, 'slip'))).not.toContain('Drafted for slip');
      await click(byName(card(tree, 'slip'), 'View AI reply', 'button'));
      expect(text(card(screen(), 'slip'))).toContain('Drafted for slip: yes, she may go.');
      expect(server.draft).toHaveBeenCalledTimes(1);
    });

    it('CONTROL-C237036DF7EA a reply drafted earlier is offered as "View AI reply" and opens without a new draft', async () => {
      const tree = await show(screen(), 'Done');
      expect(text(card(tree, 'flyer'))).not.toContain('Stored reply');
      await click(byName(card(tree, 'flyer'), 'View AI reply', 'button'));
      expect(text(card(screen(), 'flyer'))).toContain('Stored reply: we will be there.');
      expect(server.draft).not.toHaveBeenCalled();
    });

    it('CONTROL-C237036DF7EA the button reads "Drafting…" and is disabled while the draft is written, and a refusal is said with no draft shown', async () => {
      const writing = deferred<{ ok: false; error: string }>();
      server.draft.mockImplementation(() => writing.promise);
      await click(byName(card(screen(), 'slip'), 'Draft reply with AI', 'button'));
      const busy = byName(card(screen(), 'slip'), 'Drafting…', 'button');
      expect(busy.props.disabled).toBe(true);
      expect(byName(card(screen(), 'bill'), 'Draft reply with AI', 'button').props.disabled).toBe(false);

      writing.resolve({ ok: false, error: t('actions.aiIsnTConfiguredYet') });
      await settle();
      expect(h.toasts.error).toEqual([t('actions.aiIsnTConfiguredYet')]);
      expect(h.toasts.success).toEqual([]);
      expect(byName(card(screen(), 'slip'), 'Draft reply with AI', 'button').props.disabled).toBe(false);
    });

    it('CONTROL-C237036DF7EA a draft that fails outright is said, and the button comes back instead of reading "Drafting…" for good', async () => {
      server.draft.mockImplementation(async () => { throw new Error('The assistant could not be reached'); });
      await click(byName(card(screen(), 'slip'), 'Draft reply with AI', 'button'));
      expect(h.toasts.error).toEqual(['The assistant could not be reached']);
      expect(h.toasts.success).toEqual([]);
      const again = byName(card(screen(), 'slip'), 'Draft reply with AI', 'button');
      expect(again.props.disabled).toBe(false);
      expect(buttonNames(screen())).not.toContain('Drafting…');
      // A throw with no message of its own still says something.
      server.draft.mockImplementation(async () => { throw new Error(''); });
      await click(again);
      expect(h.toasts.error[1]).toBe(t('globalError.somethingWentWrong'));
      expect(byName(card(screen(), 'slip'), 'Draft reply with AI', 'button').props.disabled).toBe(false);
    });

    it('CONTROL-19AA12358CF9 "Copy reply" puts the open draft on the clipboard and says Copied, or says it could not', async () => {
      const tree = await show(screen(), 'Done');
      await click(byName(card(tree, 'flyer'), 'View AI reply', 'button'));
      const copy = byName(card(screen(), 'flyer'), 'Copy reply', 'button');
      await click(copy);
      expect(clipboard.mock.calls).toEqual([['Stored reply: we will be there.']]);
      expect(h.toasts.success).toEqual([t('paperworkModule.copied')]);

      clipboard.mockRejectedValueOnce(new Error('denied'));
      await click(copy);
      expect(h.toasts.error).toEqual([t('paperworkModule.couldNotCopy')]);
      expect(h.toasts.success).toHaveLength(1);
    });
  });

  describe('moving a slip between statuses', () => {
    it('CONTROL-1F42E5CD9655 "Mark done" sends that slip as done, and it leaves Needs action for Done', async () => {
      await click(byName(card(screen(), 'slip'), 'Mark done', 'button'));
      expect(server.setStatus.mock.calls).toEqual([[{ itemId: 'slip', status: 'done' }]]);
      let tree = screen();
      expect(titles(tree)).toEqual(['Clinic invoice', 'Half a scanned letter']);
      expect([chipCount(tree, 'Needs action'), chipCount(tree, 'Done')]).toEqual(['2', '2']);
      tree = await show(tree, 'Done');
      expect(titles(tree)).toContain('Museum trip slip');
      // What is done can be archived, and is not offered "Mark done" again.
      expect(buttonNames(card(tree, 'slip'))).not.toContain('Mark done');
      expect(buttonNames(card(tree, 'slip'))).toContain('Archive');
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-8A0377F468AE "Archive" sends that slip as archived, and it moves under Archived with its actions put away', async () => {
      await click(byName(card(screen(), 'bill'), 'Archive', 'button'));
      expect(server.setStatus.mock.calls).toEqual([[{ itemId: 'bill', status: 'archived' }]]);
      let tree = screen();
      expect(titles(tree)).toEqual(['Museum trip slip', 'Half a scanned letter']);
      tree = await show(tree, 'Archived');
      expect(titles(tree)).toEqual(['Clinic invoice', 'Last year’s notice']);
      expect(text(card(tree, 'bill'))).not.toContain('Make the payment');
      expect(buttonNames(card(tree, 'bill'))).toEqual(['Reopen']);
    });

    it('CONTROL-AD6900CC3321 "Reopen" sends an archived notice back to Needs action', async () => {
      let tree: ReactNode = await show(screen(), 'Archived');
      expect(buttonNames(card(tree, 'old'))).toEqual(['Reopen']);
      await click(byName(card(tree, 'old'), 'Reopen', 'button'));
      expect(server.setStatus.mock.calls).toEqual([[{ itemId: 'old', status: 'needs_action' }]]);
      tree = screen();
      expect(titles(tree)).toEqual([]);
      tree = await show(tree, 'Needs action');
      expect(titles(tree)).toContain('Last year’s notice');
      // Reopened, its action and its reply are offered again.
      expect(buttonNames(card(tree, 'old'))).toEqual(['Remind me', 'Draft reply with AI', 'Mark done', 'Archive']);
    });

    it('CONTROL-1F42E5CD9655 CONTROL-8A0377F468AE both buttons of the slip being moved are disabled until the answer, and no other card’s are', async () => {
      const moving = deferred<{ ok: true }>();
      server.setStatus.mockImplementation(() => moving.promise);
      await click(byName(card(screen(), 'slip'), 'Mark done', 'button'));
      const tree = screen();
      expect(byName(card(tree, 'slip'), 'Mark done', 'button').props.disabled).toBe(true);
      expect(byName(card(tree, 'slip'), 'Archive', 'button').props.disabled).toBe(true);
      expect(byName(card(tree, 'bill'), 'Mark done', 'button').props.disabled).toBe(false);
      expect(byName(card(tree, 'bill'), 'Archive', 'button').props.disabled).toBe(false);
      moving.resolve({ ok: true });
      await settle();
      expect(byName(card(screen(), 'slip'), 'Archive', 'button').props.disabled).toBe(false);
    });

    it('CONTROL-1F42E5CD9655 CONTROL-8A0377F468AE CONTROL-AD6900CC3321 a move the server refuses or fails is said, the slip stays where it was, and its buttons come back', async () => {
      server.setStatus.mockImplementation(async () => ({ ok: false, error: t('errors.thatChangeWasNotSaved') }));
      await click(byName(card(screen(), 'slip'), 'Mark done', 'button'));
      expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);

      server.setStatus.mockImplementation(async () => { throw new Error('Could not update that paperwork'); });
      await click(byName(card(screen(), 'slip'), 'Archive', 'button'));
      expect(h.toasts.error[1]).toBe('Could not update that paperwork');
      let tree = screen();
      expect(titles(tree)).toEqual(['Museum trip slip', 'Clinic invoice', 'Half a scanned letter']);
      expect(byName(card(tree, 'slip'), 'Mark done', 'button').props.disabled).toBe(false);
      expect(byName(card(tree, 'slip'), 'Archive', 'button').props.disabled).toBe(false);

      server.setStatus.mockImplementation(async () => ({ ok: false, error: t('actions.paperworkNeedsYourCodeAgain'), stepUp: '/auth/step-up' }));
      tree = await show(tree, 'Archived');
      await click(byName(card(tree, 'old'), 'Reopen', 'button'));
      expect(h.toasts.error[2]).toBe(t('actions.paperworkNeedsYourCodeAgain'));
      expect(goTo.mock.calls).toEqual([[stepUpPath(HERE)]]);
      expect(titles(screen())).toEqual(['Last year’s notice']);
    });
  });

  describe('adding paperwork', () => {
    it('CONTROL-24B0649E4A04 "Add paperwork" opens the capture panel and the paste form, and as "Close" puts them away', async () => {
      let tree = screen();
      expect(composerIsOpen(tree)).toBe(false);
      expect(text(tree)).not.toContain(t('documentCapture.title'));
      expect(buttonNames(tree)).not.toContain('Close');

      await click(byName(tree, 'Add paperwork', 'button'));
      tree = screen();
      expect(composerIsOpen(tree)).toBe(true);
      expect(text(tree)).toContain(t('documentCapture.title'));
      expect(buttonNames(tree)).not.toContain('Add paperwork');

      await click(byName(tree, 'Close', 'button'));
      tree = screen();
      expect(composerIsOpen(tree)).toBe(false);
      expect(text(tree)).not.toContain(t('documentCapture.title'));
      expect(buttonNames(tree)).toContain('Add paperwork');
    });

    it('CONTROL-8C49CB5B7108 "Import linked document" is a link to the link-capture page', async () => {
      const link = byName(await openComposer(), 'Import linked document', 'a');
      expect(link.props.href).toBe('/capture/link');
      expect(existsSync('app/(app)/capture/link/page.tsx')).toBe(true);
    });

    it('CONTROL-CEE70B9AF7CA a captured file is uploaded with who it is from, and the inbox comes back to Needs action and re-reads', async () => {
      let tree: ReactNode = await show(screen(), 'Archived');
      await click(byName(tree, 'Add paperwork', 'button'));
      tree = screen();
      const picker = nodes(tree).filter((node) => node.type === 'input' && node.props.type === 'file');
      expect(picker).toHaveLength(1);
      expect(picker[0].props['aria-label']).toBe('Choose a file');
      const file = new File(['%PDF-1.7 trip'], 'trip-form.pdf', { type: 'application/pdf' });
      (picker[0].props.onChange as (event: unknown) => void)({ target: { files: [file], value: 'C:\\fakepath\\trip-form.pdf' } });
      tree = screen();
      expect(text(tree)).toContain('trip-form.pdf');
      const from = nodes(tree).filter((node) => node.type === 'input' && node.props.maxLength === 200);
      expect(from).toHaveLength(1);
      (from[0].props.onChange as (event: unknown) => void)({ target: { value: 'Coach Rivera' } });

      await click(byName(screen(), 'Capture paperwork', 'button'));
      expect(server.upload).toHaveBeenCalledTimes(1);
      expect(server.upload.mock.calls[0][0]).toMatchObject({ file, sender: 'Coach Rivera', familyId: h.app.familyId, userId: h.app.userId });
      expect(server.refresh).toHaveBeenCalledTimes(1);
      tree = screen();
      expect(text(tree)).toContain(t('documentCapture.saved'));
      expect(titles(tree)).toContain('Captured trip-form.pdf');
      expect(titles(tree)).not.toContain('Last year’s notice');
    });

    it('CONTROL-CEE70B9AF7CA a capture that fails says why, and the inbox neither re-reads nor leaves the chip it was on', async () => {
      server.upload.mockImplementation(async () => ({ ok: false, reason: 'empty_document', retryable: false }));
      let tree: ReactNode = await show(screen(), 'Archived');
      await click(byName(tree, 'Add paperwork', 'button'));
      const picker = nodes(screen()).filter((node) => node.type === 'input' && node.props.type === 'file');
      (picker[0].props.onChange as (event: unknown) => void)({ target: { files: [new File(['x'], 'blank.png', { type: 'image/png' })], value: '' } });
      await click(byName(screen(), 'Capture paperwork', 'button'));
      tree = screen();
      expect(text(nodes(tree).find((node) => node.props.role === 'alert'))).toBe(t('documentCapture.empty_document'));
      expect(server.refresh).not.toHaveBeenCalled();
      expect(titles(tree)).toEqual(['Last year’s notice']);
    });

    it('CONTROL-BD7C8A661887 the paste box is named by its label, "Paste the paperwork text"', async () => {
      const { label, area } = composer(await openComposer());
      expect(text(label)).toBe('Paste the paperwork text');
      expect(label.props.htmlFor).toBe('pw-text');
      expect(area.props.id).toBe(label.props.htmlFor);
    });

    it('CONTROL-DEFAF64551BC CONTROL-BB7C137075C1 CONTROL-649557B55535 CONTROL-C945166AEBB3 CONTROL-51AD11069174 a pasted letter and who it is from are saved by "Triage it"; the form closes, focus returns to "Add paperwork", and the letter is in the inbox', async () => {
      let tree: ReactNode = await openComposer();
      const { formNode, area, sender, submit } = composer(tree);
      expect(area.props.name).toBe('text');
      expect(area.props.required).toBe(true);
      expect(sender.props.name).toBe('sender');
      expect(sender.props.placeholder).toBe(t('paperwork.fromSchoolCoachClinicOptional'));
      expect(text(submit).trim()).toBe('Triage it');
      expect(submit.props.type).toBe('submit');
      expect(nodes(formNode.props.children as ReactNode)).toContain(submit);
      expect(submit.props['aria-disabled']).toBeUndefined();
      expect(submit.props.disabled).toBeUndefined();
      // The toggle the save hands focus back to.
      const focus = vi.fn();
      (byName(tree, 'Close', 'button').props.ref as { current: unknown }).current = { focus };

      const sent = await paste(tree, { text: 'Zoo trip: sign and return by Friday.', sender: 'Ms. Okafor' });
      expect(sent.preventDefault).toHaveBeenCalledTimes(1);
      expect(server.add).toHaveBeenCalledTimes(1);
      const fd = server.add.mock.calls[0][0] as FormValues;
      expect([fd.get('text'), fd.get('sender')]).toEqual(['Zoo trip: sign and return by Friday.', 'Ms. Okafor']);

      tree = screen();
      expect(composerIsOpen(tree)).toBe(false);
      expect(focus).toHaveBeenCalledTimes(1);
      expect(titles(tree)).toContain('Zoo trip: sign and return by Friday.');
      expect(text(tree)).toContain('from Ms. Okafor');
      expect(chipCount(tree, 'Needs action')).toBe('4');
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-51AD11069174 a letter pasted while another chip is open is shown: the inbox comes back to Needs action', async () => {
      let tree: ReactNode = await show(screen(), 'Archived');
      await click(byName(tree, 'Add paperwork', 'button'));
      tree = screen();
      expect(titles(tree)).toEqual(['Last year’s notice']);
      await paste(tree, { text: 'Recorder concert note', sender: 'Mr. Abara' });
      expect(server.add).toHaveBeenCalledTimes(1);
      tree = screen();
      expect(composerIsOpen(tree)).toBe(false);
      expect(titles(tree)).toContain('Recorder concert note');
      expect(titles(tree)).not.toContain('Last year’s notice');
    });

    it('CONTROL-DEFAF64551BC a refused paste leaves the reader on the chip they were on', async () => {
      server.add.mockImplementation(async () => ({ ok: false, error: t('actionRefusal.notAllowed') }));
      let tree: ReactNode = await show(screen(), 'Archived');
      await click(byName(tree, 'Add paperwork', 'button'));
      await paste(screen(), { text: 'Recorder concert note', sender: '' });
      tree = screen();
      expect(composerIsOpen(tree)).toBe(true);
      expect(titles(tree)).toEqual(['Last year’s notice']);
    });

    it('CONTROL-51AD11069174 a save that lands after the reader has moved on closes the form but does not pull their focus back', async () => {
      const tree = await openComposer();
      const focus = vi.fn();
      (byName(tree, 'Close', 'button').props.ref as { current: unknown }).current = { focus };
      await paste(tree, { text: 'Bake sale flyer', sender: '' }, 'elsewhere');
      expect(server.add).toHaveBeenCalledTimes(1);
      expect(composerIsOpen(screen())).toBe(false);
      expect(focus).not.toHaveBeenCalled();
    });

    it('CONTROL-BB7C137075C1 a paste of only spaces is refused as an empty required field and nothing is sent', async () => {
      const tree = await openComposer();
      const sent = await paste(tree, { text: '   \n ', sender: 'Ms. Okafor' });
      expect(sent.textarea.value).toBe('');
      expect(sent.textarea.reportValidity).toHaveBeenCalledTimes(1);
      expect(server.add).not.toHaveBeenCalled();
      expect(composerIsOpen(screen())).toBe(true);
    });

    it('CONTROL-C945166AEBB3 "Triage it" goes aria-disabled, not disabled, while the save runs, and a second press sends nothing more', async () => {
      const saving = deferred<{ ok: true }>();
      server.add.mockImplementation(() => saving.promise);
      let tree: ReactNode = await openComposer();
      await paste(tree, { text: 'Picture day order form', sender: '' });
      tree = screen();
      const { submit } = composer(tree);
      expect(submit.props['aria-disabled']).toBe(true);
      expect(submit.props.disabled).toBeUndefined();
      await paste(tree, { text: 'Picture day order form', sender: '' });
      expect(server.add).toHaveBeenCalledTimes(1);

      saving.resolve({ ok: true });
      await settle();
      expect(composerIsOpen(screen())).toBe(false);
    });

    it('CONTROL-DEFAF64551BC a refused paste says why and keeps the form open; a two-step refusal also goes to the code page and back', async () => {
      server.add.mockImplementation(async () => ({ ok: false, error: t('actionRefusal.notAllowed') }));
      let tree: ReactNode = await openComposer();
      await paste(tree, { text: 'Camp health form', sender: '' });
      expect(h.toasts.error).toEqual([t('actionRefusal.notAllowed')]);
      tree = screen();
      expect(composerIsOpen(tree)).toBe(true);
      expect(composer(tree).submit.props['aria-disabled']).toBeUndefined();
      expect(goTo).not.toHaveBeenCalled();

      server.add.mockImplementation(async () => ({ ok: false, error: t('actions.paperworkNeedsYourCodeAgain'), stepUp: '/auth/step-up' }));
      await paste(tree, { text: 'Camp health form', sender: '' });
      expect(h.toasts.error[1]).toBe(t('actions.paperworkNeedsYourCodeAgain'));
      expect(goTo.mock.calls).toEqual([[stepUpPath(HERE)]]);
      expect(composerIsOpen(screen())).toBe(true);
    });

    it('CONTROL-DEFAF64551BC a save that throws is said in the reader’s words, never React’s, and the form stays open to try again', async () => {
      const tree = await openComposer();
      server.add.mockImplementation(async () => { throw refusalError('duplicate key value violates unique constraint', 'duplicate'); });
      await paste(tree, { text: 'Camp health form', sender: '' });
      server.add.mockImplementation(async () => { throw new Error('Minified React error #441; visit https://react.dev/errors/441 for the full message'); });
      await paste(tree, { text: 'Camp health form', sender: '' });
      server.add.mockImplementation(async () => { throw new Error('Could not save that paperwork'); });
      await paste(tree, { text: 'Camp health form', sender: '' });
      expect(h.toasts.error).toEqual([t('actionRefusal.duplicate'), t('actionRefusal.notSaved'), 'Could not save that paperwork']);
      expect(composerIsOpen(screen())).toBe(true);
      // Released: the next press is sent.
      server.add.mockImplementation(async () => ({ ok: true }));
      await paste(tree, { text: 'Camp health form', sender: '' });
      expect(server.add).toHaveBeenCalledTimes(4);
      expect(composerIsOpen(screen())).toBe(false);
    });
  });
});
