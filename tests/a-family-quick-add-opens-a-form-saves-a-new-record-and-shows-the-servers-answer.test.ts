// components/family/quick-add.tsx — the generic "quick add" used by the family
// COO, digital twin, emergency and stress pages. A button opens it into a form
// built from a field list (text, textarea, date, number, select, member,
// checkbox); the form saves through the whitelisted createFamilyRecord server
// action and shows the server's answer inline: a pending Save, a "Saved" tick
// that closes the form, or the server's error. Journey telemetry (useJourney)
// records the flow as started, abandoned or completed.
//
// The REAL QuickAdd and the REAL useJourney, rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// server action, the router, the Supabase client (an InMemorySupabase that
// takes the telemetry rows), app context and the locale provider.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { byName, click, form, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const x = vi.hoisted(() => ({
  /** What escaped a transition: in the browser, the route error page. */
  escaped: [] as unknown[],
}));

// `useTransition` as React runs an async action: pending until the action's
// promise settles. The shared harness's version is never pending, and this
// form's Save is disabled while `pending`.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [running, setRunning] = react.useState(0);
      return [running > 0, (action: () => unknown) => {
        setRunning((n) => n + 1);
        void (async () => action())().catch((cause: unknown) => { x.escaped.push(cause); }).finally(() => setRunning((n) => n - 1));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const action = vi.hoisted(() => ({ createFamilyRecord: vi.fn() }));
vi.mock('@/lib/family/actions', () => action);

const { QuickAdd } = await import('@/components/family/quick-add');
type Field = Parameters<typeof QuickAdd>[0]['fields'][number];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const TABLE = 'family_stress_signals';
const FIELDS: Field[] = [
  { name: 'title', label: 'Title', required: true, placeholder: 'What happened' },
  { name: 'signal_type', label: 'Signal', type: 'select', required: true, options: [
    { value: 'poor_sleep', label: 'Poor sleep' },
    { value: 'travel', label: 'Travel' },
  ] },
  { name: 'member_id', label: 'Who', type: 'member' },
  { name: 'occurred_on', label: 'Date', type: 'date' },
  { name: 'intensity', label: 'Intensity', type: 'number', defaultValue: '5' },
  { name: 'notes', label: 'Notes', type: 'textarea', placeholder: 'Anything else' },
  { name: 'shared', label: 'Share with the family', type: 'checkbox' },
];
const MEMBERS = [{ id: 'member-1', display_name: 'Ada' }, { id: 'member-2', display_name: 'Ben' }];

let db: ReturnType<typeof createInMemorySupabase>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  h.db = db;
  h.calls = [];
  x.escaped = [];
  router.refresh.mockReset();
  action.createFamilyRecord.mockReset();
  action.createFamilyRecord.mockResolvedValue({ ok: true, id: 'signal-1' });
});
afterEach(() => { vi.restoreAllMocks(); });

const screen = (title = 'Log a signal') =>
  render(h.hooks, createElement(QuickAdd, { table: TABLE, title, fields: FIELDS, members: MEMBERS }));
const phases = () => db.table('journey_events').map((row) => row.phase);

async function openForm(): Promise<ReactNode> {
  await click(byName(screen(), /Log a signal/, 'button'));
  return screen();
}

/** The field a label names, checked to be the control that label is for. */
function field(tree: ReactNode, label: string): Node {
  const labels = nodes(tree).filter((node) => node.type === 'label'
    && text((node.props.children as ReactNode[])[0]).replace(' *', '') === label);
  expect(labels).toHaveLength(1);
  const control = nodes(labels[0].props.children as ReactNode)
    .find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  expect(control).toBeDefined();
  expect(labels[0].props.htmlFor).toBe(control!.props.id);
  return control!;
}

/** The options a select offers, as value → label. */
const options = (select: Node) => nodes(select.props.children as ReactNode)
  .filter((node) => node.type === 'option')
  .map((node) => [String(node.props.value), text(node)]);

/**
 * What the browser hands a form action: every named field's current value. A
 * field the member did not touch carries its default; a select can only carry
 * one of its options; a checkbox is present ("on") only when ticked.
 */
function formData(formNode: Node, typed: Record<string, string>, ticked: string[] = []): FormData {
  const data = new FormData();
  for (const node of nodes(formNode.props.children as ReactNode)) {
    const name = node.props.name;
    if (typeof name !== 'string') continue;
    if (node.props.type === 'checkbox') {
      if (ticked.includes(name)) data.set(name, 'on');
      continue;
    }
    const value = typed[name] ?? String(node.props.defaultValue ?? '');
    if (node.type === 'select') expect(options(node).map(([v]) => v)).toContain(value);
    data.set(name, value);
  }
  return data;
}

/**
 * Press Save: the form's own submit button submits the form. The handler reads
 * `new FormData(event.currentTarget)`, so that hands it the form's values; the
 * returned flag says whether the handler kept the browser from submitting.
 */
async function save(tree: ReactNode, typed: Record<string, string>, ticked: string[] = []): Promise<{ prevented: boolean }> {
  const formNode = form(tree);
  const button = byName(formNode, /Save/, 'button');
  expect(button.props.type).toBe('submit');
  expect(button.props.disabled).toBe(false);
  const data = formData(formNode, typed, ticked);
  const RealFormData = globalThis.FormData;
  let prevented = false;
  globalThis.FormData = function FormData() { return data; } as unknown as typeof globalThis.FormData;
  try {
    await (formNode.props.onSubmit as (event: unknown) => unknown)({ preventDefault() { prevented = true; }, currentTarget: {} });
  } finally {
    globalThis.FormData = RealFormData;
  }
  await settle();
  return { prevented };
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};

describe('the family quick add', () => {
  it('CONTROL-706012FBF45D the closed quick add is one button named by its title that opens the form and starts the journey', async () => {
    const closed = screen();
    expect(nodes(closed).filter((node) => node.type === 'form')).toHaveLength(0);
    const buttons = nodes(closed).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const opener = byName(closed, /Log a signal/, 'button');
    expect(opener).toBe(buttons[0]);
    expect(opener.props.type).toBe('button');
    expect(text(opener).trim()).toBe('Log a signal');
    expect(phases()).toEqual([]);

    await click(opener);
    const open = screen();
    const formNode = form(open);
    expect(text(nodes(formNode).find((node) => node.type === 'h3')).trim()).toBe('Log a signal');
    expect(phases()).toEqual(['started']);
    expect(action.createFamilyRecord).not.toHaveBeenCalled();
  });

  it('CONTROL-880B53C05559 the X button is named Cancel, closes the form without saving and records the journey as abandoned', async () => {
    const open = await openForm();
    const cancel = byName(open, t('quickAdd.cancel'), 'button');
    expect(t('quickAdd.cancel')).toBe('Cancel');
    expect(cancel.props.type).toBe('button');

    await click(cancel);
    const closed = screen();
    expect(nodes(closed).filter((node) => node.type === 'form')).toHaveLength(0);
    expect(byName(closed, /Log a signal/, 'button').props.type).toBe('button');
    expect(action.createFamilyRecord).not.toHaveBeenCalled();
    expect(phases()).toEqual(['started', 'abandoned']);
  });

  it('CONTROL-271FE57EA44A each label names its own field, marks a required one with an asterisk and makes the field required', async () => {
    const open = await openForm();
    const labels = nodes(form(open)).filter((node) => node.type === 'label');
    expect(labels.map((label) => text((label.props.children as ReactNode[])[0])))
      .toEqual(['Title *', 'Signal *', 'Who', 'Date', 'Intensity', 'Notes', 'Share with the family']);
    const title = field(open, 'Title');
    expect(title.props.id).toBe(`${TABLE}-title`);
    expect(title.props.name).toBe('title');
    expect(title.props.required).toBe(true);
    expect(field(open, 'Signal').props.required).toBe(true);
    expect(field(open, 'Date').props.required).toBeUndefined();
    // Ids are unique, so each label points at exactly one field.
    const ids = labels.map((label) => label.props.htmlFor);
    expect(new Set(ids).size).toBe(FIELDS.length);
  });

  it('CONTROL-E8BC2B687D98 a typed text, date and number field are saved as typed', async () => {
    const open = await openForm();
    const title = field(open, 'Title');
    expect(title.props.name).toBe('title');
    expect(title.props.type).toBe('text');
    expect(title.props.placeholder).toBe('What happened');
    const date = field(open, 'Date');
    expect(date.props.name).toBe('occurred_on');
    expect(date.props.type).toBe('date');
    const intensity = field(open, 'Intensity');
    expect(intensity.props.name).toBe('intensity');
    expect(intensity.props.type).toBe('number');
    expect(intensity.props.defaultValue).toBe('5');

    await save(open, { title: 'Late flight home', signal_type: 'travel', occurred_on: '2026-12-03', intensity: '8' });
    expect(action.createFamilyRecord).toHaveBeenCalledTimes(1);
    const [table, values] = action.createFamilyRecord.mock.calls[0];
    expect(table).toBe(TABLE);
    expect(values).toMatchObject({ title: 'Late flight home', occurred_on: '2026-12-03', intensity: '8' });
  });

  it('CONTROL-E8BC2B687D98 an untouched number field sends its default and a blank optional field is left out', async () => {
    const open = await openForm();
    expect(field(open, 'Intensity').props.defaultValue).toBe('5');
    await save(open, { title: 'Bad night', signal_type: 'poor_sleep' });
    const [, values] = action.createFamilyRecord.mock.calls[0];
    expect(values).toEqual({ title: 'Bad night', signal_type: 'poor_sleep', intensity: '5', shared: false });
    expect(values).not.toHaveProperty('notes');
    expect(values).not.toHaveProperty('occurred_on');
    expect(values).not.toHaveProperty('member_id');
  });

  it('CONTROL-27B376B8CD9B the notes textarea saves what was written in it', async () => {
    const open = await openForm();
    const notes = field(open, 'Notes');
    expect(notes.type).toBe('textarea');
    expect(notes.props.name).toBe('notes');
    expect(notes.props.placeholder).toBe('Anything else');
    await save(open, { title: 'Exam week', signal_type: 'poor_sleep', notes: 'Up past midnight three nights running' });
    expect(action.createFamilyRecord.mock.calls[0][1]).toMatchObject({ notes: 'Up past midnight three nights running' });
  });

  it('CONTROL-9D7634683456 the option select offers its options after an empty choice and saves the one picked', async () => {
    const open = await openForm();
    const signal = field(open, 'Signal');
    expect(signal.type).toBe('select');
    expect(signal.props.name).toBe('signal_type');
    expect(signal.props.defaultValue).toBe('');
    expect(options(signal)).toEqual([['', 'Select…'], ['poor_sleep', 'Poor sleep'], ['travel', 'Travel']]);
    await save(open, { title: 'Conference', signal_type: 'travel' });
    expect(action.createFamilyRecord.mock.calls[0][1]).toMatchObject({ signal_type: 'travel' });
  });

  it('CONTROL-38206F3EBB3A the member select offers the whole family or one member and saves the member picked', async () => {
    const open = await openForm();
    const who = field(open, 'Who');
    expect(who.type).toBe('select');
    expect(who.props.name).toBe('member_id');
    expect(who.props.defaultValue).toBe('');
    expect(options(who)).toEqual([['', t('quickAdd.wholeFamily')], ['member-1', 'Ada'], ['member-2', 'Ben']]);
    expect(t('quickAdd.wholeFamily')).toBe('Whole family');
    await save(open, { title: 'Big deadline', signal_type: 'travel', member_id: 'member-2' });
    expect(action.createFamilyRecord.mock.calls[0][1]).toMatchObject({ member_id: 'member-2' });
  });

  it('CONTROL-478608C66CEE the checkbox saves true when ticked and false when left clear', async () => {
    const open = await openForm();
    const shared = field(open, 'Share with the family');
    expect(shared.props.type).toBe('checkbox');
    expect(shared.props.name).toBe('shared');
    await save(open, { title: 'Ticked', signal_type: 'travel' }, ['shared']);
    expect(action.createFamilyRecord.mock.calls[0][1]).toMatchObject({ shared: true });

    resetHookSlots(h.hooks);
    const again = await openForm();
    await save(again, { title: 'Clear', signal_type: 'travel' });
    expect(action.createFamilyRecord.mock.calls[1][1]).toMatchObject({ shared: false });
  });

  it('CONTROL-1E19A9892C53 CONTROL-4C43B88FF598 Save is the form submit: pending while the server works, then Saved, the page refreshes and the form closes', async () => {
    const reply = deferred<{ ok: true; id: string }>();
    action.createFamilyRecord.mockReturnValueOnce(reply.promise);
    const open = await openForm();
    const formNode = form(open);
    const saveButton = byName(formNode, 'Save', 'button');
    expect(saveButton.props.type).toBe('submit');
    expect(saveButton.props.disabled).toBe(false);

    await save(open, { title: 'Storm', signal_type: 'travel' });
    const pending = screen();
    const busy = byName(pending, 'Save', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(router.refresh).not.toHaveBeenCalled();

    reply.resolve({ ok: true, id: 'signal-1' });
    await settle();
    const saved = screen();
    const done = byName(saved, 'Saved', 'button');
    expect(done.props.disabled).toBe(true);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(phases()).toEqual(['started', 'completed']);

    await new Promise((resolve) => setTimeout(resolve, 850));
    const closed = screen();
    expect(nodes(closed).filter((node) => node.type === 'form')).toHaveLength(0);
    expect(byName(closed, /Log a signal/, 'button').props.type).toBe('button');
    expect(x.escaped).toEqual([]);
  });

  it('CONTROL-1E19A9892C53 CONTROL-4C43B88FF598 a save the server refuses shows its reason, keeps the form open and lets Save be pressed again', async () => {
    action.createFamilyRecord.mockResolvedValueOnce({ ok: false, error: 'Only parents and adults can change this.' });
    const open = await openForm();
    await save(open, { title: 'Refused', signal_type: 'travel' });
    const refused = screen();
    const alert = nodes(refused).find((node) => node.props.role === 'alert');
    expect(text(alert).trim()).toBe('Only parents and adults can change this.');
    expect(form(refused)).toBeDefined();
    expect(byName(refused, 'Save', 'button').props.disabled).toBe(false);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(phases()).toEqual(['started']);

    // A second, accepted save clears the error.
    await save(refused, { title: 'Refused', signal_type: 'travel' });
    const accepted = screen();
    expect(nodes(accepted).filter((node) => node.props.role === 'alert')).toHaveLength(0);
    expect(byName(accepted, 'Saved', 'button').props.disabled).toBe(true);
    expect(action.createFamilyRecord).toHaveBeenCalledTimes(2);
  });

  it('CONTROL-1E19A9892C53 a save the server refuses keeps what the member typed in the form', async () => {
    // React 19 resets every uncontrolled field of a form whose `action` is a
    // function the moment it is submitted (react-dom startHostTransition ->
    // requestFormReset), so a refused save would show its error over an empty
    // form. The form submits through onSubmit and keeps the browser's own
    // submission (and React's reset) from running.
    action.createFamilyRecord.mockResolvedValueOnce({ ok: false, error: 'Title is too long.' });
    const open = await openForm();
    const formNode = form(open);
    expect(typeof formNode.props.action).not.toBe('function');
    const { prevented } = await save(open, { title: 'A very long title', signal_type: 'travel', notes: 'Kept' });
    expect(prevented).toBe(true);
    expect(action.createFamilyRecord.mock.calls[0][1]).toMatchObject({ title: 'A very long title', notes: 'Kept' });
    const refused = screen();
    expect(text(nodes(refused).find((node) => node.props.role === 'alert')).trim()).toBe('Title is too long.');
    // The same form element stays mounted with the member's fields in it.
    expect(field(refused, 'Title').props.name).toBe('title');
    expect(field(refused, 'Notes').props.name).toBe('notes');
  });

  it('CONTROL-1E19A9892C53 CONTROL-4C43B88FF598 a save that cannot reach the server says so in the form and leaves Save usable', async () => {
    action.createFamilyRecord.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const open = await openForm();
    await save(open, { title: 'Offline', signal_type: 'travel' });
    // Nothing escapes to the route error page.
    expect(x.escaped).toEqual([]);
    const failed = screen();
    const alert = nodes(failed).find((node) => node.props.role === 'alert');
    expect(text(alert).trim()).toBe(t('quickAdd.couldNotReachServer'));
    expect(t('quickAdd.couldNotReachServer')).toBe('Could not save. Check your connection and try again.');
    expect(form(failed)).toBeDefined();
    expect(byName(failed, 'Save', 'button').props.disabled).toBe(false);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(phases()).toEqual(['started']);

    // Once the connection is back, the same Save goes through.
    await save(failed, { title: 'Offline', signal_type: 'travel' });
    const saved = screen();
    expect(nodes(saved).filter((node) => node.props.role === 'alert')).toHaveLength(0);
    expect(byName(saved, 'Saved', 'button').props.disabled).toBe(true);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});
