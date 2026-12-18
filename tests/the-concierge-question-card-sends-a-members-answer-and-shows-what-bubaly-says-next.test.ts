// components/concierge/clarification-card.tsx — "Bubaly has a question". A run
// waiting on context shows one question; the member types an answer and the
// SAME run continues through answerRunAction. What comes back decides what the
// card shows: a follow-up question replaces the heading, an answer is shown in
// place, a plan is announced with a toast, and a hand-off to another run moves
// the page there. Someone who may not control the run sees no form at all.
//
// The real ClarificationCard, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are mocked: the server action, the router, the toast
// and the translation provider (which serves the real en-US catalogue).
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, change, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { AIRequestResponse } from '@/lib/ai/chat-request';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
// React's own transition: `isPending` is true while the async action runs and
// false once it has settled, which is what the card's disabled/loading state reads.
const flow = vi.hoisted(() => ({ pending: false }));
const server = vi.hoisted(() => ({ answerRunAction: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));

vi.mock('react', async (original) => {
  const slotted = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return {
    ...slotted,
    useTransition: () => [flow.pending, (run: () => unknown) => {
      flow.pending = true;
      void Promise.resolve(run()).finally(() => { flow.pending = false; });
    }],
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(app)/dashboard/concierge/run-actions', () => server);

const { ClarificationCard } = await import('@/components/concierge/clarification-card');

const RUN = 'run-7';
const QUESTION = 'Which Saturday should the dentist visit be on?';
const ANSWERED = [{ question: 'Who is the appointment for?', answer: 'Mia' }];

type Props = { canAnswer?: boolean; answered?: { question: string; answer: string }[] };
const element = ({ canAnswer = true, answered = ANSWERED }: Props = {}) =>
  createElement(ClarificationCard, { runId: RUN, question: QUESTION, answered, canAnswer });
const screen = (props?: Props) => render(h.hooks, element(props));

const answerField = (tree: ReturnType<typeof screen>): Node => byName(tree, 'Your answer', 'input');
const answerButton = (tree: ReturnType<typeof screen>): Node => byName(tree, 'Answer', 'button');
const heading = (tree: ReturnType<typeof screen>) => text(nodes(tree).find((n) => n.type === 'h2'));

const reply = (data: Partial<AIRequestResponse>) => ({
  ok: true as const,
  data: { requestId: 'req-1', runId: RUN, planId: null, outcome: 'plan', summary: '', redirect: null, ...data } as AIRequestResponse,
});

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  flow.pending = false;
  server.answerRunAction.mockReset();
  router.push.mockReset();
  router.refresh.mockReset();
});

describe('the concierge question card', () => {
  it('CONTROL-1F38E2FF30A8 submitting the answer form sends the typed answer for this run and puts the follow-up question in place', async () => {
    server.answerRunAction.mockResolvedValue(reply({ outcome: 'clarification', question: 'Morning or afternoon?', summary: 'Morning or afternoon?' }));
    let tree = screen();
    // The card is a section named by its own question, with the earlier thread above it.
    const section = nodes(tree).find((n) => n.type === 'section')!;
    expect(section.props['aria-labelledby']).toBe(`clarify-${RUN}`);
    expect(nodes(tree).find((n) => n.type === 'h2')!.props.id).toBe(`clarify-${RUN}`);
    expect(heading(tree)).toBe(QUESTION);
    expect(has(tree, 'Who is the appointment for?')).toBe(true);
    expect(has(tree, '— Mia')).toBe(true);

    const answerForm = form(tree);
    expect(nodes(answerForm)).toContain(answerField(tree));
    expect(nodes(answerForm)).toContain(answerButton(tree));

    change(answerField(tree), '  The 14th, please  ');
    tree = screen();
    await submit(form(tree));

    expect(server.answerRunAction).toHaveBeenCalledTimes(1);
    expect(server.answerRunAction).toHaveBeenCalledWith(RUN, 'The 14th, please');
    tree = screen();
    expect(heading(tree)).toBe('Morning or afternoon?');
    expect(answerField(tree).props.value).toBe('');
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-D8D2441336B8 the answer field is labelled "Your answer", holds what the member types, and a blank answer sends nothing', async () => {
    let tree = screen();
    const field = answerField(tree);
    expect(field.props['aria-label']).toBe('Your answer');
    expect(field.props.placeholder).toBe('Type your answer');
    expect(field.props.maxLength).toBe(1000);
    expect(field.props.disabled).toBe(false);
    expect(field.props.value).toBe('');

    change(field, 'After school on Friday');
    tree = screen();
    expect(answerField(tree).props.value).toBe('After school on Friday');

    change(answerField(tree), '    ');
    tree = screen();
    expect(answerField(tree).props.value).toBe('    ');
    expect(answerButton(tree).props.disabled).toBe(true);
    await submit(form(tree));
    expect(server.answerRunAction).not.toHaveBeenCalled();
  });

  it('CONTROL-441F27B120B4 the Answer button is the form submit, enabled only for a real answer, and disabled and loading while the answer is sent', async () => {
    let resolve!: (value: unknown) => void;
    server.answerRunAction.mockReturnValue(new Promise((done) => { resolve = done; }));
    let tree = screen();
    const button = answerButton(tree);
    expect(button.props.type).toBe('submit');
    expect(nodes(form(tree))).toContain(button);
    expect(button.props.disabled).toBe(true);

    change(answerField(tree), 'Mornings are best');
    tree = screen();
    expect(answerButton(tree).props.disabled).toBe(false);
    expect(answerButton(tree).props['data-loading']).toBe(false);

    await submit(form(tree));
    expect(server.answerRunAction).toHaveBeenCalledWith(RUN, 'Mornings are best');
    tree = screen();
    // In flight: the button is loading and disabled, the field is locked, and a
    // second submit does not send the answer twice.
    expect(answerButton(tree).props.disabled).toBe(true);
    expect(answerButton(tree).props['data-loading']).toBe(true);
    expect(answerField(tree).props.disabled).toBe(true);
    await submit(form(tree));
    expect(server.answerRunAction).toHaveBeenCalledTimes(1);

    resolve(reply({ outcome: 'answer', summary: 'Saturday the 14th at 10:00 is free.' }));
    await settle();
    await settle();
    tree = screen();
    expect(flow.pending).toBe(false);
    // The planner answered instead of planning: the answer is shown in place of the form.
    expect(has(tree, 'Saturday the 14th at 10:00 is free.')).toBe(true);
    expect(nodes(tree).some((n) => n.type === 'form')).toBe(false);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-1F38E2FF30A8 a refused answer shows the server error and keeps the typed answer and the question', async () => {
    server.answerRunAction.mockResolvedValue({ ok: false, error: 'That answer is too long.', code: 'answer_too_long' });
    let tree = screen();
    change(answerField(tree), 'Any weekday works');
    tree = screen();
    await submit(form(tree));
    tree = screen();
    expect(h.toasts.error).toEqual(['That answer is too long.']);
    expect(answerField(tree).props.value).toBe('Any weekday works');
    expect(answerButton(tree).props.disabled).toBe(false);
    expect(heading(tree)).toBe(QUESTION);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('CONTROL-441F27B120B4 an answer that hands the work to another run announces the plan and moves the page to that run', async () => {
    server.answerRunAction.mockResolvedValue(reply({ outcome: 'plan', runId: 'run 9/b', summary: 'Booking the dentist for the 14th.' }));
    let tree = screen({ answered: [] });
    expect(nodes(tree).some((n) => n.type === 'dl')).toBe(false);
    change(answerField(tree), 'The 14th');
    tree = screen({ answered: [] });
    await submit(form(tree));
    expect(h.toasts.success).toEqual(['Booking the dentist for the 14th.']);
    expect(router.push).toHaveBeenCalledWith('/dashboard/concierge/runs/run%209%2Fb');
    expect(router.refresh).not.toHaveBeenCalled();
    tree = screen({ answered: [] });
    expect(answerField(tree).props.value).toBe('');
  });

  it('someone who may not control the run sees the question and a waiting note, with no form', () => {
    const tree = screen({ canAnswer: false });
    expect(heading(tree)).toBe(QUESTION);
    expect(nodes(tree).some((n) => n.type === 'form')).toBe(false);
    expect(nodes(tree).some((n) => n.type === 'input')).toBe(false);
    expect(has(tree, 'Waiting for the person who asked, or a parent, to answer.')).toBe(true);
  });
});
