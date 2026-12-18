// app/(app)/admin/marketing/reviews/review-row.tsx — one customer review on the
// admin Reviews page (app/(app)/admin/marketing/reviews/page.tsx renders one
// per review). The row shows the rating, title, body, author and date, the
// status and source, and any public reply; its controls approve, feature or
// reject the review, open a reply form and save the reply, and delete it.
//
// The REAL ReviewRow, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the three server actions, React's transition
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
// What React does with a transition and a form in flight, made observable:
// `pending` is true from `start` until its async work settles, and an error the
// work throws is handed on (React 19 rethrows it to the nearest error boundary,
// here app/(app)/admin/error.tsx) instead of being swallowed.
const tx = vi.hoisted(() => ({ pending: false, formPending: false, thrown: [] as unknown[] }));
const asks = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);
const actions = vi.hoisted(() => ({
  moderateReviewAction: vi.fn(async (_id: string, _status: string) => {}),
  replyToReviewAction: vi.fn(async (_fd: FormData) => {}),
  deleteReviewAction: vi.fn(async (_id: string) => {}),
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
vi.mock('@/app/(app)/admin/marketing/reviews/actions', () => actions);

const { ReviewRow } = await import('@/app/(app)/admin/marketing/reviews/review-row');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

type Review = {
  id: string; rating: number; title: string | null; body: string | null;
  author_name: string | null; author_email: string | null; source: string; status: string;
  reply: string | null; submitted_at: string;
};

const PENDING: Review = {
  id: 'review-7',
  rating: 4,
  title: 'Keeps our week straight',
  body: 'The shared calendar finally stopped the double bookings.',
  author_name: 'Grace Hopper',
  author_email: 'grace@example.test',
  source: 'google',
  status: 'pending',
  reply: null,
  // 20:00 UTC on the 4th is already the 5th in Tokyo: the row prints the
  // family's day, whatever zone the test machine runs in.
  submitted_at: '2026-03-04T20:00:00Z',
};

const row = (review: Review) => render(h.hooks, createElement(ReviewRow, { review }));
const buttons = (tree: ReturnType<typeof row>) => nodes(tree).filter((node) => node.type === 'button');
const replyToggle = (tree: ReturnType<typeof row>) => byName(tree, t('adminMarketingReviewsReviewRow.reply'), 'button');
const deleteButton = (tree: ReturnType<typeof row>) => byName(tree, t('a11y.delete'), 'button');

/** The open reply form, located on screen. */
function replyForm(tree: ReturnType<typeof row>): Node {
  const forms = nodes(tree).filter((node) => node.type === 'form');
  expect(forms).toHaveLength(1);
  return forms[0];
}

/**
 * Submit the form as the browser would: a FormData of the form's own named
 * fields, with what the user typed into fields that EXIST in it. Typing into a
 * field the form does not have is an error, not an injected value.
 */
async function submitForm(formNode: Node, typed: Record<string, string>): Promise<FormData> {
  const fields = nodes(formNode.props.children as never).filter((node) => typeof node.props.name === 'string');
  const fd = new FormData();
  for (const field of fields) {
    const name = field.props.name as string;
    fd.set(name, String(name in typed ? typed[name] : (field.props.value ?? field.props.defaultValue ?? '')));
  }
  for (const name of Object.keys(typed)) {
    if (!fields.some((field) => field.props.name === name)) throw new Error(`the form has no field named ${name}`);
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
  actions.moderateReviewAction.mockReset().mockResolvedValue(undefined);
  actions.replyToReviewAction.mockReset().mockResolvedValue(undefined);
  actions.deleteReviewAction.mockReset().mockResolvedValue(undefined);
});

describe('the admin review row', () => {
  it('shows the review: its stars, title, body, author, the family-day date, status and source', () => {
    const tree = row(PENDING);
    const screen = text(tree);
    expect(nodes(tree).some((node) => node.props['aria-label'] === '4 stars')).toBe(true);
    expect(screen).toContain('Keeps our week straight');
    expect(screen).toContain('The shared calendar finally stopped the double bookings.');
    expect(screen).toContain('Grace Hopper · grace@example.test');
    const tokyo = createFormat('en-US', t, 'Asia/Tokyo').fmtDate(PENDING.submitted_at);
    expect(tokyo).not.toBe(createFormat('en-US', t, 'UTC').fmtDate(PENDING.submitted_at));
    expect(screen).toContain(tokyo);
    expect(screen).toContain('Pending');
    expect(screen).toContain('Google');
    expect(screen).not.toContain(t('adminMarketingReviewsReviewRow.yourReply'));
  });

  it('the Approve button approves the review, is disabled while the write is in flight, and the refreshed row shows it approved', async () => {
    let finish: () => void = () => {};
    actions.moderateReviewAction.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    let tree = row(PENDING);
    const approve = byName(tree, 'Approve', 'button');
    expect(approve.props.disabled).toBe(false);
    await click(approve);
    expect(actions.moderateReviewAction).toHaveBeenCalledTimes(1);
    expect(actions.moderateReviewAction).toHaveBeenCalledWith('review-7', 'approved');

    // While the action runs, the three moderation buttons are disabled.
    tree = row(PENDING);
    expect(byName(tree, 'Approve', 'button').props.disabled).toBe(true);
    expect(byName(tree, 'Feature', 'button').props.disabled).toBe(true);
    expect(byName(tree, 'Reject', 'button').props.disabled).toBe(true);
    finish();
    await settle();
    expect(tx.pending).toBe(false);

    // The page re-renders the row from the revalidated read.
    tree = row({ ...PENDING, status: 'approved' });
    expect(text(tree)).toContain('Approved');
    expect(allByName(tree, 'Approve', 'button')).toHaveLength(0);
    expect(byName(tree, 'Feature', 'button').props.disabled).toBe(false);
  });

  it('the Feature button features the review and the refreshed row shows it featured', async () => {
    let tree = row({ ...PENDING, status: 'approved' });
    await click(byName(tree, 'Feature', 'button'));
    expect(actions.moderateReviewAction).toHaveBeenCalledTimes(1);
    expect(actions.moderateReviewAction).toHaveBeenCalledWith('review-7', 'featured');
    tree = row({ ...PENDING, status: 'featured' });
    expect(text(tree)).toContain('Featured');
    expect(allByName(tree, 'Feature', 'button')).toHaveLength(0);
    expect(byName(tree, 'Approve', 'button')).toBeTruthy();
  });

  it('the Reject button rejects the review, and a refused write is not swallowed', async () => {
    let tree = row(PENDING);
    await click(byName(tree, 'Reject', 'button'));
    expect(actions.moderateReviewAction).toHaveBeenCalledWith('review-7', 'rejected');
    tree = row({ ...PENDING, status: 'rejected' });
    expect(text(tree)).toContain('Rejected');
    expect(allByName(tree, 'Reject', 'button')).toHaveLength(0);

    // A refused moderation reaches the section's error page, not silence.
    const refused = new Error('Could not moderate the review.');
    actions.moderateReviewAction.mockRejectedValueOnce(refused);
    await click(byName(row(PENDING), 'Reject', 'button'));
    await settle();
    expect(tx.thrown).toEqual([refused]);
  });

  it('the Reply button opens the reply form prefilled with the current reply, and closes it again', async () => {
    const replied = { ...PENDING, reply: 'Thank you, Grace!' };
    let tree = row(replied);
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(0);
    const toggle = replyToggle(tree);
    expect(text(toggle).trim()).toBe('Reply');
    await click(toggle);
    tree = row(replied);
    const textarea = nodes(replyForm(tree)).find((node) => node.type === 'textarea')!;
    expect(textarea.props.name).toBe('reply');
    expect(textarea.props.defaultValue).toBe('Thank you, Grace!');
    await click(replyToggle(tree));
    tree = row(replied);
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(0);
  });

  it('the reply form saves the typed reply for this review, closes, and the refreshed row shows the reply', async () => {
    await click(replyToggle(row(PENDING)));
    let tree = row(PENDING);
    const formNode = replyForm(tree);
    const hidden = nodes(formNode).find((node) => node.type === 'input')!;
    expect(hidden.props.type).toBe('hidden');
    expect(hidden.props.name).toBe('id');
    expect(hidden.props.value).toBe('review-7');
    const textarea = nodes(formNode).find((node) => node.type === 'textarea')!;
    expect(textarea.props.placeholder).toBe('Write a public reply…');
    expect(textarea.props.name).toBe('reply');
    expect(textarea.props.defaultValue).toBe('');

    await submitForm(formNode, { reply: 'Thanks Grace, see you on the family calendar.' });
    expect(actions.replyToReviewAction).toHaveBeenCalledTimes(1);
    const sent = actions.replyToReviewAction.mock.calls[0][0];
    expect(sent.get('id')).toBe('review-7');
    expect(sent.get('reply')).toBe('Thanks Grace, see you on the family calendar.');

    tree = row({ ...PENDING, reply: 'Thanks Grace, see you on the family calendar.' });
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(0);
    expect(text(tree)).toContain('Your reply');
    expect(text(tree)).toContain('Thanks Grace, see you on the family calendar.');
  });

  it('the hidden id field sends the id of the review the form belongs to', async () => {
    const other = { ...PENDING, id: 'review-42' };
    await click(replyToggle(row(other)));
    const formNode = replyForm(row(other));
    const hidden = nodes(formNode).find((node) => node.type === 'input' && node.props.name === 'id')!;
    expect(hidden.props.value).toBe('review-42');
    await submitForm(formNode, { reply: 'Noted.' });
    expect(actions.replyToReviewAction.mock.calls[0][0].get('id')).toBe('review-42');
  });

  it('the reply form keeps itself open when the save is refused', async () => {
    const refused = new Error('Could not reply to the review.');
    actions.replyToReviewAction.mockRejectedValueOnce(refused);
    await click(replyToggle(row(PENDING)));
    await submitForm(replyForm(row(PENDING)), { reply: 'Will this land?' });
    await settle();
    expect(tx.thrown).toEqual([refused]);
    expect(nodes(row(PENDING)).filter((node) => node.type === 'form')).toHaveLength(1);
  });

  it('the Save reply button is the form\'s submit, named, and disabled while the form is in flight', async () => {
    await click(replyToggle(row(PENDING)));
    let formNode = replyForm(row(PENDING));
    const save = byName(formNode, 'Save reply', 'button');
    expect(save.props.type).toBe('submit');
    expect(save.props.disabled).toBeFalsy();
    tx.formPending = true;
    formNode = replyForm(row(PENDING));
    const busy = byName(formNode, 'Save reply', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['aria-busy']).toBe(true);
  });

  it('the Delete button is named and deletes this review', async () => {
    const tree = row(PENDING);
    const remove = deleteButton(tree);
    expect(remove.props['aria-label']).toBe('Delete');
    expect(buttons(tree).at(-1)).toBe(remove);
    await click(remove);
    expect(asks).toHaveLength(1);
    expect(actions.deleteReviewAction).toHaveBeenCalledTimes(1);
    expect(actions.deleteReviewAction).toHaveBeenCalledWith('review-7');
  });

  it('the Delete button asks first, naming the review, and deletes nothing when the admin cancels', async () => {
    h.confirmAnswer = false;
    await click(deleteButton(row(PENDING)));
    expect(asks).toEqual([{ title: 'Delete “Keeps our week straight”?', body: 'This can’t be undone.', confirmLabel: 'Delete' }]);
    expect(actions.deleteReviewAction).not.toHaveBeenCalled();
  });

  it('the Delete question names an untitled review by its author', async () => {
    h.confirmAnswer = false;
    await click(deleteButton(row({ ...PENDING, title: null })));
    expect(asks.map((ask) => ask.title)).toEqual(['Delete “Grace Hopper”?']);
    expect(actions.deleteReviewAction).not.toHaveBeenCalled();
  });

  it('the Delete button cannot send a second delete while the first is in flight', async () => {
    let finish: () => void = () => {};
    actions.deleteReviewAction.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    await click(deleteButton(row(PENDING)));
    expect(deleteButton(row(PENDING)).props.disabled).toBe(true);
    finish();
    await settle();
    expect(actions.deleteReviewAction).toHaveBeenCalledTimes(1);
  });
});
