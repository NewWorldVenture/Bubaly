// components/modules/savings-coach-card.tsx — the "AI Savings Suggestions" card
// on /dashboard/subscriptions (components/modules/subscriptions-module.tsx
// renders it). It has one control, "Analyze my finances", which POSTs to
// /api/ai/savings and shows the summary, the suggestions, where they came
// from, or the reason there are none.
//
// The real card, rendered with tests/helpers/module-harness.tsx. The only
// boundary mocked is the network: `fetch`.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);

const { SavingsCoachCard } = await import('@/components/modules/savings-coach-card');

const ANALYZE = 'Analyze my finances';
const UNAVAILABLE = 'Recommendations are temporarily unavailable.';
const FROM_THEIR_NUMBERS = 'Worked out from your own numbers, not by the AI.';
const PRIVATE = 'Savings advice comes from the family’s finances, which are private to the adults in this family.';

type Reply = { ok: boolean; json: () => Promise<unknown> };
const answer = (body: unknown, ok = true): Reply => ({ ok, json: async () => body });
const fetched = vi.fn<(url: string, init?: { method?: string }) => Promise<Reply>>();

beforeEach(() => {
  resetHookSlots(h.hooks);
  fetched.mockReset();
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => { vi.unstubAllGlobals(); });

const card = (): ReactNode => render(h.hooks, createElement(SavingsCoachCard));
const analyze = (tree: ReactNode): Node => byName(tree, ANALYZE, 'button');
const alerts = (tree: ReactNode): string[] => nodes(tree).filter((node) => node.props.role === 'alert').map(text);
const tips = (tree: ReactNode): string[] => nodes(tree).filter((node) => node.type === 'li').map(text);

describe('the savings coach card', () => {
  it('CONTROL-DF0428458B64 the Analyze my finances button asks the savings route once and shows its summary and suggestions', async () => {
    fetched.mockResolvedValueOnce(answer({
      summary: 'Two easy wins this month.',
      suggestions: [
        { title: 'Pause the gym', detail: 'Unused for two months.' },
        { title: 'Drop the second streaming plan', detail: 'It overlaps the first.' },
      ],
      source: 'ai',
    }));

    const before = card();
    expect(text(before)).toContain('AI Savings Suggestions');
    // The card's one control: a plain button, free to press, with nothing shown yet.
    const buttons = nodes(before).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const button = analyze(before);
    expect(button).toBe(buttons[0]);
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    expect(tips(before)).toEqual([]);
    expect(fetched).not.toHaveBeenCalled();

    await click(button);

    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched).toHaveBeenCalledWith('/api/ai/savings', { method: 'POST' });
    const after = card();
    expect(text(after)).toContain('Two easy wins this month.');
    expect(tips(after)).toEqual([
      'Pause the gym. Unused for two months.',
      'Drop the second streaming plan. It overlaps the first.',
    ]);
    // The AI's own list is not labelled as the family's numbers, and nothing failed.
    expect(text(after)).not.toContain(FROM_THEIR_NUMBERS);
    expect(alerts(after)).toEqual([]);
    expect(analyze(after).props.disabled).toBe(false);
  });

  it('the button is busy and cannot be pressed again while the answer is on its way, and the last answer is put away', async () => {
    fetched.mockResolvedValueOnce(answer({ summary: 'First look.', suggestions: [{ title: 'Old tip', detail: 'From the first run.' }], source: 'ai' }));
    await click(analyze(card()));
    expect(tips(card())).toEqual(['Old tip. From the first run.']);

    let arrive!: (reply: Reply) => void;
    fetched.mockImplementationOnce(() => new Promise<Reply>((resolve) => { arrive = resolve; }));
    const running = (analyze(card()).props.onClick as () => Promise<void>)();
    await settle();

    const waiting = card();
    expect(analyze(waiting).props.disabled).toBe(true);
    expect(analyze(waiting).props['data-loading']).toBe(true);
    expect(text(waiting)).not.toContain('First look.');
    expect(tips(waiting)).toEqual([]);
    expect(fetched).toHaveBeenCalledTimes(2);

    arrive(answer({ summary: 'Second look.', suggestions: [{ title: 'New tip', detail: 'From the second run.' }], source: 'ai' }));
    await running;

    const done = card();
    expect(analyze(done).props.disabled).toBe(false);
    expect(analyze(done).props['data-loading']).toBe(false);
    expect(text(done)).toContain('Second look.');
    expect(text(done)).not.toContain('First look.');
    expect(tips(done)).toEqual(['New tip. From the second run.']);
  });

  it('says the list was worked out from the family’s own numbers when the AI is not set up or could not answer', async () => {
    fetched.mockResolvedValueOnce(answer({ summary: 'AI is not set up.', suggestions: [{ title: 'On track', detail: 'No overspending.' }], source: 'fallback' }));
    await click(analyze(card()));
    expect(text(card())).toContain(FROM_THEIR_NUMBERS);
    expect(tips(card())).toEqual(['On track. No overspending.']);

    fetched.mockResolvedValueOnce(answer({ summary: 'The AI could not answer.', suggestions: [{ title: 'Review two subscriptions', detail: 'Unused lately.' }], source: 'unavailable' }));
    await click(analyze(card()));
    expect(text(card())).toContain(FROM_THEIR_NUMBERS);
    expect(tips(card())).toEqual(['Review two subscriptions. Unused lately.']);

    // An AI summary over a computed list labels the list too.
    fetched.mockResolvedValueOnce(answer({ summary: 'Steady.', suggestions: [{ title: 'On track', detail: 'Nothing to trim.' }], source: 'ai', suggestionsSource: 'fallback' }));
    await click(analyze(card()));
    expect(text(card())).toContain(FROM_THEIR_NUMBERS);
  });

  it('shows the route’s own refusal as an alert, and frees the button, when the reader may not see the family’s money', async () => {
    fetched.mockResolvedValueOnce(answer({ error: PRIVATE }, false));
    await click(analyze(card()));

    const refused = card();
    expect(alerts(refused)).toEqual([PRIVATE]);
    expect(tips(refused)).toEqual([]);
    expect(analyze(refused).props.disabled).toBe(false);
  });

  it('says recommendations are unavailable when the route fails without a message or cannot be reached', async () => {
    fetched.mockResolvedValueOnce({ ok: false, json: async () => { throw new SyntaxError('not json'); } });
    await click(analyze(card()));
    expect(alerts(card())).toEqual([UNAVAILABLE]);
    expect(analyze(card()).props.disabled).toBe(false);

    // A press that works afterwards clears the alert.
    fetched.mockResolvedValueOnce(answer({ summary: 'Back again.', suggestions: [], source: 'ai' }));
    await click(analyze(card()));
    expect(alerts(card())).toEqual([]);
    expect(text(card())).toContain('Back again.');

    fetched.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(analyze(card()));
    expect(alerts(card())).toEqual([UNAVAILABLE]);
    expect(text(card())).not.toContain('Back again.');
    expect(analyze(card()).props.disabled).toBe(false);
  });

  it('says recommendations are unavailable, instead of going blank, when a successful answer carries nothing to read', async () => {
    // A 200 whose body is not JSON (a proxy page, a cut-off reply).
    fetched.mockResolvedValueOnce({ ok: true, json: async () => { throw new SyntaxError('not json'); } });
    await click(analyze(card()));
    expect(alerts(card())).toEqual([UNAVAILABLE]);
    expect(analyze(card()).props.disabled).toBe(false);

    // A 200 with neither a summary nor a suggestion.
    fetched.mockResolvedValueOnce(answer({ summary: 'Clears the alert.', suggestions: [], source: 'ai' }));
    await click(analyze(card()));
    expect(alerts(card())).toEqual([]);
    fetched.mockResolvedValueOnce(answer({ summary: '', suggestions: [], source: 'ai' }));
    await click(analyze(card()));
    expect(alerts(card())).toEqual([UNAVAILABLE]);
    expect(text(card())).not.toContain('Clears the alert.');
  });
});
