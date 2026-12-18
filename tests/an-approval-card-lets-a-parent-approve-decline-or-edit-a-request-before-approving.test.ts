// components/approvals/approval-card.tsx — the approval card a parent decides
// from on Home, the trust inbox, a run page and in chat. It shows the request
// in plain words (title, consequences, who asked, cost, expiry, what Bubaly
// looked at) and three buttons: Decline, Edit and Approve. Edit opens a small
// dialog over the request's editable scalars whose Save & approve sends the
// corrected values.
//
// The REAL ApprovalCard (and its EditApprovalModal), rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// two server actions, the router, toast, the locale provider and the UI
// primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { ApprovalCardData } from '@/lib/approvals/card-data';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ decideApproval: vi.fn(), editAndApproveApproval: vi.fn() }));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(app)/dashboard/approvals-actions', () => actions);
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);

const { ApprovalCard } = await import('@/components/approvals/approval-card');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const NOW = new Date('2026-10-10T15:00:00Z');
const TITLE = 'Schedule Saturday family plan';

const APPROVAL: ApprovalCardData = {
  id: 'appr-1',
  title: TITLE,
  summary: 'Four changes to Saturday.',
  consequences: ['Adds soccer at 9:00 AM Saturday', 'Reminds Emma to pack her uniform'],
  domain: 'calendar',
  requestedBy: null,
  agent: 'concierge',
  requestedAt: '2026-10-10T09:30:00Z',
  expiresAt: '2026-10-12T15:00:00Z',
  runId: 'run-1',
  amountCents: 4200,
  canEdit: true,
  editableFields: [
    { key: 'title', label: 'Title', value: 'Soccer', type: 'text' },
    { key: 'guests', label: 'Guests', value: 3, type: 'number' },
    { key: 'all_day', label: 'All day', value: false, type: 'boolean' },
  ],
  basedOn: { read: ['schedule', 'activities'], withheld: ['money'] },
};

type Props = { approval?: ApprovalCardData; canDecide?: boolean; compact?: boolean; onResult?: (r: unknown) => void };
let onResult: ReturnType<typeof vi.fn>;
const card = (props: Props = {}) => render(h.hooks, createElement(ApprovalCard, {
  approval: APPROVAL, canDecide: true, onResult, ...props,
} as Parameters<typeof ApprovalCard>[0]));

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const article = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'article')!;
const decline = (tree: ReactNode) => byName(tree, `Decline: ${TITLE}`, 'button');
const approve = (tree: ReactNode) => byName(tree, `Approve: ${TITLE}`, 'button');
const edit = (tree: ReactNode) => byName(tree, `Edit: ${TITLE}`, 'button');

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}

/** The checkbox row: a <label> that holds the checkbox and the field's own label text. */
function checkboxRow(tree: ReactNode, label: string): { row: Node; box: Node } {
  const row = nodes(tree).find((node) => node.type === 'label' && text(node).trim() === label
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'input' && child.props.type === 'checkbox'));
  if (!row) throw new Error(`no checkbox labelled ${label}`);
  const box = nodes(row.props.children as ReactNode).find((child) => child.type === 'input')!;
  return { row, box };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

async function openEdit(): Promise<ReactNode> {
  await click(edit(card()));
  return card();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.timeZone = 'UTC';
  onResult = vi.fn();
  actions.decideApproval.mockReset();
  actions.editAndApproveApproval.mockReset();
  router.refresh.mockReset();
});
afterEach(() => { vi.useRealTimers(); });

describe('an approval card', () => {
  it('shows the request in plain words: title, cost, consequences, who asked, when and the deadline', () => {
    const tree = card();
    expect(text(nodes(tree).find((node) => node.type === 'h3'))).toBe(TITLE);
    expect(has(tree, '$42')).toBe(true);
    expect(has(tree, t('approval.bubalyWill'))).toBe(true);
    for (const line of APPROVAL.consequences) expect(has(tree, line)).toBe(true);
    expect(has(tree, 'Bubaly')).toBe(true);
    expect(has(tree, '· Oct 10, 9:30 AM')).toBe(true);
    expect(has(tree, t('approvalCard.expiresInDays', { n: 2 }))).toBe(true);
    expect(article(tree).props['aria-busy']).toBe(false);
  });

  it('CONTROL-78C9698274FD the "What Bubaly looked at" disclosure names the slices read and withheld, and stays off the compact card', () => {
    const tree = card();
    const details = nodes(tree).filter((node) => node.type === 'details');
    expect(details).toHaveLength(1);
    const summary = nodes(details[0].props.children as ReactNode).filter((node) => node.type === 'summary');
    expect(summary).toHaveLength(1);
    expect(text(summary[0])).toBe(t('approval.basedOn'));
    expect(String(summary[0].props.className)).toContain('focus-ring');
    const revealed = text(details[0]);
    expect(revealed).toContain(`${t('trustActivity.read')} · ${t('trustActivity.sliceSchedule')} · ${t('trustActivity.sliceActivities')}`);
    expect(revealed).toContain(`${t('trustActivity.withheld')} · ${t('trustActivity.sliceMoney')}`);

    resetHookSlots(h.hooks);
    expect(nodes(card({ compact: true })).filter((node) => node.type === 'details')).toHaveLength(0);
  });

  describe('the Decline button', () => {
    it('CONTROL-820F061DF8A9 Decline is named for the request, locks the card while it declines, then reports the outcome and refreshes', async () => {
      const reply = deferred<unknown>();
      actions.decideApproval.mockReturnValue(reply.promise);
      const tree = card();
      const button = decline(tree);
      expect(button.props.type).toBe('button');
      expect(button.props.disabled).toBe(false);

      await click(button);
      expect(actions.decideApproval).toHaveBeenCalledTimes(1);
      expect(actions.decideApproval).toHaveBeenCalledWith({ id: 'appr-1', decision: 'rejected' });

      const pending = card();
      expect(article(pending).props['aria-busy']).toBe(true);
      expect(has(decline(pending), 'Declining…')).toBe(true);
      expect(decline(pending).props.disabled).toBe(true);
      expect(approve(pending).props.disabled).toBe(true);
      expect(edit(pending).props.disabled).toBe(true);
      // A second tap while it runs sends nothing.
      await click(decline(pending));
      expect(actions.decideApproval).toHaveBeenCalledTimes(1);

      reply.resolve({ ok: true, data: { status: 'rejected', executed: false, resumedRunId: null, summary: 'Declined — nothing was changed.' } });
      await settle();
      const done = card();
      expect(h.toasts.success).toEqual(['Declined — nothing was changed.']);
      expect(onResult).toHaveBeenCalledWith({ decision: 'rejected', summary: 'Declined — nothing was changed.', resumedRunId: null });
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(article(done).props['aria-busy']).toBe(false);
      expect(has(decline(done), 'Declining…')).toBe(false);
      expect(decline(done).props.disabled).toBe(false);
    });

    it('CONTROL-820F061DF8A9 a refused decline shows the service error and leaves the card to decide again', async () => {
      actions.decideApproval.mockResolvedValue({ ok: false, error: 'Only a parent can decide this.' });
      await click(decline(card()));
      const tree = card();
      expect(h.toasts.error).toEqual(['Only a parent can decide this.']);
      expect(h.toasts.success).toEqual([]);
      expect(onResult).not.toHaveBeenCalled();
      expect(router.refresh).not.toHaveBeenCalled();
      expect(decline(tree).props.disabled).toBe(false);
      expect(approve(tree).props.disabled).toBe(false);
    });

    it('CONTROL-820F061DF8A9 CONTROL-6AA37AE79714 an expired request cannot be declined, edited or approved, and a non-manager sees only a waiting note', () => {
      const expired = card({ approval: { ...APPROVAL, expiresAt: '2026-10-10T14:00:00Z' } });
      expect(has(expired, t('approvalCard.expired'))).toBe(true);
      expect(decline(expired).props.disabled).toBe(true);
      expect(approve(expired).props.disabled).toBe(true);
      expect(edit(expired).props.disabled).toBe(true);

      resetHookSlots(h.hooks);
      const viewer = card({ canDecide: false });
      expect(nodes(viewer).filter((node) => node.type === 'button')).toHaveLength(0);
      expect(has(viewer, t('approval.waitingForAParentOrAdult'))).toBe(true);
    });
  });

  describe('the Approve button', () => {
    it('CONTROL-6AA37AE79714 Approve is named for the request, shows Approving… while it runs, then reports the outcome and the resumed run', async () => {
      const reply = deferred<unknown>();
      actions.decideApproval.mockReturnValue(reply.promise);
      const button = approve(card());
      expect(button.props.type).toBe('button');
      expect(has(button, 'Approve')).toBe(true);

      await click(button);
      expect(actions.decideApproval).toHaveBeenCalledWith({ id: 'appr-1', decision: 'approved' });
      const pending = card();
      expect(has(approve(pending), 'Approving…')).toBe(true);
      expect(approve(pending).props.disabled).toBe(true);
      expect(decline(pending).props.disabled).toBe(true);

      reply.resolve({ ok: true, data: { status: 'approved', executed: true, resumedRunId: 'run-1', summary: 'Approved — Bubaly is on it.' } });
      await settle();
      const done = card();
      expect(h.toasts.success).toEqual(['Approved — Bubaly is on it.']);
      expect(onResult).toHaveBeenCalledWith({ decision: 'approved', summary: 'Approved — Bubaly is on it.', resumedRunId: 'run-1' });
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(approve(done).props.disabled).toBe(false);
      expect(has(approve(done), 'Approving…')).toBe(false);
    });

    it('CONTROL-6AA37AE79714 on a two-approver rule Approve counts the vote it adds, and a vote that is not yet enough reports pending', async () => {
      actions.decideApproval.mockResolvedValue({ ok: true, data: { status: 'pending', summary: 'Your approval is recorded — one more needed.' } });
      const tree = card({ approval: { ...APPROVAL, requiredApprovals: 2, approvalsRecorded: 0, parentsOnly: true } });
      expect(has(tree, 'Needs 2 parents — 0 recorded')).toBe(true);
      expect(text(approve(tree))).toContain('Approve (1 of 2)');

      await click(approve(tree));
      expect(actions.decideApproval).toHaveBeenCalledWith({ id: 'appr-1', decision: 'approved' });
      expect(h.toasts.success).toEqual(['Your approval is recorded — one more needed.']);
      expect(onResult).toHaveBeenCalledWith({ decision: 'pending', summary: 'Your approval is recorded — one more needed.' });
      expect(router.refresh).toHaveBeenCalledTimes(1);
    });

    it('CONTROL-6AA37AE79714 a failed approve shows the error and does not report a decision', async () => {
      actions.decideApproval.mockResolvedValue({ ok: false, error: 'This request has expired.' });
      await click(approve(card()));
      expect(h.toasts.error).toEqual(['This request has expired.']);
      expect(onResult).not.toHaveBeenCalled();
      expect(approve(card()).props.disabled).toBe(false);
    });
  });

  describe('the Edit button and its dialog', () => {
    it('CONTROL-5E4DE7F9194A Edit is named for the request and opens the edit dialog; it is absent when there is nothing to edit', async () => {
      const tree = card();
      const button = edit(tree);
      expect(button.props.type).toBe('button');
      expect(has(button, t('approval.edit'))).toBe(true);
      expect(dialogs(tree)).toHaveLength(0);

      await click(button);
      const opened = card();
      expect(dialogs(opened)).toHaveLength(1);
      expect(dialogs(opened)[0].props['aria-label']).toBe(t('approval.editBeforeApproving'));

      resetHookSlots(h.hooks);
      expect(allByName(card({ approval: { ...APPROVAL, editableFields: [] } }), `Edit: ${TITLE}`)).toHaveLength(0);
      resetHookSlots(h.hooks);
      expect(allByName(card({ approval: { ...APPROVAL, canEdit: false } }), `Edit: ${TITLE}`)).toHaveLength(0);
    });

    it('CONTROL-FDBE85DBE7E0 the edit dialog is mounted only for an editable request, titled for the request, and prefilled with its current values', async () => {
      const closed = card();
      expect(dialogs(closed)).toHaveLength(0);
      const tree = await openEdit();
      const dialog = dialogs(tree)[0];
      expect(dialog.props['aria-label']).toBe(t('approval.editBeforeApproving'));
      expect(field(tree, 'Title').props.value).toBe('Soccer');
      expect(field(tree, 'Guests').props.value).toBe('3');
      expect(checkboxRow(tree, 'All day').box.props.checked).toBe(false);

      resetHookSlots(h.hooks);
      const viewer = card({ canDecide: false });
      expect(dialogs(viewer)).toHaveLength(0);
      expect(allByName(viewer, `Edit: ${TITLE}`)).toHaveLength(0);
    });

    it('CONTROL-915E3861FB23 the dialog\'s own close (Escape or the backdrop) dismisses it without deciding anything', async () => {
      const tree = await openEdit();
      const dialog = dialogs(tree)[0];
      (dialog.props.onClose as () => void)();
      const after = card();
      expect(dialogs(after)).toHaveLength(0);
      expect(actions.editAndApproveApproval).not.toHaveBeenCalled();
      expect(actions.decideApproval).not.toHaveBeenCalled();
      expect(approve(after).props.disabled).toBe(false);
    });

    it('CONTROL-ADD71C2BC246 submitting the form sends the corrected values, closes the dialog and reports the approval', async () => {
      actions.editAndApproveApproval.mockResolvedValue({ ok: true, data: { status: 'modified', resumedRunId: 'run-1' } });
      let tree: ReactNode = await openEdit();
      change(field(tree, 'Title'), 'Swim practice');
      tree = card();
      change(field(tree, 'Guests'), '5');
      tree = card();
      const formNode = form(tree);
      expect(dialogs(tree)[0] && nodes(dialogs(tree)[0]).includes(formNode)).toBe(true);
      await submit(formNode);

      expect(actions.editAndApproveApproval).toHaveBeenCalledTimes(1);
      expect(actions.editAndApproveApproval).toHaveBeenCalledWith({ id: 'appr-1', edits: { title: 'Swim practice', guests: 5 } });
      const after = card();
      expect(dialogs(after)).toHaveLength(0);
      expect(h.toasts.success).toEqual(['Approved with your changes — Bubaly is on it.']);
      expect(onResult).toHaveBeenCalledWith({ decision: 'modified', summary: 'Approved with your changes — Bubaly is on it.', resumedRunId: 'run-1' });
      expect(router.refresh).toHaveBeenCalledTimes(1);
    });

    it('CONTROL-ADD71C2BC246 a refused edit shows the error and keeps the dialog open with what was typed', async () => {
      actions.editAndApproveApproval.mockResolvedValue({ ok: false, error: 'Only the person who asked can reword this.' });
      let tree: ReactNode = await openEdit();
      change(field(tree, 'Title'), 'Swim practice');
      tree = card();
      await submit(form(tree));
      const after = card();
      expect(h.toasts.error).toEqual(['Only the person who asked can reword this.']);
      expect(onResult).not.toHaveBeenCalled();
      expect(router.refresh).not.toHaveBeenCalled();
      expect(dialogs(after)).toHaveLength(1);
      expect(field(after, 'Title').props.value).toBe('Swim practice');
    });

    it('CONTROL-FF9BFDAC3485 CONTROL-7B32A65E8B8D the All day row is a label around its checkbox, and ticking it sends true', async () => {
      actions.editAndApproveApproval.mockResolvedValue({ ok: true, data: { status: 'modified', resumedRunId: null } });
      let tree: ReactNode = await openEdit();
      const { row, box } = checkboxRow(tree, 'All day');
      expect(row.type).toBe('label');
      expect(box.props.type).toBe('checkbox');
      expect(box.props.checked).toBe(false);

      (box.props.onChange as (e: unknown) => void)({ target: { checked: true } });
      tree = card();
      expect(checkboxRow(tree, 'All day').box.props.checked).toBe(true);

      await submit(form(tree));
      expect(actions.editAndApproveApproval).toHaveBeenCalledWith({ id: 'appr-1', edits: { all_day: true } });
    });

    it('CONTROL-C19DF19D0743 the text and number inputs are labelled; a number is parsed and a blank number keeps the original value', async () => {
      actions.editAndApproveApproval.mockResolvedValue({ ok: true, data: { status: 'modified', resumedRunId: null } });
      let tree: ReactNode = await openEdit();
      const title = field(tree, 'Title');
      const guests = field(tree, 'Guests');
      expect(title.props.type).toBe('text');
      expect(title.props.inputMode).toBeUndefined();
      expect(guests.props.type).toBe('number');
      expect(guests.props.inputMode).toBe('decimal');
      expect(guests.props.step).toBe('any');

      change(guests, '2.5');
      tree = card();
      expect(field(tree, 'Guests').props.value).toBe('2.5');
      change(field(tree, 'Title'), 'Swim practice');
      tree = card();
      await submit(form(tree));
      expect(actions.editAndApproveApproval).toHaveBeenLastCalledWith({ id: 'appr-1', edits: { title: 'Swim practice', guests: 2.5 } });

      // Blank: the field is left out, so the request keeps its 3 guests rather than NaN.
      resetHookSlots(h.hooks);
      tree = await openEdit();
      change(field(tree, 'Guests'), '');
      tree = card();
      expect(field(tree, 'Guests').props.value).toBe('');
      await submit(form(tree));
      expect(actions.editAndApproveApproval).toHaveBeenLastCalledWith({ id: 'appr-1', edits: {} });
    });

    it('CONTROL-2D4C80D5E297 Cancel is a plain button that closes the dialog without saving', async () => {
      let tree: ReactNode = await openEdit();
      change(field(tree, 'Title'), 'Swim practice');
      tree = card();
      const cancel = byName(dialogs(tree)[0], t('approval.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      expect(cancel.props.disabled).toBe(false);

      await click(cancel);
      const after = card();
      expect(dialogs(after)).toHaveLength(0);
      expect(actions.editAndApproveApproval).not.toHaveBeenCalled();
      expect(actions.decideApproval).not.toHaveBeenCalled();
    });

    it('CONTROL-2D4C80D5E297 CONTROL-915E3861FB23 a cancelled edit is discarded: reopening Edit shows the request\'s own values and saving sends none of the abandoned changes', async () => {
      actions.editAndApproveApproval.mockResolvedValue({ ok: true, data: { status: 'modified', resumedRunId: null } });
      // Cancel.
      let tree: ReactNode = await openEdit();
      change(field(tree, 'Title'), 'Swim practice');
      tree = card();
      (checkboxRow(tree, 'All day').box.props.onChange as (e: unknown) => void)({ target: { checked: true } });
      tree = card();
      await click(byName(dialogs(tree)[0], t('approval.cancel'), 'button'));
      expect(dialogs(card())).toHaveLength(0);

      tree = await openEdit();
      expect(field(tree, 'Title').props.value).toBe('Soccer');
      expect(checkboxRow(tree, 'All day').box.props.checked).toBe(false);

      // The dialog's own close (Escape, the backdrop).
      change(field(tree, 'Guests'), '9');
      tree = card();
      (dialogs(tree)[0].props.onClose as () => void)();
      expect(dialogs(card())).toHaveLength(0);

      tree = await openEdit();
      expect(field(tree, 'Guests').props.value).toBe('3');
      await submit(form(tree));
      expect(actions.editAndApproveApproval).toHaveBeenCalledWith({ id: 'appr-1', edits: {} });
    });

    it('CONTROL-D5CA3A2B2806 CONTROL-2D4C80D5E297 Save & approve is the form\'s submit and, while it saves, it and Cancel are locked and the dialog cannot be dismissed', async () => {
      const reply = deferred<unknown>();
      actions.editAndApproveApproval.mockReturnValue(reply.promise);
      let tree: ReactNode = await openEdit();
      const formNode = form(tree);
      const save = byName(formNode, 'Save & approve', 'button');
      expect(save.props.type).toBe('submit');
      expect(save.props.disabled).toBe(false);

      change(field(tree, 'Title'), 'Swim practice');
      tree = card();
      await submit(form(tree));
      expect(actions.editAndApproveApproval).toHaveBeenCalledWith({ id: 'appr-1', edits: { title: 'Swim practice' } });

      const pending = card();
      const savingButton = nodes(form(pending)).find((node) => node.type === 'button' && node.props.type === 'submit')!;
      expect(text(savingButton)).toBe('Approving…');
      expect(savingButton.props.disabled).toBe(true);
      expect(savingButton.props['data-loading']).toBe(true);
      expect(byName(dialogs(pending)[0], t('approval.cancel'), 'button').props.disabled).toBe(true);
      expect(article(pending).props['aria-busy']).toBe(true);
      // Escape while it saves does not drop the dialog out from under the save.
      (dialogs(pending)[0].props.onClose as () => void)();
      expect(dialogs(card())).toHaveLength(1);
      // Nor can a second submit send it twice.
      await submit(form(card()));
      expect(actions.editAndApproveApproval).toHaveBeenCalledTimes(1);

      reply.resolve({ ok: true, data: { status: 'modified', resumedRunId: null } });
      await settle();
      expect(dialogs(card())).toHaveLength(0);
      expect(h.toasts.success).toEqual(['Approved with your changes — Bubaly is on it.']);
    });
  });
});
