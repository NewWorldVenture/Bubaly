// app/(app)/missions/review-card.tsx — the card a parent sees on /missions for
// each chore a child has handed in. It shows the child's proof photos (each a
// link to the full image), the AI verdict, and three decisions: Approve (with an
// optional "Adjust amount" override of the reward), Ask to redo, and Reject.
// Each decision is a real server action; a refusal is shown on the card.
//
// The real ReviewCard, rendered with tests/helpers/module-harness.tsx. The only
// boundary mocked is the server-action module (and React's hooks, as the
// harness does). `useTransition` is modelled with a slot so the pending state
// is real: it is true from the click until the action's promise settles.
import { createElement, type ReactNode } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => {
  const base = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks) as Record<string, unknown>;
  const useState = base.useState as <T>(initial: T) => [T, (value: T) => void];
  return {
    ...base,
    // React 19: an async transition keeps `isPending` until its promise settles.
    useTransition: () => {
      const [pending, setPending] = useState(false);
      return [pending, (run: () => unknown) => {
        setPending(true);
        void Promise.resolve(run()).finally(() => setPending(false));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

type Result = { ok: true } | { ok: false; error: string };
const actions = vi.hoisted(() => ({
  approve: vi.fn<(fd: FormData) => Promise<Result>>(),
  reject: vi.fn<(fd: FormData) => Promise<Result>>(),
}));
vi.mock('@/app/(app)/missions/actions', () => ({
  approveSubmissionAction: actions.approve,
  rejectSubmissionAction: actions.reject,
}));

const { ReviewCard } = await import('@/app/(app)/missions/review-card');
type Item = Parameters<typeof ReviewCard>[0]['item'];

const ITEM: Item = {
  submissionId: 'sub-7c1',
  choreTitle: 'Tidy the bedroom',
  instructions: 'Bed made, floor clear.',
  memberName: 'Mia',
  memberColor: '#22aa88',
  note: 'Done!',
  status: 'submitted',
  mediaUrls: ['https://signed.invalid/proof/one.jpg', 'https://signed.invalid/proof/two.jpg'],
  aiScore: 72,
  aiStatus: 'passed',
  aiKidFeedback: 'Looks neat.',
  aiParentSummary: null,
  aiIsFallback: false,
  safetyFlags: [],
  recommendedType: 'points',
  recommendedAmount: 15,
  rewardMode: 'ai_points',
  defaultPoints: 10,
  isDisputed: false,
  disputeReason: null,
};

const card = (item: Item = ITEM) => render(h.hooks, createElement(ReviewCard, { item }));

const forms = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'form');
const approveForm = (tree: ReactNode) => forms(tree)[0];
const rejectForm = (tree: ReactNode) => forms(tree)[1];
/** A <button> with no `type` in a form submits it: that is HTML's default. */
const effectiveType = (button: Node) => (button.props.type as string | undefined) ?? 'submit';
const inside = (container: Node, child: Node) => nodes(container.props.children as ReactNode).includes(child);
const fieldNamed = (formNode: Node, name: string) => nodes(formNode.props.children as ReactNode).find((n) => n.type === 'input' && n.props.name === name);

/**
 * Submit a form the way the browser and React 19 do for `<form action={fn}>`:
 * `new FormData(form, submitter)` — each named input's current value (what the
 * user typed, for an uncontrolled one), plus the clicked button's name/value.
 */
function send(formNode: Node, submitter: Node, typed: Map<Node, string> = new Map()): void {
  expect(inside(formNode, submitter)).toBe(true);
  expect(submitter.type).toBe('button');
  expect(effectiveType(submitter)).toBe('submit');
  expect(submitter.props.disabled).toBe(false);
  const fd = new FormData();
  for (const field of nodes(formNode.props.children as ReactNode)) {
    if (field.type !== 'input' || typeof field.props.name !== 'string' || field.props.disabled) continue;
    fd.append(field.props.name, typed.get(field) ?? String(field.props.value ?? field.props.defaultValue ?? ''));
  }
  if (typeof submitter.props.name === 'string') fd.append(submitter.props.name, String(submitter.props.value));
  (formNode.props.action as (fd: FormData) => unknown)(fd);
}

const sent = (mock: typeof actions.approve) => Object.fromEntries([...(mock.mock.calls.at(-1)![0] as FormData).entries()]);

function deferred() {
  let resolve!: (value: Result) => void;
  const promise = new Promise<Result>((r) => { resolve = r; });
  return { promise, resolve };
}

const alertText = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'alert').map(text);
const toggle = (tree: ReactNode) => byName(tree, /^(Adjust amount|Use AI amount)$/, 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  actions.approve.mockReset().mockResolvedValue({ ok: true });
  actions.reject.mockReset().mockResolvedValue({ ok: true });
});

describe('the mission review card', () => {
  it('CONTROL-75E558167364 each proof photo is a link that opens that photo in a new tab, named "Proof"', () => {
    const tree = card();
    const links = nodes(tree).filter((n) => n.type === 'a');
    expect(links.map((a) => a.props.href)).toEqual(ITEM.mediaUrls);
    for (const [index, link] of links.entries()) {
      expect(link.props.target).toBe('_blank');
      expect(link.props.rel).toBe('noreferrer');
      const [img] = nodes(link.props.children as ReactNode).filter((n) => n.type === 'img');
      expect(img.props.src).toBe(ITEM.mediaUrls[index]);
      expect(img.props.alt).toBe('Proof');
    }
    // No photos: no links (and no empty strip).
    expect(nodes(card({ ...ITEM, mediaUrls: [] })).filter((n) => n.type === 'a')).toHaveLength(0);
  });

  it('CONTROL-D73699F03F39 CONTROL-B7C184BB6633 the Approve button submits the approve form and calls the approve action with this submission', async () => {
    const tree = card();
    expect(text(tree)).toContain('Tidy the bedroom');
    const approve = byName(tree, 'Approve', 'button');
    expect(inside(approveForm(tree), approve)).toBe(true);
    expect(inside(rejectForm(tree), approve)).toBe(false);
    expect(nodes(approve).some((n) => n.type === Check)).toBe(true);

    send(approveForm(tree), approve);
    await settle();
    expect(actions.approve).toHaveBeenCalledTimes(1);
    expect(actions.reject).not.toHaveBeenCalled();
    expect(sent(actions.approve)).toEqual({ submission_id: 'sub-7c1', score: '72' });
    expect(alertText(card())).toEqual([]);
  });

  it('CONTROL-D73699F03F39 CONTROL-B7C184BB6633 while an approval is in flight every decision button is disabled and Approve shows a spinner', async () => {
    const reply = deferred();
    actions.approve.mockReturnValueOnce(reply.promise);
    let tree = card();
    send(approveForm(tree), byName(tree, 'Approve', 'button'));

    tree = card();
    const approve = byName(tree, 'Approve', 'button');
    expect(approve.props.disabled).toBe(true);
    expect(nodes(approve).some((n) => n.type === Loader2)).toBe(true);
    expect(byName(tree, 'Ask to redo', 'button').props.disabled).toBe(true);
    expect(byName(tree, 'Reject', 'button').props.disabled).toBe(true);

    reply.resolve({ ok: true });
    await settle();
    tree = card();
    expect(byName(tree, 'Approve', 'button').props.disabled).toBe(false);
    expect(nodes(byName(tree, 'Approve', 'button')).some((n) => n.type === Loader2)).toBe(false);
  });

  it('CONTROL-D73699F03F39 a refused approval is shown on the card, and cleared by the next attempt', async () => {
    actions.approve.mockResolvedValueOnce({ ok: false, error: 'Only parents or guardians can approve.' });
    let tree = card();
    send(approveForm(tree), byName(tree, 'Approve', 'button'));
    await settle();
    tree = card();
    expect(alertText(tree)).toEqual(['Only parents or guardians can approve.']);

    send(approveForm(tree), byName(tree, 'Approve', 'button'));
    await settle();
    expect(actions.approve).toHaveBeenCalledTimes(2);
    expect(alertText(card())).toEqual([]);
  });

  it('CONTROL-241F2DA70B14 the hidden submission_id field carries this card\'s submission, not another\'s', async () => {
    const other = { ...ITEM, submissionId: 'sub-other-99' };
    const tree = card(other);
    const field = fieldNamed(approveForm(tree), 'submission_id')!;
    expect(field.props.type).toBe('hidden');
    expect(field.props.value).toBe('sub-other-99');
    send(approveForm(tree), byName(tree, 'Approve', 'button'));
    await settle();
    expect(sent(actions.approve).submission_id).toBe('sub-other-99');
  });

  it('CONTROL-CD5C65952734 the hidden score field sends the AI score, and is left out when there is none', async () => {
    let tree = card({ ...ITEM, aiScore: 41 });
    const field = fieldNamed(approveForm(tree), 'score')!;
    expect(field.props.type).toBe('hidden');
    expect(field.props.value).toBe(41);
    send(approveForm(tree), byName(tree, 'Approve', 'button'));
    await settle();
    expect(sent(actions.approve).score).toBe('41');
    expect(text(tree)).toContain('Score 41');

    resetHookSlots(h.hooks);
    tree = card({ ...ITEM, aiScore: null });
    expect(fieldNamed(approveForm(tree), 'score')).toBeUndefined();
    send(approveForm(tree), byName(tree, 'Approve', 'button'));
    await settle();
    expect(sent(actions.approve)).toEqual({ submission_id: 'sub-7c1' });
  });

  it('CONTROL-6E8E72471E1C Adjust amount reveals a reward field and Use AI amount hides it again, without submitting anything', async () => {
    let tree = card();
    expect(fieldNamed(approveForm(tree), 'points')).toBeUndefined();
    const adjust = toggle(tree);
    expect(text(adjust).trim()).toBe('Adjust amount');
    // Outside both forms, so clicking it never submits a decision.
    expect(inside(approveForm(tree), adjust)).toBe(false);
    expect(inside(rejectForm(tree), adjust)).toBe(false);

    await (adjust.props.onClick as () => void)();
    tree = card();
    expect(fieldNamed(approveForm(tree), 'points')).toBeDefined();
    expect(text(toggle(tree)).trim()).toBe('Use AI amount');

    await (toggle(tree).props.onClick as () => void)();
    tree = card();
    expect(fieldNamed(approveForm(tree), 'points')).toBeUndefined();
    expect(text(toggle(tree)).trim()).toBe('Adjust amount');
    expect(actions.approve).not.toHaveBeenCalled();
    expect(actions.reject).not.toHaveBeenCalled();
  });

  it('CONTROL-F9824AA4C6A7 the adjusted amount is sent as points for a points chore', async () => {
    let tree = card();
    await (toggle(tree).props.onClick as () => void)();
    tree = card();
    const field = nodes(approveForm(tree)).find((n) => n.type === 'input' && n.props.type === 'number')!;
    expect(field.props.name).toBe('points');
    expect(field.props.placeholder).toBe('points');
    send(approveForm(tree), byName(tree, 'Approve', 'button'), new Map([[field, '37']]));
    await settle();
    expect(sent(actions.approve)).toEqual({ submission_id: 'sub-7c1', score: '72', points: '37' });
  });

  it('CONTROL-F9824AA4C6A7 the adjusted amount is sent as cents for a cash chore', async () => {
    let tree = card({ ...ITEM, rewardMode: 'fixed_cash', recommendedType: 'cash', recommendedAmount: 2.5 });
    expect(text(tree)).toContain('Suggests: $2.50');
    await (toggle(tree).props.onClick as () => void)();
    tree = card({ ...ITEM, rewardMode: 'fixed_cash', recommendedType: 'cash', recommendedAmount: 2.5 });
    const field = nodes(approveForm(tree)).find((n) => n.type === 'input' && n.props.type === 'number')!;
    expect(field.props.name).toBe('cash_cents');
    expect(field.props.placeholder).toBe('cents');
    send(approveForm(tree), byName(tree, 'Approve', 'button'), new Map([[field, '325']]));
    await settle();
    expect(sent(actions.approve)).toEqual({ submission_id: 'sub-7c1', score: '72', cash_cents: '325' });
  });

  it('CONTROL-F9824AA4C6A7 the adjusted amount field refuses a negative reward, in points and in cents', async () => {
    // The server writes the override straight into points_awarded /
    // cash_awarded_cents, so the field is where a negative reward is stopped:
    // the browser will not submit a number input below its min.
    for (const rewardMode of ['ai_points', 'fixed_cash'] as const) {
      resetHookSlots(h.hooks);
      const item = { ...ITEM, rewardMode };
      await (toggle(card(item)).props.onClick as () => void)();
      const field = nodes(approveForm(card(item))).find((n) => n.type === 'input' && n.props.type === 'number')!;
      expect(field.props.name).toBe(rewardMode === 'fixed_cash' ? 'cash_cents' : 'points');
      expect(field.props.min).toBe(0);
      expect(field.props.step).toBe(1);
    }
  });

  it('CONTROL-7D25DE399D30 CONTROL-5A8B185FD808 Ask to redo submits the reject form with redo=1', async () => {
    const tree = card();
    const redo = byName(tree, 'Ask to redo', 'button');
    expect(redo.props.name).toBe('redo');
    expect(redo.props.value).toBe('1');
    expect(inside(approveForm(tree), redo)).toBe(false);
    send(rejectForm(tree), redo);
    await settle();
    expect(actions.reject).toHaveBeenCalledTimes(1);
    expect(actions.approve).not.toHaveBeenCalled();
    expect(sent(actions.reject)).toEqual({ submission_id: 'sub-7c1', redo: '1' });
  });

  it('CONTROL-E7690CFBB180 the reject form\'s hidden submission_id carries this card\'s submission', async () => {
    const tree = card({ ...ITEM, submissionId: 'sub-reject-42' });
    const field = fieldNamed(rejectForm(tree), 'submission_id')!;
    expect(field.props.type).toBe('hidden');
    expect(field.props.value).toBe('sub-reject-42');
    send(rejectForm(tree), byName(tree, 'Reject', 'button'));
    await settle();
    expect(sent(actions.reject).submission_id).toBe('sub-reject-42');
  });

  it('CONTROL-0F55CEF57314 Reject submits the reject form with redo=0, and a refusal is shown on the card', async () => {
    actions.reject.mockResolvedValueOnce({ ok: false, error: 'Could not update the chore.' });
    let tree = card();
    const reject = byName(tree, 'Reject', 'button');
    expect(reject.props.name).toBe('redo');
    expect(reject.props.value).toBe('0');
    send(rejectForm(tree), reject);
    await settle();
    expect(sent(actions.reject)).toEqual({ submission_id: 'sub-7c1', redo: '0' });
    tree = card();
    expect(alertText(tree)).toEqual(['Could not update the chore.']);
    expect(byName(tree, 'Reject', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-7D25DE399D30 while a rejection is in flight the decision buttons are disabled', async () => {
    const reply = deferred();
    actions.reject.mockReturnValueOnce(reply.promise);
    let tree = card();
    send(rejectForm(tree), byName(tree, 'Ask to redo', 'button'));
    tree = card();
    expect(byName(tree, 'Ask to redo', 'button').props.disabled).toBe(true);
    expect(byName(tree, 'Reject', 'button').props.disabled).toBe(true);
    expect(byName(tree, 'Approve', 'button').props.disabled).toBe(true);
    reply.resolve({ ok: true });
    await settle();
    expect(byName(card(), 'Reject', 'button').props.disabled).toBe(false);
  });
});
