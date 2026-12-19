// components/concierge/run-controls.tsx — the human levers over a Bubaly run on
// /dashboard/concierge/runs/[id]: pause, resume, cancel (asked once), try a
// failed step again, and change a step's inputs before it runs.
//
// The page decides who sees what and passes it down as two flags: `canControl`
// (a manager or the person who asked: pause / resume / cancel) and `canManage`
// (a manager: re-run and edit). The server re-checks both in
// lib/ai/runs/controls.ts; what is tested here is what the component offers and
// what each control sends.
//
// The real RunControls, rendered with tests/helpers/module-harness.tsx. Only
// the module boundaries are mocked: the server action, the router, the toast.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { EditableStep, EditStepAction, FailedStep } from '@/components/concierge/run-controls';
import type { controlRunAction as ControlRunAction } from '@/app/(app)/dashboard/concierge/run-actions';
import type { RunState } from '@/lib/ai/runs/states';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const boundary = vi.hoisted(() => ({
  control: vi.fn<typeof ControlRunAction>(),
  refresh: vi.fn<() => void>(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: boundary.refresh }) }));
vi.mock('@/app/(app)/dashboard/concierge/run-actions', () => ({ controlRunAction: boundary.control }));

const { RunControls } = await import('@/components/concierge/run-controls');

const RUN = 'run-77';
const FAILED: FailedStep[] = [
  { id: 'step-notify', description: 'Text the carpool group' },
  { id: 'step-remind', description: 'Remind Sam at 7am' },
];
const EDITABLE: EditableStep[] = [
  {
    id: 'step-event', description: 'Add soccer practice to the calendar',
    fields: [
      { key: 'title', label: 'Title', value: 'Soccer practice', type: 'text' },
      { key: 'duration_minutes', label: 'Duration minutes', value: 60, type: 'number' },
      { key: 'all_day', label: 'All day', value: false, type: 'boolean' },
    ],
  },
  {
    id: 'step-list', description: 'Put shin guards on the shopping list',
    fields: [{ key: 'item', label: 'Item', value: 'Shin guards', type: 'text' }],
  },
];

const editStep = vi.fn<EditStepAction>();

type Setup = { state?: RunState; canControl?: boolean; canManage?: boolean; failedSteps?: FailedStep[]; editableSteps?: EditableStep[] };
let setup: Required<Setup>;

function mount(next: Setup = {}): ReactNode {
  setup = { state: 'executing', canControl: true, canManage: true, failedSteps: [], editableSteps: [], ...next };
  return screen();
}
/** The component as it stands now, with whatever state the last handler left. */
function screen(): ReactNode {
  return render(h.hooks, createElement(RunControls, { runId: RUN, onEditStep: editStep, ...setup }));
}

const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const buttonNames = (tree: ReactNode) => buttons(tree).map((node) => (node.props['aria-label'] as string | undefined) ?? text(node).trim());
const dialogs = (tree: ReactNode, name: string) => nodes(tree).filter((node) => node.props.role === 'dialog' && node.props['aria-label'] === name);
function dialog(tree: ReactNode, name: string): Node {
  const found = dialogs(tree, name);
  expect(found).toHaveLength(1);
  return found[0];
}
/** The one input a visible label names. */
function fieldLabelled(tree: ReactNode, label: string): Node {
  const labels = nodes(tree).filter((node) => node.type === 'label' && text(node).trim() === label);
  expect(labels).toHaveLength(1);
  const inputs = nodes(labels[0]).filter((node) => node.type === 'input');
  expect(inputs).toHaveLength(1);
  return inputs[0];
}
const type = (field: Node, value: string) => (field.props.onChange as (event: unknown) => void)({ target: { value } });
const tick = (field: Node, checked: boolean) => (field.props.onChange as (event: unknown) => void)({ target: { checked } });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const done = (action: 'pause' | 'resume' | 'cancel' | 'rerun', detail: string, state = 'ready') =>
  ({ ok: true as const, data: { action, state, detail } });

async function openEdit(description: string): Promise<ReactNode> {
  await click(byName(screen(), `Edit: ${description}`, 'button'));
  return screen();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  boundary.control.mockReset();
  boundary.refresh.mockReset();
  editStep.mockReset();
});

describe('who is offered which control', () => {
  it('offers nothing to a member who neither asked for the run nor manages the family', () => {
    expect(mount({ canControl: false, canManage: false, failedSteps: FAILED, editableSteps: EDITABLE })).toBeNull();
  });

  it('offers the person who asked pause and cancel, and keeps re-run and edit for a manager', () => {
    const tree = mount({ canControl: true, canManage: false, failedSteps: FAILED, editableSteps: EDITABLE });
    expect(buttonNames(tree)).toEqual(['Pause', 'Cancel']);
    expect(nodes(tree).filter((node) => node.type === 'details')).toHaveLength(0);
    expect(text(tree)).not.toContain('Something did not go through');
  });

  it('offers a finished run no pause, resume or cancel, and a cancelled run nothing at all', () => {
    expect(buttonNames(mount({ state: 'failed', failedSteps: FAILED, editableSteps: EDITABLE }))).toEqual([
      'Try again: Text the carpool group', 'Try again: Remind Sam at 7am',
      'Edit: Add soccer practice to the calendar', 'Edit: Put shin guards on the shopping list',
    ]);
    expect(mount({ state: 'completed', editableSteps: EDITABLE })).toBeNull();
    expect(mount({ state: 'cancelled', failedSteps: FAILED, editableSteps: EDITABLE })).toBeNull();
    // A run mid-verification cannot be paused, but it can still be cancelled.
    expect(buttonNames(mount({ state: 'verifying' }))).toEqual(['Cancel']);
  });
});

describe('pause, resume and cancel', () => {
  it('CONTROL-CDAB36DC8242 the Pause button pauses the run, holds every control while it waits, then toasts the answer and refreshes the page', async () => {
    const answer = deferred<Awaited<ReturnType<typeof ControlRunAction>>>();
    boundary.control.mockReturnValue(answer.promise);
    const tree = mount({ state: 'executing', failedSteps: FAILED, editableSteps: EDITABLE });
    expect(allByName(tree, 'Resume', 'button')).toHaveLength(0);
    const pause = byName(tree, 'Pause', 'button');
    expect(pause.props.disabled).toBe(false);

    await click(pause);
    expect(boundary.control).toHaveBeenCalledTimes(1);
    expect(boundary.control).toHaveBeenCalledWith(RUN, 'pause', {});
    const waiting = screen();
    expect(byName(waiting, 'Pause', 'button').props['data-loading']).toBe(true);
    expect(buttons(waiting)).toHaveLength(6);
    expect(buttons(waiting).map((node) => node.props.disabled)).toEqual([true, true, true, true, true, true]);
    // A second press while the first is out does not send a second request.
    await click(byName(waiting, 'Pause', 'button'));
    expect(boundary.control).toHaveBeenCalledTimes(1);
    expect(boundary.refresh).not.toHaveBeenCalled();

    answer.resolve(done('pause', 'Paused. Nothing else will run until you resume.', 'paused'));
    await settle();
    expect(h.toasts).toEqual({ success: ['Paused. Nothing else will run until you resume.'], error: [] });
    expect(boundary.refresh).toHaveBeenCalledTimes(1);
    const after = screen();
    expect(byName(after, 'Pause', 'button').props).toMatchObject({ disabled: false, 'data-loading': false });
  });

  it('CONTROL-CDAB36DC8242 a refused pause shows the server reason, does not refresh, and gives the button back', async () => {
    boundary.control.mockResolvedValue({ ok: false, error: 'Only the person who asked or a parent can pause this.', code: 'forbidden' });
    await click(byName(mount({ state: 'ready' }), 'Pause', 'button'));
    expect(h.toasts).toEqual({ success: [], error: ['Only the person who asked or a parent can pause this.'] });
    expect(boundary.refresh).not.toHaveBeenCalled();
    expect(byName(screen(), 'Pause', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-B1DAD80A5DB4 the Resume button appears only on a paused run, resumes it, and reports a refusal', async () => {
    boundary.control.mockResolvedValueOnce(done('resume', 'Resumed. Bubaly is picking up where it stopped.'));
    const tree = mount({ state: 'paused' });
    expect(buttonNames(tree)).toEqual(['Resume', 'Cancel']);

    await click(byName(tree, 'Resume', 'button'));
    expect(boundary.control).toHaveBeenCalledTimes(1);
    expect(boundary.control).toHaveBeenCalledWith(RUN, 'resume', {});
    expect(h.toasts.success).toEqual(['Resumed. Bubaly is picking up where it stopped.']);
    expect(boundary.refresh).toHaveBeenCalledTimes(1);

    boundary.control.mockResolvedValueOnce({ ok: false, error: 'Ask Bubaly is not available for your family.', code: 'plan_required' });
    await click(byName(screen(), 'Resume', 'button'));
    expect(h.toasts.error).toEqual(['Ask Bubaly is not available for your family.']);
    expect(boundary.refresh).toHaveBeenCalledTimes(1);
    expect(byName(screen(), 'Resume', 'button').props).toMatchObject({ disabled: false, 'data-loading': false });
  });

  it('CONTROL-31E9D046744C the Cancel button asks first: it opens the confirmation and cancels nothing by itself', async () => {
    const tree = mount({ state: 'awaiting_approval' });
    expect(dialogs(tree, 'Cancel this?')).toHaveLength(0);
    await click(byName(tree, 'Cancel', 'button'));
    const asked = dialog(screen(), 'Cancel this?');
    expect(buttonNames(asked)).toEqual(['Keep going', 'Cancel the run']);
    expect(boundary.control).not.toHaveBeenCalled();
  });

  it('CONTROL-5E35118F3FA4 the confirmation closes through its own close (Escape, the X, the backdrop) without cancelling, but not while the cancel is being sent', async () => {
    await click(byName(mount(), 'Cancel', 'button'));
    (dialog(screen(), 'Cancel this?').props.onClose as () => void)();
    expect(dialogs(screen(), 'Cancel this?')).toHaveLength(0);
    expect(boundary.control).not.toHaveBeenCalled();

    // Open again and send the cancel: until it answers the dialog stays put.
    const answer = deferred<Awaited<ReturnType<typeof ControlRunAction>>>();
    boundary.control.mockReturnValue(answer.promise);
    await click(byName(screen(), 'Cancel', 'button'));
    await click(byName(dialog(screen(), 'Cancel this?'), 'Cancel the run', 'button'));
    (dialog(screen(), 'Cancel this?').props.onClose as () => void)();
    const sending = dialog(screen(), 'Cancel this?');
    expect(byName(sending, 'Keep going', 'button').props.disabled).toBe(true);
    expect(byName(sending, 'Cancel the run', 'button').props).toMatchObject({ disabled: true, 'data-loading': true });

    answer.resolve(done('cancel', 'Cancelled.', 'cancelled'));
    await settle();
    expect(dialogs(screen(), 'Cancel this?')).toHaveLength(0);
  });

  it('CONTROL-1172C03522D7 Keep going closes the confirmation and leaves the run alone', async () => {
    await click(byName(mount(), 'Cancel', 'button'));
    const keep = byName(dialog(screen(), 'Cancel this?'), 'Keep going', 'button');
    expect(keep.props.disabled).toBe(false);
    await click(keep);
    expect(dialogs(screen(), 'Cancel this?')).toHaveLength(0);
    expect(boundary.control).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(boundary.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-4719CB32924A Cancel the run cancels it, closes the confirmation, toasts the answer and refreshes; a refusal is shown instead', async () => {
    boundary.control.mockResolvedValueOnce(done('cancel', 'Cancelled. What was already done stays done.', 'cancelled'));
    await click(byName(mount({ state: 'blocked' }), 'Cancel', 'button'));
    await click(byName(dialog(screen(), 'Cancel this?'), 'Cancel the run', 'button'));
    expect(boundary.control).toHaveBeenCalledTimes(1);
    expect(boundary.control).toHaveBeenCalledWith(RUN, 'cancel', {});
    expect(dialogs(screen(), 'Cancel this?')).toHaveLength(0);
    expect(h.toasts).toEqual({ success: ['Cancelled. What was already done stays done.'], error: [] });
    expect(boundary.refresh).toHaveBeenCalledTimes(1);

    boundary.control.mockResolvedValueOnce({ ok: false, error: 'This run already finished.', code: 'conflict' });
    await click(byName(screen(), 'Cancel', 'button'));
    await click(byName(dialog(screen(), 'Cancel this?'), 'Cancel the run', 'button'));
    expect(h.toasts.error).toEqual(['This run already finished.']);
    expect(boundary.refresh).toHaveBeenCalledTimes(1);
    expect(byName(screen(), 'Cancel', 'button').props.disabled).toBe(false);
  });
});

describe('a step that failed', () => {
  it('CONTROL-CBBC6DDDD0B7 only the step being retried shows as working; the other failed step is held but not spinning', async () => {
    const answer = deferred<Awaited<ReturnType<typeof ControlRunAction>>>();
    boundary.control.mockReturnValue(answer.promise);
    await click(byName(mount({ state: 'failed', failedSteps: FAILED }), 'Try again: Remind Sam at 7am', 'button'));
    const waiting = screen();
    expect(byName(waiting, 'Try again: Remind Sam at 7am', 'button').props).toMatchObject({ disabled: true, 'data-loading': true });
    expect(byName(waiting, 'Try again: Text the carpool group', 'button').props).toMatchObject({ disabled: true, 'data-loading': false });

    answer.resolve(done('rerun', 'Trying that step again.'));
    await settle();
    const after = screen();
    expect(byName(after, 'Try again: Remind Sam at 7am', 'button').props).toMatchObject({ disabled: false, 'data-loading': false });
    expect(byName(after, 'Try again: Text the carpool group', 'button').props).toMatchObject({ disabled: false, 'data-loading': false });
  });

  it('CONTROL-CBBC6DDDD0B7 each Try again button is named for its step and re-runs that step only', async () => {
    boundary.control.mockResolvedValueOnce(done('rerun', 'Trying that step again.'));
    const tree = mount({ state: 'partially_completed', failedSteps: FAILED });
    expect(text(tree)).toContain('Something did not go through');
    expect(buttonNames(tree)).toEqual(['Try again: Text the carpool group', 'Try again: Remind Sam at 7am']);
    expect(text(byName(tree, 'Try again: Remind Sam at 7am', 'button')).trim()).toBe('Try again');

    await click(byName(tree, 'Try again: Remind Sam at 7am', 'button'));
    expect(boundary.control).toHaveBeenCalledTimes(1);
    expect(boundary.control).toHaveBeenCalledWith(RUN, 'rerun', { stepId: 'step-remind' });
    expect(h.toasts.success).toEqual(['Trying that step again.']);
    expect(boundary.refresh).toHaveBeenCalledTimes(1);

    boundary.control.mockResolvedValueOnce({ ok: false, error: 'That step already ran.', code: 'conflict' });
    await click(byName(screen(), 'Try again: Text the carpool group', 'button'));
    expect(boundary.control).toHaveBeenLastCalledWith(RUN, 'rerun', { stepId: 'step-notify' });
    expect(h.toasts.error).toEqual(['That step already ran.']);
    expect(boundary.refresh).toHaveBeenCalledTimes(1);
    expect(byName(screen(), 'Try again: Text the carpool group', 'button').props.disabled).toBe(false);
  });
});

describe('a request that never gets an answer', () => {
  const dropped = () => Promise.reject(new TypeError('Failed to fetch'));

  it('CONTROL-CDAB36DC8242 a pause that cannot reach the server says so and gives every button back', async () => {
    boundary.control.mockImplementation(dropped);
    await click(byName(mount({ state: 'executing', failedSteps: FAILED }), 'Pause', 'button'));
    expect(boundary.control).toHaveBeenCalledWith(RUN, 'pause', {});
    expect(h.toasts).toEqual({ success: [], error: ['Something went wrong'] });
    expect(boundary.refresh).not.toHaveBeenCalled();
    const after = screen();
    expect(buttons(after)).toHaveLength(4);
    expect(buttons(after).map((node) => [node.props.disabled, node.props['data-loading']])).toEqual([[false, false], [false, false], [false, false], [false, false]]);
  });

  it('CONTROL-4719CB32924A a cancel that cannot reach the server says so and does not leave the confirmation stuck open', async () => {
    boundary.control.mockImplementation(dropped);
    await click(byName(mount(), 'Cancel', 'button'));
    await click(byName(dialog(screen(), 'Cancel this?'), 'Cancel the run', 'button'));
    expect(h.toasts).toEqual({ success: [], error: ['Something went wrong'] });
    expect(boundary.refresh).not.toHaveBeenCalled();
    const after = screen();
    expect(dialogs(after, 'Cancel this?')).toHaveLength(0);
    expect(byName(after, 'Cancel', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-80DE4282BEEC an edit that cannot reach the server says so and keeps the dialog open, with what was typed, ready to send again', async () => {
    editStep.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')));
    mount({ editableSteps: EDITABLE });
    type(fieldLabelled(await openEdit('Put shin guards on the shopping list'), 'Item'), 'Shin guards, size S');
    await submit(form(screen()));
    expect(h.toasts).toEqual({ success: [], error: ['Something went wrong'] });
    expect(boundary.refresh).not.toHaveBeenCalled();
    const still = dialog(screen(), 'Change this step');
    expect(fieldLabelled(still, 'Item').props.value).toBe('Shin guards, size S');
    expect(byName(still, 'Save & continue', 'button').props).toMatchObject({ disabled: false, 'data-loading': false });
    expect(byName(still, 'Cancel', 'button').props.disabled).toBe(false);

    editStep.mockResolvedValueOnce({ ok: true, data: { requeuedSteps: 1 } });
    await submit(form(screen()));
    expect(editStep).toHaveBeenLastCalledWith('step-list', { item: 'Shin guards, size S' });
    expect(dialogs(screen(), 'Change this step')).toHaveLength(0);
    expect(h.toasts.success).toEqual(['Saved — Bubaly will redo that step.']);
  });
});

describe('changing a step', () => {
  it('CONTROL-2F55BD184982 the "Change a step" disclosure is a native summary that holds one Edit row per editable step', () => {
    const tree = mount({ editableSteps: EDITABLE });
    const disclosures = nodes(tree).filter((node) => node.type === 'details');
    expect(disclosures).toHaveLength(1);
    const inside = nodes(disclosures[0].props.children as ReactNode);
    const summaries = inside.filter((node) => node.type === 'summary');
    expect(summaries).toHaveLength(1);
    expect(inside[0]).toBe(summaries[0]);
    expect(text(summaries[0]).trim()).toBe('Change a step');
    expect(String(summaries[0].props.className)).toContain('focus-ring');
    expect(inside.filter((node) => node.type === 'li').map((row) => text(row))).toEqual([
      'Add soccer practice to the calendarEdit', 'Put shin guards on the shopping listEdit',
    ]);
  });

  it('CONTROL-30F2935BAC46 each Edit button is named for its step and opens that step in the edit dialog', async () => {
    const tree = mount({ editableSteps: EDITABLE });
    expect(buttonNames(tree)).toEqual(['Pause', 'Cancel', 'Edit: Add soccer practice to the calendar', 'Edit: Put shin guards on the shopping list']);
    expect(dialogs(tree, 'Change this step')).toHaveLength(0);

    await click(byName(tree, 'Edit: Put shin guards on the shopping list', 'button'));
    const second = dialog(screen(), 'Change this step');
    expect(nodes(second).filter((node) => node.type === 'label').map((label) => text(label))).toEqual(['Item']);
    expect(fieldLabelled(second, 'Item').props.value).toBe('Shin guards');
    expect(editStep).not.toHaveBeenCalled();
  });

  it('CONTROL-30F2935BAC46 the other Edit button opens the other step', async () => {
    mount({ editableSteps: EDITABLE });
    const first = dialog(await openEdit('Add soccer practice to the calendar'), 'Change this step');
    expect(nodes(first).filter((node) => node.type === 'label').map((label) => text(label))).toEqual(['Title', 'Duration minutes', 'All day']);
  });

  it('CONTROL-D8E5296E2388 the edit dialog closes through its own close without saving, but not while the save is being sent', async () => {
    mount({ editableSteps: EDITABLE });
    (dialog(await openEdit('Put shin guards on the shopping list'), 'Change this step').props.onClose as () => void)();
    expect(dialogs(screen(), 'Change this step')).toHaveLength(0);
    expect(editStep).not.toHaveBeenCalled();

    const answer = deferred<Awaited<ReturnType<EditStepAction>>>();
    editStep.mockReturnValue(answer.promise);
    const open = await openEdit('Put shin guards on the shopping list');
    await submit(form(open));
    (dialog(screen(), 'Change this step').props.onClose as () => void)();
    expect(dialogs(screen(), 'Change this step')).toHaveLength(1);

    answer.resolve({ ok: true, data: { requeuedSteps: 1 } });
    await settle();
    expect(dialogs(screen(), 'Change this step')).toHaveLength(0);
  });

  it('CONTROL-AADFE7449658 a text field shows the step value, takes what is typed, and is saved as text', async () => {
    editStep.mockResolvedValue({ ok: true, data: { requeuedSteps: 1 } });
    mount({ editableSteps: EDITABLE });
    const title = fieldLabelled(await openEdit('Add soccer practice to the calendar'), 'Title');
    expect(title.props).toMatchObject({ type: 'text', value: 'Soccer practice', id: 'field' });
    expect(title.props.inputMode).toBeUndefined();

    type(title, 'Soccer scrimmage at Hale Field');
    const typed = screen();
    expect(fieldLabelled(typed, 'Title').props.value).toBe('Soccer scrimmage at Hale Field');
    await submit(form(typed));
    expect(editStep).toHaveBeenCalledTimes(1);
    expect(editStep).toHaveBeenCalledWith('step-event', { title: 'Soccer scrimmage at Hale Field' });
  });

  it('CONTROL-AADFE7449658 a number field has a decimal keypad, is saved as a number, and a blanked one keeps the stored value', async () => {
    editStep.mockResolvedValue({ ok: true, data: { requeuedSteps: 1 } });
    mount({ editableSteps: EDITABLE });
    const minutes = fieldLabelled(await openEdit('Add soccer practice to the calendar'), 'Duration minutes');
    expect(minutes.props).toMatchObject({ type: 'number', inputMode: 'decimal', step: 'any', value: '60' });

    type(minutes, '92.5');
    const typed = screen();
    expect(fieldLabelled(typed, 'Duration minutes').props.value).toBe('92.5');
    await submit(form(typed));
    expect(editStep).toHaveBeenCalledTimes(1);
    expect(editStep).toHaveBeenLastCalledWith('step-event', { duration_minutes: 92.5 });

    // Blank is not zero and not NaN: the field is left out and the server keeps what it has.
    const again = await openEdit('Add soccer practice to the calendar');
    type(fieldLabelled(again, 'Duration minutes'), '');
    await submit(form(screen()));
    expect(editStep).toHaveBeenCalledTimes(2);
    expect(editStep).toHaveBeenLastCalledWith('step-event', {});
  });

  it('CONTROL-DADDEAB82F5F CONTROL-94BE41886F94 a yes/no field is a checkbox inside the label that names it, and ticking it is saved as true', async () => {
    editStep.mockResolvedValue({ ok: true, data: { requeuedSteps: 1 } });
    mount({ editableSteps: EDITABLE });
    const box = fieldLabelled(await openEdit('Add soccer practice to the calendar'), 'All day');
    expect(box.props).toMatchObject({ type: 'checkbox', checked: false });

    tick(box, true);
    const ticked = screen();
    expect(fieldLabelled(ticked, 'All day').props.checked).toBe(true);
    await submit(form(ticked));
    expect(editStep).toHaveBeenCalledTimes(1);
    expect(editStep).toHaveBeenCalledWith('step-event', { all_day: true });
  });

  it('CONTROL-F5B8B80B6FBE the form sends only the fields that were changed, each in its own type', async () => {
    editStep.mockResolvedValue({ ok: true, data: { requeuedSteps: 1 } });
    mount({ editableSteps: EDITABLE });
    const open = await openEdit('Add soccer practice to the calendar');
    expect(text(open)).toContain('Bubaly will redo this step with your changes, and anything that depends on it.');
    type(fieldLabelled(open, 'Title'), 'Indoor practice');
    tick(fieldLabelled(screen(), 'All day'), true);
    const changed = screen();
    expect(fieldLabelled(changed, 'Duration minutes').props.value).toBe('60');

    const prevented = vi.fn();
    await (form(changed).props.onSubmit as (event: unknown) => unknown)({ preventDefault: prevented });
    await settle();
    expect(prevented).toHaveBeenCalledTimes(1);
    expect(editStep).toHaveBeenCalledTimes(1);
    expect(editStep).toHaveBeenCalledWith('step-event', { title: 'Indoor practice', all_day: true });
  });

  it('CONTROL-5DC5E195C849 the dialog Cancel button closes the edit without saving anything', async () => {
    mount({ editableSteps: EDITABLE });
    const open = dialog(await openEdit('Put shin guards on the shopping list'), 'Change this step');
    type(fieldLabelled(open, 'Item'), 'Shin guards, size M');
    const cancel = byName(dialog(screen(), 'Change this step'), 'Cancel', 'button');
    expect(cancel.props).toMatchObject({ type: 'button', disabled: false });
    await click(cancel);
    expect(dialogs(screen(), 'Change this step')).toHaveLength(0);
    expect(editStep).not.toHaveBeenCalled();
    expect(boundary.refresh).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-CA7E52C8A713 the Save & continue button is the form submit, and is held and relabelled while the save is out', async () => {
    const answer = deferred<Awaited<ReturnType<EditStepAction>>>();
    editStep.mockReturnValue(answer.promise);
    mount({ editableSteps: EDITABLE });
    const open = await openEdit('Put shin guards on the shopping list');
    const openForm = form(open);
    const save = byName(openForm, 'Save & continue', 'button');
    expect(save.props).toMatchObject({ type: 'submit', disabled: false });
    expect(nodes(openForm).filter((node) => node.type === 'button' && node.props.type === 'submit')).toEqual([save]);

    type(fieldLabelled(open, 'Item'), 'Shin guards, size M');
    await submit(form(screen()));
    const sending = dialog(screen(), 'Change this step');
    expect(byName(sending, 'Saving…', 'button').props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
    expect(byName(sending, 'Cancel', 'button').props.disabled).toBe(true);
    // A second submit while the first is out is not sent.
    await submit(form(screen()));
    expect(editStep).toHaveBeenCalledTimes(1);

    answer.resolve({ ok: true, data: { requeuedSteps: 1 } });
    await settle();
    expect(editStep).toHaveBeenCalledWith('step-list', { item: 'Shin guards, size M' });
    expect(dialogs(screen(), 'Change this step')).toHaveLength(0);
  });

  it('CONTROL-80DE4282BEEC a saved edit closes the dialog, says how many steps Bubaly will redo, and refreshes the page', async () => {
    mount({ editableSteps: EDITABLE });
    const sentences: string[] = [];
    for (const requeuedSteps of [1, 2, 4]) {
      editStep.mockResolvedValueOnce({ ok: true, data: { requeuedSteps } });
      const open = await openEdit('Put shin guards on the shopping list');
      type(fieldLabelled(open, 'Item'), `Shin guards x${requeuedSteps}`);
      await submit(form(screen()));
      expect(editStep).toHaveBeenLastCalledWith('step-list', { item: `Shin guards x${requeuedSteps}` });
      expect(dialogs(screen(), 'Change this step')).toHaveLength(0);
      sentences.push(h.toasts.success[h.toasts.success.length - 1]);
    }
    expect(sentences).toEqual([
      'Saved — Bubaly will redo that step.',
      'Saved — Bubaly will redo that step and the one after it.',
      'Saved — Bubaly will redo that step and the 3 after it.',
    ]);
    expect(h.toasts.error).toEqual([]);
    expect(boundary.refresh).toHaveBeenCalledTimes(3);
  });

  it('CONTROL-80DE4282BEEC a refused edit shows the reason and keeps the dialog open with what was typed, ready to send again', async () => {
    editStep.mockResolvedValueOnce({ ok: false, error: 'That step already ran, so it cannot be changed.', code: 'conflict' });
    mount({ editableSteps: EDITABLE });
    type(fieldLabelled(await openEdit('Put shin guards on the shopping list'), 'Item'), 'Shin guards, size L');
    await submit(form(screen()));
    expect(h.toasts).toEqual({ success: [], error: ['That step already ran, so it cannot be changed.'] });
    expect(boundary.refresh).not.toHaveBeenCalled();
    const still = dialog(screen(), 'Change this step');
    expect(fieldLabelled(still, 'Item').props.value).toBe('Shin guards, size L');
    expect(byName(still, 'Save & continue', 'button').props.disabled).toBe(false);

    editStep.mockResolvedValueOnce({ ok: true, data: { requeuedSteps: 1 } });
    await submit(form(screen()));
    expect(editStep).toHaveBeenCalledTimes(2);
    expect(dialogs(screen(), 'Change this step')).toHaveLength(0);
  });
});
