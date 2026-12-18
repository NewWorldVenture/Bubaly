// components/family/record-actions.tsx — the small client buttons the family
// pages draw beside a record: DeleteButton (routines, emergency contacts,
// automation rules, memories), RecommendationActions (Accept / Dismiss an AI
// recommendation) and AutomationApproval (Approve / Skip a pending run).
//
// The real components, rendered with tests/helpers/module-harness.tsx. Only the
// module boundaries are mocked: the server actions and the router.
import { createElement, type ReactNode } from 'react';
import { Check, Loader2, Trash2, X } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);

// useTransition as React runs an async transition: `pending` is true from the
// start call until the action's promise settles. The shared stub always says
// false, which would hide the disabled/spinner state these buttons draw.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks) as typeof import('react');
  return {
    ...react,
    useTransition: () => {
      const [pending, setPending] = react.useState(false);
      return [pending, (run: () => unknown) => {
        setPending(true);
        void Promise.resolve(run()).finally(() => setPending(false));
      }];
    },
  };
});
// The shared confirm, recording what it was asked; `h.confirmAnswer` answers.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));

type Result = { ok: true; id?: string; note?: string } | { ok: false; error: string };
const deleteFamilyRecord = vi.fn<(table: string, id: string) => Promise<Result>>();
const setRecommendationStatus = vi.fn<(id: string, status: string) => Promise<Result>>();
const resolveAutomationRun = vi.fn<(id: string, decision: string) => Promise<Result>>();
vi.mock('@/lib/family/actions', () => ({
  deleteFamilyRecord: (table: string, id: string) => deleteFamilyRecord(table, id),
  setRecommendationStatus: (id: string, status: string) => setRecommendationStatus(id, status),
  resolveAutomationRun: (id: string, decision: string) => resolveAutomationRun(id, decision),
}));

const { DeleteButton, RecommendationActions, AutomationApproval } = await import('@/components/family/record-actions');
const EN = (await import('@/lib/i18n/messages')).SOURCE_MESSAGES as Record<string, string>;

const buttons = (tree: ReactNode): Node[] => nodes(tree).filter((n) => n.type === 'button');
const icons = (node: Node, icon: unknown) => nodes(node).filter((n) => n.type === icon);
const alerts = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'alert');
const statuses = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'status');

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.confirmAnswer = true;
  asked.length = 0;
  refresh.mockReset();
  deleteFamilyRecord.mockReset().mockResolvedValue({ ok: true, id: 'routine-7' });
  setRecommendationStatus.mockReset().mockResolvedValue({ ok: true, id: 'rec-3' });
  resolveAutomationRun.mockReset().mockResolvedValue({ ok: true, id: 'run-9' });
});

describe('DeleteButton', () => {
  const draw = (props: { table: string; id: string; label?: string }) => render(h.hooks, createElement(DeleteButton, props));

  it('CONTROL-B40BA5E4F3A0 the delete button is named, deletes that record of that table, disables itself while it runs and refreshes the page', async () => {
    let tree = draw({ table: 'family_routines', id: 'routine-7' });
    expect(buttons(tree)).toHaveLength(1);
    // The pages pass no label: the default name is the catalogue's "Delete".
    const del = byName(tree, EN['a11y.delete'], 'button');
    expect(del.props.type).toBe('button');
    expect(del.props.disabled).toBe(false);
    expect(icons(del, Trash2)).toHaveLength(1);
    // A label the caller passes is the name.
    expect(byName(draw({ table: 'family_memories', id: 'memory-1', label: 'Delete memory' }), 'Delete memory', 'button')).toBeTruthy();
    resetHookSlots(h.hooks);
    tree = draw({ table: 'family_routines', id: 'routine-7' });

    const reply = deferred<Result>();
    deleteFamilyRecord.mockReturnValueOnce(reply.promise);
    await click(byName(tree, 'Delete', 'button'));
    expect(deleteFamilyRecord).toHaveBeenCalledTimes(1);
    expect(deleteFamilyRecord).toHaveBeenCalledWith('family_routines', 'routine-7');

    tree = draw({ table: 'family_routines', id: 'routine-7' });
    const busy = byName(tree, 'Delete', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(icons(busy, Loader2)).toHaveLength(1);
    expect(icons(busy, Trash2)).toHaveLength(0);
    expect(refresh).not.toHaveBeenCalled();

    reply.resolve({ ok: true, id: 'routine-7' });
    await settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    tree = draw({ table: 'family_routines', id: 'routine-7' });
    expect(byName(tree, 'Delete', 'button').props.disabled).toBe(false);
    expect(nodes(tree).filter((n) => n.props.role === 'alert')).toHaveLength(0);
  });

  it('CONTROL-B40BA5E4F3A0 the delete button asks first, and a declined question deletes nothing', async () => {
    expect(EN['recordActions.deleteThisRecord']).toBe('Delete this record?');
    h.confirmAnswer = false;
    let tree = draw({ table: 'family_emergency_contacts', id: 'contact-2' });
    await click(byName(tree, 'Delete', 'button'));
    expect(asked).toEqual([{ title: 'Delete this record?', body: EN['confirm.cannotBeUndone'], confirmLabel: EN['a11y.delete'] }]);
    expect(deleteFamilyRecord).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    tree = draw({ table: 'family_emergency_contacts', id: 'contact-2' });
    expect(byName(tree, 'Delete', 'button').props.disabled).toBe(false);

    h.confirmAnswer = true;
    await click(byName(tree, 'Delete', 'button'));
    expect(asked).toHaveLength(2);
    expect(deleteFamilyRecord).toHaveBeenCalledTimes(1);
    expect(deleteFamilyRecord).toHaveBeenCalledWith('family_emergency_contacts', 'contact-2');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-B40BA5E4F3A0 a refused delete says why on screen and does not pretend the record went', async () => {
    deleteFamilyRecord.mockResolvedValueOnce({ ok: false, error: 'Only parents and adults can change this.' });
    let tree = draw({ table: 'family_routines', id: 'routine-7' });
    await click(byName(tree, 'Delete', 'button'));
    expect(deleteFamilyRecord).toHaveBeenCalledWith('family_routines', 'routine-7');
    expect(refresh).not.toHaveBeenCalled();
    tree = draw({ table: 'family_routines', id: 'routine-7' });
    expect(alerts(tree).map(text)).toEqual(['Only parents and adults can change this.']);
    expect(byName(tree, 'Delete', 'button').props.disabled).toBe(false);

    // Tried again and it went: the old sentence is cleared.
    await click(byName(tree, 'Delete', 'button'));
    tree = draw({ table: 'family_routines', id: 'routine-7' });
    expect(alerts(tree)).toHaveLength(0);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-B40BA5E4F3A0 a delete whose request throws says something went wrong', async () => {
    expect(EN['recordActions.somethingWentWrong']).toBe('Something went wrong. Please try again.');
    deleteFamilyRecord.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(byName(draw({ table: 'family_memories', id: 'memory-1' }), 'Delete', 'button'));
    await settle();
    const tree = draw({ table: 'family_memories', id: 'memory-1' });
    expect(alerts(tree).map(text)).toEqual(['Something went wrong. Please try again.']);
    expect(byName(tree, 'Delete', 'button').props.disabled).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('RecommendationActions', () => {
  const draw = () => render(h.hooks, createElement(RecommendationActions, { id: 'rec-3' }));

  it('CONTROL-6AA6223923E2 the Accept button marks the recommendation accepted, disables both buttons while it runs and refreshes', async () => {
    let tree = draw();
    expect(buttons(tree)).toHaveLength(2);
    const accept = byName(tree, EN['recordActions.accept'], 'button');
    expect(accept.props.type).toBe('button');
    expect(accept.props.disabled).toBe(false);
    expect(icons(accept, Check)).toHaveLength(1);

    const reply = deferred<Result>();
    setRecommendationStatus.mockReturnValueOnce(reply.promise);
    await click(accept);
    expect(setRecommendationStatus).toHaveBeenCalledTimes(1);
    expect(setRecommendationStatus).toHaveBeenCalledWith('rec-3', 'accepted');

    tree = draw();
    expect(byName(tree, 'Accept', 'button').props.disabled).toBe(true);
    expect(byName(tree, 'Dismiss', 'button').props.disabled).toBe(true);
    expect(refresh).not.toHaveBeenCalled();

    reply.resolve({ ok: true, id: 'rec-3' });
    await settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    tree = draw();
    expect(byName(tree, 'Accept', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-47CEF8F631CE the Dismiss button marks the recommendation dismissed and refreshes', async () => {
    const tree = draw();
    const dismiss = byName(tree, EN['recordActions.dismiss'], 'button');
    expect(dismiss.props.type).toBe('button');
    expect(icons(dismiss, X)).toHaveLength(1);
    await click(dismiss);
    expect(setRecommendationStatus).toHaveBeenCalledTimes(1);
    expect(setRecommendationStatus).toHaveBeenCalledWith('rec-3', 'dismissed');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-6AA6223923E2 CONTROL-47CEF8F631CE a refused Accept or Dismiss says why on screen, and a later success clears it', async () => {
    setRecommendationStatus.mockResolvedValueOnce({ ok: false, error: 'You are not allowed to do that.' });
    let tree = draw();
    await click(byName(tree, 'Accept', 'button'));
    expect(setRecommendationStatus).toHaveBeenLastCalledWith('rec-3', 'accepted');
    tree = draw();
    expect(alerts(tree).map(text)).toEqual(['You are not allowed to do that.']);
    expect(refresh).not.toHaveBeenCalled();

    setRecommendationStatus.mockResolvedValueOnce({ ok: false, error: 'Could not update that recommendation.' });
    await click(byName(tree, 'Dismiss', 'button'));
    expect(setRecommendationStatus).toHaveBeenLastCalledWith('rec-3', 'dismissed');
    tree = draw();
    expect(alerts(tree).map(text)).toEqual(['Could not update that recommendation.']);

    await click(byName(tree, 'Dismiss', 'button'));
    tree = draw();
    expect(alerts(tree)).toHaveLength(0);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-6AA6223923E2 an Accept whose request throws says something went wrong', async () => {
    setRecommendationStatus.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(byName(draw(), 'Accept', 'button'));
    await settle();
    const tree = draw();
    expect(alerts(tree).map(text)).toEqual([EN['recordActions.somethingWentWrong']]);
    expect(byName(tree, 'Accept', 'button').props.disabled).toBe(false);
  });
});

describe('AutomationApproval', () => {
  const draw = () => render(h.hooks, createElement(AutomationApproval, { id: 'run-9' }));

  it('CONTROL-1CDA1725C09E the Approve button approves that run, spins and disables both buttons while it runs, and says the note the action returns', async () => {
    let tree = draw();
    expect(buttons(tree)).toHaveLength(2);
    const approve = byName(tree, EN['recordActions.approve'], 'button');
    expect(approve.props.type).toBe('button');
    expect(approve.props.disabled).toBe(false);
    expect(icons(approve, Check)).toHaveLength(1);
    expect(icons(approve, Loader2)).toHaveLength(0);

    const reply = deferred<Result>();
    resolveAutomationRun.mockReturnValueOnce(reply.promise);
    await click(approve);
    expect(resolveAutomationRun).toHaveBeenCalledTimes(1);
    expect(resolveAutomationRun).toHaveBeenCalledWith('run-9', 'approved');

    tree = draw();
    const busy = byName(tree, 'Approve', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(icons(busy, Loader2)).toHaveLength(1);
    expect(byName(tree, 'Skip', 'button').props.disabled).toBe(true);

    // One parent's vote of two: the run stays, the sentence says why.
    reply.resolve({ ok: true, id: 'run-9', note: 'Your vote is in. One more parent needs to approve.' });
    await settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    tree = draw();
    expect(byName(tree, 'Approve', 'button').props.disabled).toBe(false);
    expect(statuses(tree).map(text)).toEqual(['Your vote is in. One more parent needs to approve.']);
    expect(alerts(tree)).toHaveLength(0);
  });

  it('CONTROL-1CDA1725C09E a refused Approve shows the refusal as an alert, and a later approval clears it', async () => {
    resolveAutomationRun.mockResolvedValueOnce({ ok: false, error: 'That run was already decided.' });
    let tree = draw();
    await click(byName(tree, 'Approve', 'button'));
    tree = draw();
    expect(alerts(tree).map(text)).toEqual(['That run was already decided.']);
    expect(refresh).toHaveBeenCalledTimes(1);

    await click(byName(tree, 'Approve', 'button'));
    tree = draw();
    expect(alerts(tree)).toHaveLength(0);
    expect(statuses(tree)).toHaveLength(0);
  });

  it('CONTROL-CB8447A76FE8 the Skip button skips that run, refreshes, and shows a refusal as an alert', async () => {
    let tree = draw();
    const skip = byName(tree, EN['recordActions.skip'], 'button');
    expect(skip.props.type).toBe('button');
    expect(icons(skip, X)).toHaveLength(1);
    await click(skip);
    expect(resolveAutomationRun).toHaveBeenCalledTimes(1);
    expect(resolveAutomationRun).toHaveBeenCalledWith('run-9', 'skipped');
    expect(refresh).toHaveBeenCalledTimes(1);
    tree = draw();
    expect(alerts(tree)).toHaveLength(0);

    resolveAutomationRun.mockResolvedValueOnce({ ok: false, error: 'Only parents and adults can approve.' });
    await click(byName(tree, 'Skip', 'button'));
    expect(resolveAutomationRun).toHaveBeenLastCalledWith('run-9', 'skipped');
    tree = draw();
    expect(alerts(tree).map(text)).toEqual(['Only parents and adults can approve.']);
  });

  it('CONTROL-1CDA1725C09E an Approve whose request throws says something went wrong', async () => {
    resolveAutomationRun.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(byName(draw(), 'Approve', 'button'));
    await settle();
    const tree = draw();
    expect(alerts(tree).map(text)).toEqual([EN['recordActions.somethingWentWrong']]);
    expect(byName(tree, 'Approve', 'button').props.disabled).toBe(false);
  });
});
