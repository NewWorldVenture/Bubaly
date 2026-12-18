// app/(app)/admin/marketing/referrals/settings-form.tsx — the "Program
// settings" card on /admin/marketing/referrals (page.tsx mounts it with the
// real saveReferralConfigAction). It is one uncontrolled form: an on/off
// checkbox, the referrer and referred rewards in dollars, a reward label and a
// SubmitButton. Submitting posts the form's FormData to the action; once the
// action resolves the button reads "Saved ✓" for two seconds. A refused or
// failed save throws from the action, which lands on the section error page
// (lib/actions/refusal.ts) and must never show "Saved ✓".
//
// The real ReferralSettingsForm and the real SubmitButton, rendered with
// tests/helpers/module-harness.tsx. `useFormStatus` (react-dom) is modelled,
// as the harness models every hook that needs a live React renderer.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { MAX_REFERRAL_REWARD_CENTS, rewardCentsFromDollars, type ReferralConfig } from '@/lib/referrals/core';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const status = vi.hoisted(() => ({ pending: false }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('react-dom', async (original) => ({ ...await original<object>(), useFormStatus: () => ({ pending: status.pending }) }));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { ReferralSettingsForm } = await import('@/app/(app)/admin/marketing/referrals/settings-form');

const CONFIG: ReferralConfig = { enabled: true, referrerRewardCents: 1000, referredRewardCents: 1000, rewardLabel: '$10 credit' };

type Action = (formData: FormData) => Promise<void>;

function screen(action: Action, config: ReferralConfig = CONFIG) {
  return render(h.hooks, createElement(ReferralSettingsForm, { config, action }));
}

function theForm(tree: ReturnType<typeof screen>): Node {
  const forms = nodes(tree).filter((node) => node.type === 'form');
  expect(forms).toHaveLength(1);
  return forms[0];
}

/** The one input inside the <label> whose caption reads `caption`. */
function field(tree: ReturnType<typeof screen>, caption: string): Node {
  const labels = nodes(tree).filter((node) => node.type === 'label' && text(node).trim() === caption);
  expect(labels, caption).toHaveLength(1);
  const inputs = nodes(labels[0].props.children as never).filter((node) => node.type === 'input');
  expect(inputs, caption).toHaveLength(1);
  return inputs[0];
}

function theButton(tree: ReturnType<typeof screen>): Node {
  const buttons = nodes(tree).filter((node) => node.type === 'button');
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

/**
 * What the browser posts: every named input inside the form at its default,
 * or at what the user typed into it; a checkbox posts "on" only when checked.
 */
function post(formNode: Node, typed: Map<Node, string | boolean> = new Map()): FormData {
  const fd = new FormData();
  for (const input of nodes(formNode.props.children as never).filter((node) => node.type === 'input')) {
    const name = input.props.name as string;
    expect(typeof name).toBe('string');
    if (input.props.type === 'checkbox') {
      const checked = typed.has(input) ? typed.get(input) === true : Boolean(input.props.defaultChecked);
      if (checked) fd.append(name, 'on');
    } else {
      fd.append(name, String(typed.has(input) ? typed.get(input) : input.props.defaultValue));
    }
  }
  return fd;
}

async function submitAs(tree: ReturnType<typeof screen>, typed?: Map<Node, string | boolean>) {
  const formNode = theForm(tree);
  // The button is this form's own submit, so pressing it runs the form action.
  expect(theButton(tree).props.type).toBe('submit');
  await (formNode.props.action as Action)(post(formNode, typed));
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  status.pending = false;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => { vi.useRealTimers(); });

describe('the referral program settings form', () => {
  it('CONTROL-E6737F2C69C2 submitting the form posts every field to the save action and then says Saved for two seconds', async () => {
    const action = vi.fn<Action>(async () => {});
    let tree = screen(action);
    expect(text(theButton(tree)).trim()).toBe('Save settings');

    await submitAs(tree);
    expect(action).toHaveBeenCalledTimes(1);
    const fd = action.mock.calls[0][0];
    expect([...fd.keys()].sort()).toEqual(['enabled', 'referredRewardDollars', 'referrerRewardDollars', 'rewardLabel']);
    expect(fd.get('enabled')).toBe('on');
    expect(fd.get('referrerRewardDollars')).toBe('10');
    expect(fd.get('referredRewardDollars')).toBe('10');
    expect(fd.get('rewardLabel')).toBe('$10 credit');

    tree = screen(action);
    expect(text(theButton(tree)).trim()).toBe('Saved ✓');
    vi.advanceTimersByTime(1999);
    tree = screen(action);
    expect(text(theButton(tree)).trim()).toBe('Saved ✓');
    vi.advanceTimersByTime(1);
    tree = screen(action);
    expect(text(theButton(tree)).trim()).toBe('Save settings');
  });

  it('CONTROL-E6737F2C69C2 a save the action refuses never says Saved and reaches the error page', async () => {
    const refused = Object.assign(new Error('The reward label states an amount the rewards do not pay.'), { digest: 'ACTION_REFUSED:invalid' });
    const action = vi.fn<Action>(async () => { throw refused; });
    let tree = screen(action);
    await expect(submitAs(tree, new Map([[field(tree, 'Reward label'), '$25 credit']]))).rejects.toBe(refused);
    expect(action).toHaveBeenCalledTimes(1);
    tree = screen(action);
    expect(text(theButton(tree)).trim()).toBe('Save settings');
    expect(text(tree)).not.toContain('Saved');
  });

  it('CONTROL-8E9461BBCCA9 CONTROL-FF08B3F2C9CD the Program enabled checkbox is labelled and unticking it turns the program off', async () => {
    const action = vi.fn<Action>(async () => {});
    const tree = screen(action);
    const enabled = field(tree, 'Program enabled');
    expect(enabled.props.name).toBe('enabled');
    expect(enabled.props.type).toBe('checkbox');
    expect(enabled.props.defaultChecked).toBe(true);

    await submitAs(tree, new Map([[enabled, false]]));
    const fd = action.mock.calls[0][0];
    // An unchecked box is left out of the post; the action reads that as off.
    expect(fd.has('enabled')).toBe(false);
    expect(fd.get('enabled') === 'on').toBe(false);
  });

  it('CONTROL-8E9461BBCCA9 CONTROL-FF08B3F2C9CD ticking Program enabled on a paused program turns it on', async () => {
    const action = vi.fn<Action>(async () => {});
    const tree = screen(action, { ...CONFIG, enabled: false });
    const enabled = field(tree, 'Program enabled');
    expect(enabled.props.name).toBe('enabled');
    expect(enabled.props.defaultChecked).toBe(false);
    await submitAs(tree, new Map([[enabled, true]]));
    expect(action.mock.calls[0][0].get('enabled')).toBe('on');
  });

  it('CONTROL-E89E9376E075 CONTROL-32D007BCEA4F the Referrer reward field shows the current dollars and posts a new amount', async () => {
    const action = vi.fn<Action>(async () => {});
    const tree = screen(action, { ...CONFIG, referrerRewardCents: 1250, rewardLabel: 'a thank-you credit' });
    const referrer = field(tree, 'Referrer reward ($)');
    expect(referrer.props.name).toBe('referrerRewardDollars');
    expect(referrer.props.type).toBe('number');
    expect(referrer.props.defaultValue).toBe('12.5');
    expect(referrer.props.min).toBe('0');
    expect(referrer.props.max).toBe(MAX_REFERRAL_REWARD_CENTS / 100);

    await submitAs(tree, new Map([[referrer, '37.5']]));
    const fd = action.mock.calls[0][0];
    expect(fd.get('referrerRewardDollars')).toBe('37.5');
    expect(rewardCentsFromDollars(String(fd.get('referrerRewardDollars')))).toBe(3750);
    // The other reward is untouched.
    expect(fd.get('referredRewardDollars')).toBe('10');
  });

  it('CONTROL-C824D4BF5246 CONTROL-0B64FC6CC263 the Referred reward field shows the current dollars and posts a new amount', async () => {
    const action = vi.fn<Action>(async () => {});
    const tree = screen(action, { ...CONFIG, referredRewardCents: 500, rewardLabel: 'a thank-you credit' });
    const referred = field(tree, 'Referred reward ($)');
    expect(referred.props.name).toBe('referredRewardDollars');
    expect(referred.props.type).toBe('number');
    expect(referred.props.defaultValue).toBe('5');
    expect(referred.props.min).toBe('0');
    expect(referred.props.max).toBe(MAX_REFERRAL_REWARD_CENTS / 100);

    await submitAs(tree, new Map([[referred, '42']]));
    const fd = action.mock.calls[0][0];
    expect(fd.get('referredRewardDollars')).toBe('42');
    expect(rewardCentsFromDollars(String(fd.get('referredRewardDollars')))).toBe(4200);
    expect(fd.get('referrerRewardDollars')).toBe('10');
  });

  it('CONTROL-E3747417BA2F CONTROL-CE87104B0CF8 the Reward label field shows the current label and posts the edited one', async () => {
    const action = vi.fn<Action>(async () => {});
    const tree = screen(action);
    const label = field(tree, 'Reward label');
    expect(label.props.name).toBe('rewardLabel');
    expect(label.props.type).toBe('text');
    expect(label.props.defaultValue).toBe('$10 credit');

    await submitAs(tree, new Map([[label, 'one month of Bubaly Plus']]));
    expect(action.mock.calls[0][0].get('rewardLabel')).toBe('one month of Bubaly Plus');
  });

  it('after a save the form shows the saved values once the page revalidates', async () => {
    const action = vi.fn<Action>(async () => {});
    let tree = screen(action);
    await submitAs(tree, new Map([[field(tree, 'Referrer reward ($)'), '20'], [field(tree, 'Referred reward ($)'), '20'], [field(tree, 'Reward label'), '$20 credit']]));
    // revalidatePath('/admin/marketing/referrals') re-renders the card with the stored config.
    tree = screen(action, { enabled: true, referrerRewardCents: 2000, referredRewardCents: 2000, rewardLabel: '$20 credit' });
    expect(field(tree, 'Referrer reward ($)').props.defaultValue).toBe('20');
    expect(field(tree, 'Referred reward ($)').props.defaultValue).toBe('20');
    expect(field(tree, 'Reward label').props.defaultValue).toBe('$20 credit');
    expect(text(theButton(tree)).trim()).toBe('Saved ✓');
  });

  it('CONTROL-C974A9F31DF2 the Save settings button is the form submit and is disabled and busy while the save is in flight', async () => {
    const action = vi.fn<Action>(async () => {});
    let tree = screen(action);
    let button = theButton(tree);
    expect(button.props.type).toBe('submit');
    expect(text(button).trim()).toBe('Save settings');
    expect(button.props.disabled).toBeFalsy();
    expect(button.props['aria-busy']).toBeUndefined();

    status.pending = true;
    tree = screen(action);
    button = theButton(tree);
    expect(button.props.disabled).toBe(true);
    expect(button.props['aria-busy']).toBe(true);

    status.pending = false;
    await submitAs(tree);
    expect(action).toHaveBeenCalledTimes(1);
    button = theButton(screen(action));
    expect(button.props.disabled).toBeFalsy();
    expect(text(button).trim()).toBe('Saved ✓');
  });
});
