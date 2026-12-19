// app/(app)/admin/marketing/loyalty/redemption-row.tsx — one reward redemption
// on the admin Loyalty page (app/(app)/admin/marketing/loyalty/page.tsx renders
// one per redemption). The row shows the reward, its cost in points, the family
// and the day it was redeemed, any fulfillment code and notes, and its status.
// While the redemption is pending it offers Fulfill, which opens a form for a
// fulfillment code and notes ending in "Mark fulfilled", and "Cancel & refund",
// which cancels the redemption and gives the points back.
//
// The REAL RedemptionRow, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the two server actions, React's transition
// and form-status hooks (so the pending state is observable without a DOM),
// confirm and the locale provider. The page re-renders the row with new props
// after an action's revalidatePath; the tests do the same to read the screen
// after a write.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createFormat } from '@/lib/utils/format';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
// `pending` is true from `start` until its async work settles, and an error the
// work throws is handed on (React 19 rethrows it to the nearest error boundary,
// here app/(app)/admin/error.tsx) instead of being swallowed.
const tx = vi.hoisted(() => ({ pending: false, formPending: false, thrown: [] as unknown[] }));
const asks = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);
const actions = vi.hoisted(() => ({
  fulfillRedemptionAction: vi.fn(async (_fd: FormData) => {}),
  cancelRedemptionAction: vi.fn(async (_id: string) => {}),
}));

vi.mock('react', async (original) => {
  const withSlots = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return {
    ...withSlots,
    useTransition: () => [tx.pending, (run: () => unknown) => {
      tx.pending = true;
      void Promise.resolve()
        .then(run)
        .catch((error: unknown) => { tx.thrown.push(error); })
        .finally(() => { tx.pending = false; });
    }],
  };
});
vi.mock('react-dom', async (original) => ({ ...await original<object>(), useFormStatus: () => ({ pending: tx.formPending }) }));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { asks.push(request); return h.confirmAnswer; },
}));
vi.mock('@/app/(app)/admin/marketing/loyalty/actions', () => actions);

const { RedemptionRow } = await import('@/app/(app)/admin/marketing/loyalty/redemption-row');
type Redemption = Parameters<typeof RedemptionRow>[0]['redemption'];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const PENDING: Redemption = {
  id: 'redemption-9',
  reward_name: 'Movie night pass',
  cost_points: 1500,
  status: 'pending',
  code: null,
  notes: null,
  // 20:00 UTC on the 4th is already the 5th in Tokyo: the row prints the
  // family's day, whatever zone the test machine runs in.
  created_at: '2026-03-04T20:00:00Z',
  family_label: 'The Lovelace family',
};

const row = (redemption: Redemption) => render(h.hooks, createElement(RedemptionRow, { redemption }));
const forms = (tree: ReturnType<typeof row>) => nodes(tree).filter((node) => node.type === 'form');
const fulfillToggle = (tree: ReturnType<typeof row>) => byName(tree, t('adminMarketingLoyaltyRedemptionRow.fulfill'), 'button');
const cancelButton = (tree: ReturnType<typeof row>) => byName(tree, t('adminMarketingLoyaltyRedemptionRow.cancelAmpRefund'), 'button');

function fulfillForm(tree: ReturnType<typeof row>): Node {
  const open = forms(tree);
  expect(open).toHaveLength(1);
  return open[0];
}

/** A field of the open form, located by its visible prompt (its placeholder). */
function fieldByPrompt(formNode: Node, prompt: string): Node {
  const found = nodes(formNode).filter((node) => node.type === 'input' && node.props.placeholder === prompt);
  expect(found).toHaveLength(1);
  return found[0];
}

/**
 * Submit the form as the browser would: a FormData of the form's own named
 * fields, with what the user typed into fields that EXIST in it. Typing into a
 * field the form does not have is an error, not an injected value.
 */
async function submitForm(formNode: Node, typed: Record<string, string>): Promise<FormData> {
  const fields = nodes(formNode.props.children as never).filter((node) => typeof node.props.name === 'string');
  for (const name of Object.keys(typed)) {
    if (!fields.some((field) => field.props.name === name)) throw new Error(`the form has no field named ${name}`);
  }
  const fd = new FormData();
  for (const field of fields) {
    const name = field.props.name as string;
    fd.set(name, String(name in typed ? typed[name] : (field.props.value ?? field.props.defaultValue ?? '')));
  }
  await (formNode.props.action as (data: FormData) => unknown)(fd);
  await settle();
  return fd;
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.timeZone = 'Asia/Tokyo';
  h.confirmAnswer = true;
  tx.pending = false;
  tx.formPending = false;
  tx.thrown = [];
  asks.length = 0;
  actions.fulfillRedemptionAction.mockReset().mockResolvedValue(undefined);
  actions.cancelRedemptionAction.mockReset().mockResolvedValue(undefined);
});

describe('the admin redemption row', () => {
  it('shows the reward, its cost, the family, the family-day date and the status', () => {
    const tree = row(PENDING);
    const screen = text(tree);
    expect(screen).toContain('Movie night pass');
    expect(screen).toContain('1,500 pts');
    const tokyo = createFormat('en-US', t, 'Asia/Tokyo').fmtDate(PENDING.created_at);
    expect(tokyo).not.toBe(createFormat('en-US', t, 'UTC').fmtDate(PENDING.created_at));
    expect(screen).toContain(`The Lovelace family · ${tokyo}`);
    expect(screen).toContain('pending');
    expect(forms(tree)).toHaveLength(0);
  });

  it('a fulfilled or cancelled redemption offers neither Fulfill nor Cancel & refund, and shows its code and notes', () => {
    const done = row({ ...PENDING, status: 'fulfilled', code: 'MOVIE-7731', notes: 'Emailed to Ada' });
    expect(allByName(done, 'Fulfill', 'button')).toHaveLength(0);
    expect(allByName(done, 'Cancel & refund', 'button')).toHaveLength(0);
    expect(text(done)).toContain('MOVIE-7731');
    expect(text(done)).toContain('Emailed to Ada');
    const cancelled = row({ ...PENDING, status: 'cancelled' });
    expect(allByName(cancelled, 'Fulfill', 'button')).toHaveLength(0);
    expect(allByName(cancelled, 'Cancel & refund', 'button')).toHaveLength(0);
    expect(text(cancelled)).toContain('cancelled');
  });

  it('the Fulfill button opens the fulfillment form and closes it again', async () => {
    let tree = row(PENDING);
    const toggle = fulfillToggle(tree);
    expect(text(toggle).trim()).toBe('Fulfill');
    expect(forms(tree)).toHaveLength(0);
    await click(toggle);
    tree = row(PENDING);
    expect(forms(tree)).toHaveLength(1);
    expect(byName(fulfillForm(tree), 'Mark fulfilled', 'button')).toBeTruthy();
    await click(fulfillToggle(tree));
    tree = row(PENDING);
    expect(forms(tree)).toHaveLength(0);
  });

  it('the Cancel & refund button cancels this redemption, is disabled while the cancel is in flight, and the refreshed row shows it cancelled', async () => {
    let finish: () => void = () => {};
    actions.cancelRedemptionAction.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    let tree = row(PENDING);
    const cancel = cancelButton(tree);
    expect(text(cancel).trim()).toBe('Cancel & refund');
    expect(cancel.props.disabled).toBe(false);
    await click(cancel);
    expect(asks).toHaveLength(1);
    expect(actions.cancelRedemptionAction).toHaveBeenCalledTimes(1);
    expect(actions.cancelRedemptionAction).toHaveBeenCalledWith('redemption-9');

    tree = row(PENDING);
    expect(cancelButton(tree).props.disabled).toBe(true);
    finish();
    await settle();
    expect(tx.pending).toBe(false);

    tree = row({ ...PENDING, status: 'cancelled' });
    expect(text(tree)).toContain('cancelled');
    expect(allByName(tree, 'Cancel & refund', 'button')).toHaveLength(0);
  });

  it('the Cancel & refund button asks first, naming the reward, the family and the points, and cancels nothing when the admin says no', async () => {
    h.confirmAnswer = false;
    await click(cancelButton(row(PENDING)));
    expect(asks).toEqual([{
      title: 'Cancel “Movie night pass” for The Lovelace family and refund 1,500 points?',
      body: 'This can’t be undone.',
      confirmLabel: 'Cancel & refund',
    }]);
    expect(actions.cancelRedemptionAction).not.toHaveBeenCalled();
    expect(tx.pending).toBe(false);
    expect(text(row(PENDING))).toContain('pending');
    expect(cancelButton(row(PENDING)).props.disabled).toBe(false);
  });

  it('the Cancel & refund button does not swallow a refused cancel', async () => {
    const refused = new Error('Redemption was already processed.');
    actions.cancelRedemptionAction.mockRejectedValueOnce(refused);
    await click(cancelButton(row(PENDING)));
    await settle();
    expect(tx.thrown).toEqual([refused]);
  });

  it('the fulfillment form marks this redemption fulfilled with the typed code and notes, closes, and the refreshed row shows them', async () => {
    await click(fulfillToggle(row(PENDING)));
    let tree = row(PENDING);
    const formNode = fulfillForm(tree);
    await submitForm(formNode, { code: 'MOVIE-7731', notes: 'Emailed to Ada on Friday' });
    expect(actions.fulfillRedemptionAction).toHaveBeenCalledTimes(1);
    const sent = actions.fulfillRedemptionAction.mock.calls[0][0];
    expect(sent.get('id')).toBe('redemption-9');
    expect(sent.get('code')).toBe('MOVIE-7731');
    expect(sent.get('notes')).toBe('Emailed to Ada on Friday');

    tree = row({ ...PENDING, status: 'fulfilled', code: 'MOVIE-7731', notes: 'Emailed to Ada on Friday' });
    expect(forms(tree)).toHaveLength(0);
    expect(text(tree)).toContain('fulfilled');
    expect(text(tree)).toContain('MOVIE-7731');
    expect(text(tree)).toContain('Emailed to Ada on Friday');
  });

  it('the fulfillment form stays open when the fulfill is refused', async () => {
    const refused = new Error('Redemption not found or already processed.');
    actions.fulfillRedemptionAction.mockRejectedValueOnce(refused);
    await click(fulfillToggle(row(PENDING)));
    await submitForm(fulfillForm(row(PENDING)), { code: 'X-1' });
    await settle();
    expect(tx.thrown).toEqual([refused]);
    expect(forms(row(PENDING))).toHaveLength(1);
  });

  it('the hidden id field sends the id of the redemption the form belongs to', async () => {
    const other = { ...PENDING, id: 'redemption-42' };
    await click(fulfillToggle(row(other)));
    const formNode = fulfillForm(row(other));
    const hidden = nodes(formNode).filter((node) => node.type === 'input' && node.props.name === 'id');
    expect(hidden).toHaveLength(1);
    expect(hidden[0].props.type).toBe('hidden');
    expect(hidden[0].props.value).toBe('redemption-42');
    await submitForm(formNode, {});
    expect(actions.fulfillRedemptionAction.mock.calls[0][0].get('id')).toBe('redemption-42');
  });

  it('the fulfillment code field is named code, starts empty and sends what the admin typed', async () => {
    await click(fulfillToggle(row(PENDING)));
    const formNode = fulfillForm(row(PENDING));
    const code = fieldByPrompt(formNode, 'Fulfillment code (optional)');
    expect(code.props.name).toBe('code');
    expect(code.props.value ?? code.props.defaultValue ?? '').toBe('');
    await submitForm(formNode, { code: 'GIFT-0042-ZX' });
    const sent = actions.fulfillRedemptionAction.mock.calls[0][0];
    expect(sent.get('code')).toBe('GIFT-0042-ZX');
    expect(sent.get('notes')).toBe('');
  });

  it('the notes field is named notes, starts empty and sends what the admin typed', async () => {
    await click(fulfillToggle(row(PENDING)));
    const formNode = fulfillForm(row(PENDING));
    const notes = fieldByPrompt(formNode, 'Notes (optional)');
    expect(notes.props.name).toBe('notes');
    expect(notes.props.value ?? notes.props.defaultValue ?? '').toBe('');
    await submitForm(formNode, { notes: 'Posted the voucher by hand' });
    const sent = actions.fulfillRedemptionAction.mock.calls[0][0];
    expect(sent.get('notes')).toBe('Posted the voucher by hand');
    expect(sent.get('code')).toBe('');
  });

  it('the Mark fulfilled button is the form\'s submit, named, and disabled while the form is in flight', async () => {
    await click(fulfillToggle(row(PENDING)));
    let formNode = fulfillForm(row(PENDING));
    const submitButton = byName(formNode, 'Mark fulfilled', 'button');
    expect(submitButton.props.type).toBe('submit');
    expect(submitButton.props.disabled).toBeFalsy();
    tx.formPending = true;
    formNode = fulfillForm(row(PENDING));
    const busy = byName(formNode, 'Mark fulfilled', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['aria-busy']).toBe(true);
  });
});
