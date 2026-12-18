// components/guardian/guardian-number-form.tsx — the "Your Guardian Number"
// card on /guardian/settings. A manager types the Twilio number Bubaly answers
// for a member, saves it (assignGuardianPhoneAction), changes it later, backs
// out of a change, or removes it.
//
// The real GuardianNumberForm, rendered with tests/helpers/module-harness.tsx.
// Mocked: the server action, the toast, the locale provider.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ assign: vi.fn() }));
// The confirm dialog, recording what it was asked and answering h.confirmAnswer.
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/guardian/actions', () => ({ assignGuardianPhoneAction: action.assign }));

const { GuardianNumberForm } = await import('@/components/guardian/guardian-number-form');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const SAVE = t('guardianNumber.saveGuardianNumber');
const CANCEL = t('guardianNumber.cancel');
const CHANGE = t('guardianNumber.change');
const REMOVE = t('guardianNumber.removeThisNumber');

type Props = { memberId: string; initialPhone: string | null; twilioEnabled: boolean };
let props: Props;
const view = () => render(h.hooks, createElement(GuardianNumberForm, props));

/** The one phone field: there is a single text input in the card. */
function phoneField(tree: ReturnType<typeof view>): Node {
  const inputs = nodes(tree).filter((node) => node.type === 'input');
  expect(inputs).toHaveLength(1);
  expect(inputs[0].props.inputMode).toBe('tel');
  expect(inputs[0].props.placeholder).toBe('(555) 123-4567');
  return inputs[0];
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.confirmAnswer = true;
  action.assign.mockReset();
  asked.length = 0;
  props = { memberId: 'member-7', initialPhone: null, twilioEnabled: true };
});

describe('the Guardian number form', () => {
  it('CONTROL-487F17464349 CONTROL-43339906726C typing a number and pressing Save sends that number for this member and shows it formatted', async () => {
    action.assign.mockResolvedValue({ ok: true, data: { phone: '+14155550123' } });
    let tree = view();
    // No number yet: the card opens straight into the editor, with no Change,
    // Cancel or Remove to offer.
    expect(allByName(tree, CHANGE)).toHaveLength(0);
    expect(allByName(tree, CANCEL)).toHaveLength(0);
    expect(allByName(tree, REMOVE)).toHaveLength(0);
    expect(has(tree, t('guardianNumber.enterTheTwilioPhoneNumberYou'))).toBe(true);

    const field = phoneField(tree);
    expect(field.props.value).toBe('');
    change(field, '415 555 0123');
    tree = view();
    expect(phoneField(tree).props.value).toBe('415 555 0123');

    const save = byName(tree, SAVE, 'button');
    expect(save.props.disabled).toBe(false);
    await click(save);

    expect(action.assign).toHaveBeenCalledTimes(1);
    expect(action.assign).toHaveBeenCalledWith({ member_id: 'member-7', phone: '415 555 0123' });
    tree = view();
    // The screen shows the number the server normalised, formatted, and the
    // editor is gone.
    expect(has(tree, '(415) 555-0123')).toBe(true);
    expect(has(tree, t('guardianNumber.shareThisNumberBubalyAnswersFor'))).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'input')).toHaveLength(0);
    expect(allByName(tree, SAVE)).toHaveLength(0);
    expect(byName(tree, CHANGE, 'button')).toBeTruthy();
    expect(h.toasts.success).toEqual(['Guardian number saved']);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-43339906726C the Save button is disabled while the save is in flight', async () => {
    let resolve!: (value: unknown) => void;
    action.assign.mockReturnValue(new Promise((r) => { resolve = r; }));
    let tree = view();
    change(phoneField(tree), '+442071838750');
    tree = view();
    const pending = click(byName(tree, SAVE, 'button'));
    tree = view();
    expect(byName(tree, SAVE, 'button').props.disabled).toBe(true);
    expect(action.assign).toHaveBeenCalledWith({ member_id: 'member-7', phone: '+442071838750' });
    resolve({ ok: true, data: { phone: '+442071838750' } });
    await pending;
    await settle();
    tree = view();
    expect(has(tree, '+442071838750')).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'input')).toHaveLength(0);
  });

  it('CONTROL-43339906726C a refused save shows the server error and keeps the typed number in the editor', async () => {
    const refusal = t('actions.enterAValidPhoneNumber');
    action.assign.mockResolvedValue({ ok: false, error: refusal });
    let tree = view();
    change(phoneField(tree), '12');
    tree = view();
    await click(byName(tree, SAVE, 'button'));
    expect(action.assign).toHaveBeenCalledWith({ member_id: 'member-7', phone: '12' });
    expect(h.toasts.error).toEqual([refusal]);
    expect(h.toasts.success).toEqual([]);
    tree = view();
    expect(phoneField(tree).props.value).toBe('12');
    expect(byName(tree, SAVE, 'button').props.disabled).toBe(false);
  });

  it('CONTROL-C8126696E115 the Change button opens the editor on the current number, and Save sends the new one', async () => {
    props = { ...props, initialPhone: '+15551234567' };
    action.assign.mockResolvedValue({ ok: true, data: { phone: '+12125550199' } });
    let tree = view();
    expect(has(tree, '(555) 123-4567')).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'input')).toHaveLength(0);
    const changeButton = byName(tree, CHANGE, 'button');
    expect(text(changeButton)).toBe('Change');

    await click(changeButton);
    tree = view();
    expect(allByName(tree, CHANGE)).toHaveLength(0);
    expect(phoneField(tree).props.value).toBe('+15551234567');
    expect(byName(tree, CANCEL, 'button')).toBeTruthy();
    expect(byName(tree, REMOVE, 'button')).toBeTruthy();

    change(phoneField(tree), '(212) 555-0199');
    tree = view();
    await click(byName(tree, SAVE, 'button'));
    expect(action.assign).toHaveBeenCalledWith({ member_id: 'member-7', phone: '(212) 555-0199' });
    tree = view();
    expect(has(tree, '(212) 555-0199')).toBe(true);
    expect(has(tree, '(555) 123-4567')).toBe(false);
  });

  it('CONTROL-A43E8602D48C the Cancel button leaves the editor without saving and throws the typed number away', async () => {
    props = { ...props, initialPhone: '+15551234567' };
    let tree = view();
    await click(byName(tree, CHANGE, 'button'));
    tree = view();
    change(phoneField(tree), '999');
    tree = view();
    const cancel = byName(tree, CANCEL, 'button');
    expect(cancel.props['aria-label']).toBe('Cancel');
    await click(cancel);
    expect(action.assign).not.toHaveBeenCalled();
    tree = view();
    expect(nodes(tree).filter((node) => node.type === 'input')).toHaveLength(0);
    expect(has(tree, '(555) 123-4567')).toBe(true);
    // Reopening starts from the saved number, not the abandoned draft.
    await click(byName(tree, CHANGE, 'button'));
    tree = view();
    expect(phoneField(tree).props.value).toBe('+15551234567');
  });

  it('warns that calls will not route until Twilio is configured, and only then', () => {
    props = { ...props, twilioEnabled: false };
    expect(has(view(), 'Twilio isn')).toBe(true);
    resetHookSlots(h.hooks);
    props = { ...props, twilioEnabled: true };
    expect(has(view(), 'Twilio isn')).toBe(false);
  });

  it('CONTROL-7EEF46974488 Remove this number asks first, then clears the number for this member and shows the empty editor', async () => {
    props = { ...props, initialPhone: '+15551234567' };
    action.assign.mockResolvedValue({ ok: true, data: { phone: null } });
    let tree = view();
    await click(byName(tree, CHANGE, 'button'));
    tree = view();
    const remove = byName(tree, REMOVE, 'button');
    expect(remove.props.disabled).toBe(false);

    // Declined: nothing is sent and the number stays.
    h.confirmAnswer = false;
    await click(remove);
    expect(asked).toEqual([{
      title: t('confirm.removeNamed', { name: '(555) 123-4567' }),
      body: t('guardianNumber.removeConfirmBody'),
      confirmLabel: t('guardianNumber.removeThisNumber'),
    }]);
    expect(asked[0].body).not.toBe('guardianNumber.removeConfirmBody');
    expect(action.assign).not.toHaveBeenCalled();

    // Accepted: the action is asked to CLEAR the number, not to re-save it.
    h.confirmAnswer = true;
    tree = view();
    await click(byName(tree, REMOVE, 'button'));
    expect(asked).toHaveLength(2);
    expect(action.assign).toHaveBeenCalledTimes(1);
    expect(action.assign).toHaveBeenCalledWith({ member_id: 'member-7', phone: '' });
    expect(h.toasts.success).toEqual(['Guardian number cleared']);
    tree = view();
    expect(has(tree, '(555) 123-4567')).toBe(false);
    expect(phoneField(tree).props.value).toBe('');
    expect(allByName(tree, REMOVE)).toHaveLength(0);
    expect(allByName(tree, CANCEL)).toHaveLength(0);
  });

  it('CONTROL-7EEF46974488 Remove this number is disabled while a save is in flight', async () => {
    props = { ...props, initialPhone: '+15551234567' };
    let resolve!: (value: unknown) => void;
    action.assign.mockReturnValue(new Promise((r) => { resolve = r; }));
    let tree = view();
    await click(byName(tree, CHANGE, 'button'));
    tree = view();
    const pending = click(byName(tree, SAVE, 'button'));
    tree = view();
    expect(byName(tree, REMOVE, 'button').props.disabled).toBe(true);
    resolve({ ok: true, data: { phone: '+15551234567' } });
    await pending;
  });
});
