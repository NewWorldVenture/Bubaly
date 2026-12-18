// app/(app)/admin/marketing/surveys/[id]/survey-controls.tsx — the row of
// controls on a marketing survey's detail page. It moves the survey between
// draft, active and closed, copies the public share link, and deletes the
// survey after asking.
//
// The real SurveyControls, rendered with tests/helpers/module-harness.tsx. The
// module boundaries mocked are the two server actions, the browser clipboard,
// the browser's confirm dialog, and React's transition (so the pending state
// can be shown).
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { Loader2, Play } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const transition = vi.hoisted(() => ({ pending: false }));
const actions = vi.hoisted(() => ({
  setSurveyStatusAction: vi.fn(async (_id: string, _status: string) => {}),
  deleteSurveyAction: vi.fn(async (_id: string) => {}),
}));

vi.mock('react', async (original) => {
  const slotted = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return { ...slotted, useTransition: () => [transition.pending, (run: () => unknown) => run()] };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/admin/marketing/surveys/actions', () => actions);

const { SurveyControls } = await import('@/app/(app)/admin/marketing/surveys/[id]/survey-controls');

const ID = 'sv-42';
const LINK = 'https://www.bubaly.com/s/spring-nps-7f3';
const confirmDialog = vi.fn((_message: string) => true);
const writeText = vi.fn(async (_value: string) => {});

function controls(status: string) {
  return render(h.hooks, createElement(SurveyControls, { id: ID, status, publicUrl: LINK }));
}
const buttons = (tree: ReturnType<typeof controls>) => nodes(tree).filter((node) => node.type === 'button');
const named = (tree: ReturnType<typeof controls>, name: string): Node => byName(tree, name, 'button');
const names = (tree: ReturnType<typeof controls>) => buttons(tree).map((node) => {
  const parts: string[] = [];
  const walk = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (typeof value === 'string') parts.push(value);
  };
  walk(node.props.children);
  return parts.join('').trim();
});

beforeEach(() => {
  resetHookSlots(h.hooks);
  transition.pending = false;
  actions.setSurveyStatusAction.mockReset().mockResolvedValue(undefined);
  actions.deleteSurveyAction.mockReset().mockResolvedValue(undefined);
  confirmDialog.mockReset().mockReturnValue(true);
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('confirm', confirmDialog);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the survey controls', () => {
  it('CONTROL-9C4F0B3D2C16 the Activate button opens a draft or closed survey to responses', async () => {
    // A draft offers Activate, not Close or Back to draft.
    const draft = controls('draft');
    expect(names(draft)).toEqual(['Activate', 'Copy share link', 'Delete']);
    const activate = named(draft, 'Activate');
    expect(activate.props.disabled).toBe(false);
    expect(nodes(activate).some((node) => node.type === Play)).toBe(true);

    await click(activate);
    expect(actions.setSurveyStatusAction).toHaveBeenCalledTimes(1);
    expect(actions.setSurveyStatusAction).toHaveBeenCalledWith(ID, 'active');

    // A closed survey can be re-opened too, and sits beside Back to draft.
    resetHookSlots(h.hooks);
    const closed = controls('closed');
    expect(names(closed)).toEqual(['Activate', 'Back to draft', 'Copy share link', 'Delete']);
    await click(named(closed, 'Activate'));
    expect(actions.setSurveyStatusAction).toHaveBeenLastCalledWith(ID, 'active');

    // Once the page re-renders with the saved status, Activate is gone and Close is offered.
    resetHookSlots(h.hooks);
    const active = controls('active');
    expect(names(active)).toEqual(['Close', 'Back to draft', 'Copy share link', 'Delete']);
  });

  it('CONTROL-9C4F0B3D2C16 while a change is in flight, Activate is disabled and shows a spinner', () => {
    transition.pending = true;
    const tree = controls('draft');
    const activate = named(tree, 'Activate');
    expect(activate.props.disabled).toBe(true);
    expect(nodes(activate).some((node) => node.type === Loader2)).toBe(true);
    expect(nodes(activate).some((node) => node.type === Play)).toBe(false);
  });

  it('CONTROL-9C4F0B3D2C16 a refused status change is not swallowed: it reaches the section error page', async () => {
    const refusal = new Error('Could not update the survey status.');
    actions.setSurveyStatusAction.mockRejectedValueOnce(refusal);
    await expect(click(named(controls('draft'), 'Activate'))).rejects.toBe(refusal);
    // The action revalidates the detail page, so a saved change re-renders it.
    const source = readFileSync('app/(app)/admin/marketing/surveys/actions.ts', 'utf8');
    expect(source).toContain('revalidatePath(`/admin/marketing/surveys/${id}`)');
  });

  it('CONTROL-A82CBEC8FD3E the Close button stops an active survey taking responses', async () => {
    expect(names(controls('draft'))).not.toContain('Close');
    resetHookSlots(h.hooks);
    const active = controls('active');
    expect(names(active)).not.toContain('Activate');
    const close = named(active, 'Close');
    expect(close.props.disabled).toBe(false);

    await click(close);
    expect(actions.setSurveyStatusAction).toHaveBeenCalledTimes(1);
    expect(actions.setSurveyStatusAction).toHaveBeenCalledWith(ID, 'closed');

    resetHookSlots(h.hooks);
    transition.pending = true;
    expect(named(controls('active'), 'Close').props.disabled).toBe(true);
  });

  it('CONTROL-9A4A7BD1B2D0 the Back to draft button returns an active or closed survey to draft', async () => {
    expect(names(controls('draft'))).not.toContain('Back to draft');
    resetHookSlots(h.hooks);
    const active = controls('active');
    await click(named(active, 'Back to draft'));
    expect(actions.setSurveyStatusAction).toHaveBeenCalledWith(ID, 'draft');

    resetHookSlots(h.hooks);
    await click(named(controls('closed'), 'Back to draft'));
    expect(actions.setSurveyStatusAction).toHaveBeenCalledTimes(2);
    expect(actions.setSurveyStatusAction).toHaveBeenLastCalledWith(ID, 'draft');

    resetHookSlots(h.hooks);
    transition.pending = true;
    expect(named(controls('closed'), 'Back to draft').props.disabled).toBe(true);
  });

  it('CONTROL-699D8A885113 the Copy share link button copies the public link and says Copied for a moment', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const before = controls('active');
    const copy = named(before, 'Copy share link');
    expect(has(before, 'Copied')).toBe(false);

    await (copy.props.onClick as () => Promise<void>)();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(LINK);

    const after = controls('active');
    expect(named(after, 'Copied').type).toBe('button');
    expect(has(after, 'Copy share link')).toBe(false);

    vi.advanceTimersByTime(1499);
    expect(has(controls('active'), 'Copied')).toBe(true);
    vi.advanceTimersByTime(1);
    const reset = controls('active');
    expect(has(reset, 'Copied')).toBe(false);
    expect(named(reset, 'Copy share link').type).toBe('button');
  });

  it('CONTROL-699D8A885113 when the clipboard refuses, Copy share link says it could not copy instead of doing nothing', async () => {
    writeText.mockRejectedValueOnce(new DOMException('Document is not focused.', 'NotAllowedError'));
    const copy = named(controls('active'), 'Copy share link');
    await (copy.props.onClick as () => Promise<void>)();
    expect(writeText).toHaveBeenCalledWith(LINK);

    const after = controls('active');
    expect(has(after, 'Copied')).toBe(false);
    const alerts = nodes(after).filter((node) => node.props.role === 'alert');
    expect(alerts).toHaveLength(1);
    expect(text(alerts[0])).toBe("Couldn't copy the link. Copy it from the share link below.");

    // A later copy that works clears the failure and says Copied.
    await (named(after, 'Copy share link').props.onClick as () => Promise<void>)();
    const retried = controls('active');
    expect(nodes(retried).filter((node) => node.props.role === 'alert')).toHaveLength(0);
    expect(named(retried, 'Copied').type).toBe('button');
  });

  it('CONTROL-699D8A885113 the Copy share link and Copied labels come from the translated catalogues', async () => {
    const keys = ['copyShareLink', 'copied', 'copyFailed'].map((key) => `adminMarketingSurveysSurveyControls.${key}`);
    for (const key of keys) expect(SOURCE_MESSAGES[key as keyof typeof SOURCE_MESSAGES]).toBeTruthy();
    expect(text(named(controls('active'), 'Copy share link')).trim())
      .toBe(translate(SOURCE_MESSAGES, 'adminMarketingSurveysSurveyControls.copyShareLink'));
    for (const locale of ['de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT']) {
      const catalogue = JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
      for (const key of keys) {
        expect(catalogue[key], `${locale} ${key}`).toBeTruthy();
        expect(catalogue[key], `${locale} ${key}`).not.toBe(SOURCE_MESSAGES[key as keyof typeof SOURCE_MESSAGES]);
      }
    }
    const source = readFileSync('app/(app)/admin/marketing/surveys/[id]/survey-controls.tsx', 'utf8');
    expect(source).not.toContain("'Copy share link'");
    expect(source).not.toContain("'Copied'");
  });

  it('CONTROL-90179AA3E3E3 the Delete button asks first and deletes the survey only when the admin agrees', async () => {
    const tree = controls('closed');
    const remove = named(tree, 'Delete');
    expect(remove.props.disabled).toBe(false);

    // Cancelled: nothing is deleted.
    confirmDialog.mockReturnValueOnce(false);
    await click(remove);
    expect(confirmDialog).toHaveBeenCalledWith('Delete this survey and its responses?');
    expect(actions.deleteSurveyAction).not.toHaveBeenCalled();

    // Agreed: the survey is deleted (the action redirects to the list).
    confirmDialog.mockReturnValueOnce(true);
    await click(named(controls('closed'), 'Delete'));
    expect(confirmDialog).toHaveBeenCalledTimes(2);
    expect(actions.deleteSurveyAction).toHaveBeenCalledTimes(1);
    expect(actions.deleteSurveyAction).toHaveBeenCalledWith(ID);
    expect(actions.setSurveyStatusAction).not.toHaveBeenCalled();

    resetHookSlots(h.hooks);
    transition.pending = true;
    expect(named(controls('closed'), 'Delete').props.disabled).toBe(true);
  });
});
