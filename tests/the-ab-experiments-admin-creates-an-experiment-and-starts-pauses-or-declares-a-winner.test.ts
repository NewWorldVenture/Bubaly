// app/(app)/admin/marketing/experiments/experiments-client.tsx — the A/B
// testing admin's two client islands, both mounted by the page beside it:
// NewExperimentForm (a "New experiment" button that opens a form for the
// name, hypothesis, metric and variant list) and ExperimentControls (per
// experiment: Start or Pause, and a "Declare a winner" select).
//
// The REAL components, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the three server actions, the toast, the
// locale provider and React's hooks (as slots, with a `useTransition` that is
// pending until its action settles, as React runs an async action).
import { createElement, type ReactNode } from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, form, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const x = vi.hoisted(() => ({
  /** What escaped a transition: in the browser, the section's error page. */
  escaped: [] as unknown[],
}));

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
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));

type Reply = { ok: boolean; error?: string };
const actions = vi.hoisted(() => ({
  createExperiment: vi.fn<(fd: FormData) => Promise<Reply>>(),
  setExperimentStatus: vi.fn<(id: string, status: string) => Promise<Reply>>(),
  setExperimentWinner: vi.fn<(id: string, winner: string) => Promise<Reply>>(),
}));
vi.mock('@/app/(app)/admin/marketing/experiments/actions', () => actions);

const { NewExperimentForm, ExperimentControls } = await import('@/app/(app)/admin/marketing/experiments/experiments-client');

const VARIANTS = [{ key: 'control', label: 'Control' }, { key: 'short-copy', label: 'Short copy' }];

/** A promise the test resolves by hand, to look at the screen mid-action. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  x.escaped = [];
  actions.createExperiment.mockReset().mockResolvedValue({ ok: true });
  actions.setExperimentStatus.mockReset().mockResolvedValue({ ok: true });
  actions.setExperimentWinner.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => { expect(x.escaped).toEqual([]); });

const newForm = () => render(h.hooks, createElement(NewExperimentForm));
const controls = (status: string) => render(h.hooks, createElement(ExperimentControls, { id: 'exp-7', status, variants: VARIANTS }));

/** A field of the open form, found by the placeholder the user reads. */
function byPlaceholder(tree: ReactNode, placeholder: string): Node {
  const found = nodes(form(tree)).filter((node) => node.props.placeholder === placeholder);
  expect(found).toHaveLength(1);
  return found[0];
}

/** The open form's own named fields, as the browser's FormData reads them. */
function formData(formNode: Node, typed: Record<string, string>): FormData {
  const fd = new FormData();
  const fields = nodes(formNode.props.children as ReactNode).filter((node) => typeof node.props.name === 'string');
  for (const name of Object.keys(typed)) expect(fields.map((field) => field.props.name)).toContain(name);
  for (const field of fields) {
    const name = field.props.name as string;
    fd.set(name, name in typed ? typed[name] : String(field.props.defaultValue ?? ''));
  }
  return fd;
}

/**
 * Submit the open form with what the user typed into it, the way the browser
 * does: its submit handler, whose `new FormData(form)` reads the fields.
 * Returns whether the handler kept the browser from posting the page.
 */
async function send(tree: ReactNode, typed: Record<string, string>): Promise<{ prevented: boolean }> {
  const formNode = form(tree);
  const fd = formData(formNode, typed);
  let prevented = false;
  const RealFormData = globalThis.FormData;
  globalThis.FormData = function FormData() { return fd; } as unknown as typeof globalThis.FormData;
  try {
    (formNode.props.onSubmit as (event: unknown) => void)({ preventDefault() { prevented = true; }, currentTarget: {} });
  } finally {
    globalThis.FormData = RealFormData;
  }
  await settle();
  return { prevented };
}

const sent = () => actions.createExperiment.mock.calls.at(-1)![0];
const submitButton = (tree: ReactNode) => nodes(form(tree)).find((node) => node.type === 'button' && node.props.type === 'submit')!;

async function openForm(): Promise<ReactNode> {
  await click(byName(newForm(), 'New experiment', 'button'));
  return newForm();
}

describe('the new experiment form', () => {
  it('CONTROL-FF7F68CE1EEA the New experiment button opens the form in its place', async () => {
    const closed = newForm();
    expect(nodes(closed).some((node) => node.type === 'form')).toBe(false);
    const button = byName(closed, 'New experiment', 'button');
    await click(button);
    const opened = newForm();
    expect(form(opened)).toBeTruthy();
    expect(() => byName(opened, 'New experiment', 'button')).toThrow();
    expect(actions.createExperiment).not.toHaveBeenCalled();
  });

  it('CONTROL-FA9DDE9A12C6 submitting the form creates the experiment with what was typed, toasts it and closes the form', async () => {
    const tree = await openForm();
    await send(tree, { name: 'Hero CTA copy', hypothesis: 'Shorter copy converts better', metric: 'trial_start', variants: 'Control\nShort copy\nLong copy' });
    expect(actions.createExperiment).toHaveBeenCalledTimes(1);
    expect(sent().get('name')).toBe('Hero CTA copy');
    expect(sent().get('variants')).toBe('Control\nShort copy\nLong copy');
    expect(h.toasts.success).toEqual(['Experiment created']);
    expect(h.toasts.error).toEqual([]);
    const after = newForm();
    expect(nodes(after).some((node) => node.type === 'form')).toBe(false);
    expect(byName(after, 'New experiment', 'button')).toBeTruthy();
  });

  it('CONTROL-FA9DDE9A12C6 a refused create shows the reason and keeps the form open', async () => {
    actions.createExperiment.mockResolvedValue({ ok: false, error: 'Add at least two variants.' });
    const tree = await openForm();
    await send(tree, { name: 'Hero CTA copy', variants: 'Only one' });
    expect(h.toasts.error).toEqual(['Add at least two variants.']);
    expect(h.toasts.success).toEqual([]);
    expect(form(newForm())).toBeTruthy();
  });

  it('CONTROL-FA9DDE9A12C6 a refused create keeps what was typed: the form submits on its own handler, not a form action React resets', async () => {
    actions.createExperiment.mockResolvedValue({ ok: false, error: 'Add at least two variants.' });
    const tree = await openForm();
    // A function in <form action> is a React form action, and React resets
    // every uncontrolled field once it returns, refused or not.
    expect(form(tree).props.action).toBeUndefined();
    const { prevented } = await send(tree, { name: 'Hero CTA copy', variants: 'Only one' });
    expect(prevented).toBe(true);
    expect(actions.createExperiment).toHaveBeenCalledTimes(1);
    expect(sent().get('name')).toBe('Hero CTA copy');
    expect(h.toasts.error).toEqual(['Add at least two variants.']);
    expect(form(newForm()).props.action).toBeUndefined();
  });

  it('CONTROL-4EA263BE0FB0 the experiment name field is required and sends the typed name', async () => {
    const tree = await openForm();
    const name = byPlaceholder(tree, 'Experiment name (e.g. Hero CTA copy)');
    expect(name.type).toBe('input');
    expect(name.props.name).toBe('name');
    expect(name.props.required).toBe(true);
    await send(tree, { name: 'Pricing page headline' });
    expect(sent().get('name')).toBe('Pricing page headline');
  });

  it('CONTROL-CE8C83906D28 the hypothesis field sends the typed hypothesis', async () => {
    const tree = await openForm();
    const hypothesis = byPlaceholder(tree, 'Hypothesis (optional)');
    expect(hypothesis.type).toBe('input');
    expect(hypothesis.props.name).toBe('hypothesis');
    expect(hypothesis.props.required).toBeUndefined();
    await send(tree, { name: 'Hero', hypothesis: 'A face in the hero lifts signups' });
    expect(sent().get('hypothesis')).toBe('A face in the hero lifts signups');
  });

  it('CONTROL-2983E3024024 the conversion metric field starts at signup and sends a changed metric', async () => {
    const tree = await openForm();
    const metric = byPlaceholder(tree, 'Conversion metric label');
    expect(metric.type).toBe('input');
    expect(metric.props.name).toBe('metric');
    expect(metric.props.defaultValue).toBe('signup');
    await send(tree, { name: 'Hero', metric: 'checkout_complete' });
    expect(sent().get('metric')).toBe('checkout_complete');
  });

  it('CONTROL-3610CBAFB79B CONTROL-138E55133D13 the labelled variants box starts with two variants and sends the typed list', async () => {
    const tree = await openForm();
    const label = nodes(form(tree)).find((node) => node.type === 'label')!;
    expect(text(label)).toContain('Variants (one per line; first is the control)');
    const box = nodes(label.props.children as ReactNode).find((node) => node.type === 'textarea')!;
    expect(box.props.name).toBe('variants');
    expect(box.props.defaultValue).toBe('Control\nVariant B');
    await send(tree, { name: 'Hero', variants: 'Baseline\nBold\nPlayful' });
    expect(sent().get('variants')).toBe('Baseline\nBold\nPlayful');
  });

  it('CONTROL-F6F00F233E54 Cancel is a plain button that closes the form without creating anything', async () => {
    const tree = await openForm();
    const cancel = byName(tree, 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    const after = newForm();
    expect(nodes(after).some((node) => node.type === 'form')).toBe(false);
    expect(byName(after, 'New experiment', 'button')).toBeTruthy();
    expect(actions.createExperiment).not.toHaveBeenCalled();
  });

  it('CONTROL-15699776F6DC Create is the form submit, and reads Creating… and is disabled while the create runs', async () => {
    const reply = deferred<Reply>();
    actions.createExperiment.mockReturnValue(reply.promise);
    const tree = await openForm();
    const create = submitButton(tree);
    expect(text(create)).toBe('Create');
    expect(create.props.disabled).toBe(false);
    await send(tree, { name: 'Hero' });
    const busy = submitButton(newForm());
    expect(text(busy)).toBe('Creating…');
    expect(busy.props.disabled).toBe(true);
    reply.resolve({ ok: false, error: 'Nope' });
    await settle();
    const idle = submitButton(newForm());
    expect(text(idle)).toBe('Create');
    expect(idle.props.disabled).toBe(false);
  });
});

describe('an experiment\'s controls', () => {
  it('CONTROL-B2C30CFBB5D2 Start sets a draft experiment running, and is disabled while it runs', async () => {
    const reply = deferred<Reply>();
    actions.setExperimentStatus.mockReturnValue(reply.promise);
    const tree = controls('draft');
    expect(() => byName(tree, 'Pause', 'button')).toThrow();
    const start = byName(tree, 'Start', 'button');
    expect(start.props.disabled).toBe(false);
    await click(start);
    expect(actions.setExperimentStatus).toHaveBeenCalledWith('exp-7', 'running');
    expect(byName(controls('draft'), 'Start', 'button').props.disabled).toBe(true);
    reply.resolve({ ok: true });
    await settle();
    expect(h.toasts.success).toEqual(['Updated']);
    expect(byName(controls('draft'), 'Start', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-B2C30CFBB5D2 Start reports a refused status change', async () => {
    actions.setExperimentStatus.mockResolvedValue({ ok: false, error: 'Not allowed' });
    await click(byName(controls('paused'), 'Start', 'button'));
    expect(actions.setExperimentStatus).toHaveBeenCalledWith('exp-7', 'running');
    expect(h.toasts.error).toEqual(['Not allowed']);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-621B45A51854 Pause pauses a running experiment', async () => {
    const tree = controls('running');
    expect(() => byName(tree, 'Start', 'button')).toThrow();
    await click(byName(tree, 'Pause', 'button'));
    expect(actions.setExperimentStatus).toHaveBeenCalledWith('exp-7', 'paused');
    expect(h.toasts.success).toEqual(['Updated']);
  });

  it('CONTROL-850AF813A022 the Declare a winner select declares the picked variant of a running experiment', async () => {
    const select = byName(controls('running'), 'Declare a winner', 'select');
    const options = nodes(select.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((o) => o.props.value)).toEqual(['', 'control', 'short-copy']);
    expect(options.map((o) => text(o))).toEqual(['Declare winner…', 'Control', 'Short copy']);
    const onChange = select.props.onChange as (e: { target: { value: string } }) => void;
    onChange({ target: { value: '' } });
    await settle();
    expect(actions.setExperimentWinner).not.toHaveBeenCalled();
    onChange({ target: { value: 'short-copy' } });
    await settle();
    expect(actions.setExperimentWinner).toHaveBeenCalledWith('exp-7', 'short-copy');
    expect(h.toasts.success).toEqual(['Updated']);
  });

  it('CONTROL-850AF813A022 a refused winner is reported', async () => {
    actions.setExperimentWinner.mockResolvedValue({ ok: false, error: 'Choose a configured variant.' });
    const select = byName(controls('running'), 'Declare a winner', 'select');
    (select.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: 'control' } });
    await settle();
    expect(h.toasts.error).toEqual(['Choose a configured variant.']);
  });

  it('CONTROL-850AF813A022 a winner is offered only while the experiment runs, the one state the action accepts', () => {
    for (const status of ['draft', 'paused', 'completed']) {
      const tree = controls(status);
      expect(nodes(tree).filter((node) => node.type === 'select')).toHaveLength(0);
      expect(byName(tree, 'Start', 'button')).toBeTruthy();
    }
    expect(nodes(controls('running')).filter((node) => node.type === 'select')).toHaveLength(1);
  });

  it('the page mounts both islands', () => {
    const page = readFileSync('app/(app)/admin/marketing/experiments/page.tsx', 'utf8');
    expect(page).toContain('<NewExperimentForm />');
    expect(page).toContain('<ExperimentControls id={exp.id} status={exp.status} variants={variants} />');
  });
});
