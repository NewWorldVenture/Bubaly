// app/(app)/admin/ai/ai-engine-form.tsx — the site admin's AI engine form,
// mounted by app/(app)/admin/ai/page.tsx. The engine is fixed to ChatGPT
// (OpenAI): the form posts a hidden provider, the chosen model and an optional
// new API key to saveAIConfigAction, and a separate button pings the live
// engine through testAIConnectionAction and shows what came back.
//
// The REAL AIEngineForm, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the two server actions, the toast and the
// locale provider (the real en-US catalogue).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { AI_MODELS, type AIConfigView } from '@/lib/ai/models';
import { byName, change, click, form, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ saveAIConfigAction: vi.fn(), testAIConnectionAction: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/admin/ai/actions', () => actions);

const { AIEngineForm } = await import('@/app/(app)/admin/ai/ai-engine-form');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const VIEW: AIConfigView = {
  provider: 'openai', model: 'gpt-4o-mini',
  anthropicKeySet: false, openaiKeySet: true, anthropicFromEnv: false, openaiFromEnv: false,
};

function screen(view: AIConfigView = VIEW): ReactNode {
  return render(h.hooks, createElement(AIEngineForm, { view }));
}

/** The field a visible label wraps, found by the label's own text. */
function field(tree: ReactNode, label: string, type: 'input' | 'select'): Node {
  const labels = nodes(tree).filter((node) => node.type === 'label' && text(node).trim().startsWith(label));
  expect(labels).toHaveLength(1);
  const inside = nodes(labels[0].props.children as ReactNode).filter((node) => node.type === type);
  expect(inside).toHaveLength(1);
  return inside[0];
}

/**
 * Submit the form as the browser does for `<form action>`: a FormData of every
 * named, enabled field's current value; `typed` is what the user typed into an
 * uncontrolled input, which must exist in the form under that name.
 */
function post(tree: ReactNode, typed: Record<string, string> = {}): Promise<unknown> {
  const f = form(tree);
  const fd = new FormData();
  const named = nodes(f.props.children as ReactNode).filter((node) => typeof node.props.name === 'string' && !node.props.disabled);
  for (const [name] of Object.entries(typed)) {
    const target = named.find((node) => node.props.name === name);
    expect(target, `no field named ${name}`).toBeDefined();
    expect(target!.props.value).toBeUndefined();
  }
  for (const node of named) {
    const name = node.props.name as string;
    fd.append(name, name in typed ? typed[name] : String(node.props.value ?? node.props.defaultValue ?? ''));
  }
  return (f.props.action as (data: FormData) => Promise<unknown>)(fd);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const sent = () => actions.saveAIConfigAction.mock.calls.at(-1)![0] as FormData;

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  actions.saveAIConfigAction.mockReset().mockResolvedValue({ ok: true });
  actions.testAIConnectionAction.mockReset();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the admin AI engine form', () => {
  it('CONTROL-DEDE7C083B45 the form posts its fields to the save action and says the engine was updated', async () => {
    const tree = screen();
    const f = form(tree);
    expect(typeof f.props.action).toBe('function');
    expect(text(tree)).toContain(t('adminAiAiEngineForm.aiEngine'));
    expect(text(tree)).toContain('ChatGPT (OpenAI)');

    await post(tree);
    await settle();
    expect(actions.saveAIConfigAction).toHaveBeenCalledTimes(1);
    const data = sent();
    expect(data.get('provider')).toBe('openai');
    expect(data.get('model')).toBe('gpt-4o-mini');
    expect(data.get('openaiKey')).toBe('');
    expect(h.toasts.success).toEqual([t('aiEngineForm.aiEngineUpdated')]);
    expect(t('aiEngineForm.aiEngineUpdated')).toBe('AI engine updated');
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-9505362F4861 the hidden provider field always sends openai', async () => {
    const tree = screen();
    const hidden = nodes(form(tree)).filter((node) => node.type === 'input' && node.props.type === 'hidden');
    expect(hidden).toHaveLength(1);
    expect(hidden[0].props.name).toBe('provider');
    expect(hidden[0].props.value).toBe('openai');

    await post(tree);
    await settle();
    expect(sent().get('provider')).toBe('openai');
  });

  it('CONTROL-638E2B2ABA85 CONTROL-3B535A442522 the Model select is labelled, offers every OpenAI model and saves the one picked', async () => {
    let tree = screen();
    const select = field(tree, 'Model', 'select');
    expect(select.props.name).toBe('model');
    expect(select.props.value).toBe('gpt-4o-mini');
    const options = nodes(select).filter((node) => node.type === 'option').map((node) => node.props.value);
    expect(options).toEqual(AI_MODELS.openai);

    change(select, 'gpt-4.1');
    tree = screen();
    expect(field(tree, 'Model', 'select').props.value).toBe('gpt-4.1');

    await post(tree);
    await settle();
    expect(sent().get('model')).toBe('gpt-4.1');
  });

  it('CONTROL-638E2B2ABA85 the Model select falls back to the first model when the stored one is not offered', () => {
    const tree = screen({ ...VIEW, model: 'gpt-3.5-turbo' });
    expect(field(tree, 'Model', 'select').props.value).toBe(AI_MODELS.openai[0]);
  });

  it('CONTROL-05CBE94E0CB9 CONTROL-9F7E7B297626 the API key field is a labelled password input whose typed key is saved', async () => {
    const tree = screen();
    const key = field(tree, 'OpenAI API key (sk-…)', 'input');
    expect(key.props.name).toBe('openaiKey');
    expect(key.props.type).toBe('password');
    expect(key.props.autoComplete).toBe('off');
    expect(key.props.placeholder).toBe('•••••••• (set)');
    expect(text(tree)).toContain(t('adminAiAiEngineForm.openaiKeyIsSet'));

    await post(tree, { openaiKey: 'sk-live-new-key-123' });
    await settle();
    expect(sent().get('openaiKey')).toBe('sk-live-new-key-123');
    expect(sent().get('model')).toBe('gpt-4o-mini');
    expect(h.toasts.success).toEqual(['AI engine updated']);
  });

  it('CONTROL-9F7E7B297626 the API key field says when no key is configured yet', () => {
    resetHookSlots(h.hooks);
    const tree = screen({ ...VIEW, openaiKeySet: false });
    expect(field(tree, 'OpenAI API key (sk-…)', 'input').props.placeholder).toBe('sk-…');
    expect(text(tree)).toContain(t('adminAiAiEngineForm.noOpenaiKeyConfiguredYet'));
  });

  it('CONTROL-8CBE65AB9D27 the Save AI engine button submits the form, shows Saving while it runs and shows a refused save', async () => {
    let tree = screen();
    const save = byName(tree, 'Save AI engine', 'button');
    expect(save.props.type).toBe('submit');
    expect(nodes(form(tree))).toContain(save);
    expect(save.props.disabled).toBe(false);

    const pending = deferred<{ ok: boolean; error?: string }>();
    actions.saveAIConfigAction.mockReturnValueOnce(pending.promise);
    const running = post(tree);
    tree = screen();
    const busy = byName(tree, 'Saving…', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(busy.props.type).toBe('submit');

    pending.resolve({ ok: false, error: 'You are not allowed to do that.' });
    await running;
    tree = screen();
    expect(byName(tree, 'Save AI engine', 'button').props.disabled).toBe(false);
    expect(h.toasts.error).toEqual(['You are not allowed to do that.']);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-CC8DBFDA845B the Test connection button runs the test, shows Testing while it runs and then the reply', async () => {
    let tree = screen();
    const test = byName(tree, 'Test connection', 'button');
    expect(test.props.type).toBe('button');
    expect(test.props.disabled).toBe(false);

    const pending = deferred<unknown>();
    actions.testAIConnectionAction.mockReturnValueOnce(pending.promise);
    const running = (test.props.onClick as () => Promise<void>)();
    tree = screen();
    expect(byName(tree, 'Testing…', 'button').props.disabled).toBe(true);

    pending.resolve({ ok: true, model: 'gpt-4.1', reply: 'OK', latencyMs: 412 });
    await running;
    tree = screen();
    expect(actions.testAIConnectionAction).toHaveBeenCalledTimes(1);
    expect(actions.saveAIConfigAction).not.toHaveBeenCalled();
    expect(byName(tree, 'Test connection', 'button').props.disabled).toBe(false);
    expect(text(tree)).toContain('Connection OK');
    expect(text(tree)).toContain('gpt-4.1');
    expect(text(tree)).toContain('“OK”');
    expect(text(tree)).toMatch(/in 412\s?ms\. Your AI features are live\./);
  });

  it('CONTROL-CC8DBFDA845B the Test connection button shows why a failed test failed', async () => {
    let tree = screen();
    actions.testAIConnectionAction.mockResolvedValueOnce({ ok: false, code: 'insufficient_quota', message: 'Your OpenAI account is out of credits.', detail: '429 quota exceeded' });
    await click(byName(tree, 'Test connection', 'button'));
    tree = screen();
    expect(text(tree)).toContain('Your OpenAI account is out of credits.');
    expect(text(tree)).toContain('insufficient_quota');
    expect(nodes(tree).filter((node) => node.type === 'pre').map(text)).toEqual(['429 quota exceeded']);
    expect(text(tree)).not.toContain('Connection OK');
  });

  it('CONTROL-CC8DBFDA845B the Test connection button says the test could not run when the action throws, and is usable again', async () => {
    let tree = screen();
    actions.testAIConnectionAction.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(byName(tree, 'Test connection', 'button'));
    tree = screen();
    expect(text(tree)).toContain('The test could not run. Please try again.');
    expect(text(tree)).toContain('unknown');
    expect(byName(tree, 'Test connection', 'button').props.disabled).toBe(false);
  });
  it('CONTROL-8CBE65AB9D27 the Save AI engine button says a save that cannot reach the server failed and is usable again', async () => {
    let tree = screen();
    actions.saveAIConfigAction.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(post(tree, { openaiKey: 'sk-offline-key' })).resolves.toBeUndefined();
    await settle();
    tree = screen();
    expect(sent().get('openaiKey')).toBe('sk-offline-key');
    const save = byName(tree, 'Save AI engine', 'button');
    expect(save.props.disabled).toBe(false);
    expect(h.toasts.error).toEqual([t('actions.couldNotSaveAiSettings')]);
    expect(t('actions.couldNotSaveAiSettings')).toBe('Could not save AI settings.');
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-DEDE7C083B45 CONTROL-CC8DBFDA845B a saved change clears the earlier test result, which described the old settings', async () => {
    let tree = screen();
    actions.testAIConnectionAction.mockResolvedValueOnce({ ok: true, model: 'gpt-4o-mini', reply: 'OK', latencyMs: 300 });
    await click(byName(tree, 'Test connection', 'button'));
    tree = screen();
    expect(text(tree)).toContain('Connection OK');

    change(field(tree, 'Model', 'select'), 'o4-mini');
    tree = screen();
    await post(tree, { openaiKey: 'sk-replacement-key' });
    await settle();
    tree = screen();
    expect(sent().get('model')).toBe('o4-mini');
    expect(h.toasts.success).toEqual(['AI engine updated']);
    expect(text(tree)).not.toContain('Connection OK');
    expect(text(tree)).not.toContain('gpt-4o-mini replied');
    expect(byName(tree, 'Test connection', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-DEDE7C083B45 a refused save keeps the earlier test result, since nothing changed', async () => {
    let tree = screen();
    actions.testAIConnectionAction.mockResolvedValueOnce({ ok: true, model: 'gpt-4o-mini', reply: 'OK', latencyMs: 300 });
    await click(byName(tree, 'Test connection', 'button'));
    actions.saveAIConfigAction.mockResolvedValueOnce({ ok: false, error: 'Nope.' });
    tree = screen();
    await post(tree, { openaiKey: 'sk-refused' });
    await settle();
    tree = screen();
    expect(h.toasts.error).toEqual(['Nope.']);
    expect(text(tree)).toContain('Connection OK');
  });
});
