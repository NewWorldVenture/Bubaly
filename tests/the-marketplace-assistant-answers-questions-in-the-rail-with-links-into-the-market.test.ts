// components/marketplace/market-assistant.tsx — the AI Marketplace Assistant
// rail panel on /marketplace (app/(app)/marketplace/page.tsx mounts it). A
// member asks a question (a suggestion chip or the typed box), the panel calls
// askMarketAssistantAction with the question and the conversation so far, and
// shows the reply with its deep links, or the action's error, as the next turn.
//
// The real MarketAssistant, rendered with tests/helpers/module-harness.tsx.
// Only the server action, next/link and the locale provider are mocked.
// `useTransition` is modelled the way React 19 runs an async transition:
// isPending is true from startTransition until the async callback settles.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, change, click, form, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';
import type { MarketAssistantResult } from '@/app/(app)/marketplace/assistant-actions';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const ask = vi.hoisted(() => vi.fn());

vi.mock('react', async (original) => {
  const base = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks) as {
    useState: <T>(initial: T) => [T, (value: T) => void];
  };
  return {
    ...base,
    useTransition: () => {
      const [pending, setPending] = base.useState(false);
      return [pending, (run: () => unknown) => {
        setPending(true);
        Promise.resolve(run()).then(() => setPending(false), () => setPending(false));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/marketplace/assistant-actions', () => ({ askMarketAssistantAction: ask }));

const { MarketAssistant } = await import('@/components/marketplace/market-assistant');

const panel = (firstName = 'Maya') => render(h.hooks, createElement(MarketAssistant, { firstName }));
const box = (tree: ReturnType<typeof panel>) => byName(tree, 'Ask the marketplace assistant', 'input');
const send = (tree: ReturnType<typeof panel>) => byName(tree, 'Send', 'button');
const links = (tree: ReturnType<typeof panel>) => nodes(tree).filter((node) => node.type === 'a');

function deferred() {
  let resolve!: (value: MarketAssistantResult) => void;
  const promise = new Promise<MarketAssistantResult>((r) => { resolve = r; });
  return { promise, resolve };
}

const scrolled = vi.fn();

beforeEach(() => {
  resetHookSlots(h.hooks);
  ask.mockReset();
  scrolled.mockReset();
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { scrolled(); cb(); return 0; });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the marketplace assistant rail', () => {
  it('CONTROL-C8424E9F1624 a suggestion chip asks that exact question and shows it with the reply', async () => {
    ask.mockResolvedValue({ ok: true, reply: 'Toys from $4 to $18 are on the board.', links: [], source: 'engine' } satisfies MarketAssistantResult);
    let tree = panel();
    expect(text(tree)).toContain('Hi Maya! Ask me prices, demand');
    const chips = nodes(tree).filter((node) => node.type === 'button' && node.props.type === 'button');
    expect(chips.map((chip) => text(chip))).toEqual([
      'What should I charge for a kids bike?',
      "What's in demand right now?",
      'How are my listings doing?',
      'Find toys under $20',
    ]);
    const chip = byName(tree, 'Find toys under $20', 'button');
    expect(chip.props.type).toBe('button');
    expect(chip.props.disabled).toBe(false);

    await click(chip);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith('Find toys under $20', []);

    tree = panel();
    // The chips give way to the conversation: the question, then the answer.
    expect(allByName(tree, 'Find toys under $20', 'button')).toHaveLength(0);
    const said = text(tree);
    expect(said).toContain('Find toys under $20');
    expect(said).toContain('Toys from $4 to $18 are on the board.');
    expect(at(said, 'Find toys under $20')).toBeLessThan(at(said, 'Toys from $4'));
    expect(said).not.toContain('Hi Maya!');
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-488AB6286C6F the reply links are named links to the marketplace pages the action returned', async () => {
    ask.mockResolvedValue({
      ok: true,
      reply: 'Found 2 on the board.',
      links: [
        { href: '/marketplace/item/listing-7', label: 'Red kids bike' },
        { href: '/marketplace/insights', label: 'Market pulse' },
      ],
      source: 'llm',
    } satisfies MarketAssistantResult);
    let tree = panel();
    expect(links(tree)).toHaveLength(0);
    await click(byName(tree, 'What should I charge for a kids bike?', 'button'));

    tree = panel();
    const shown = links(tree);
    expect(shown).toHaveLength(2);
    const item = byName(tree, 'Red kids bike', 'a');
    expect(item).toBe(shown[0]);
    expect(item.props.href).toBe('/marketplace/item/listing-7');
    const pulse = byName(tree, 'Market pulse', 'a');
    expect(pulse).toBe(shown[1]);
    expect(pulse.props.href).toBe('/marketplace/insights');
  });

  it('CONTROL-997F6E6070AE CONTROL-0C29A459C27B typing a question and submitting the form asks it trimmed and clears the box', async () => {
    ask.mockResolvedValue({ ok: true, reply: 'Strollers sell for about $60.', links: [], source: 'engine' } satisfies MarketAssistantResult);
    let tree = panel();
    const input = box(tree);
    expect(input.props.maxLength).toBe(500);
    expect(input.props.placeholder).toBe('Ask anything…');
    expect(input.props.value).toBe('');

    change(input, '  How much is a used stroller worth?  ');
    tree = panel();
    expect(box(tree).props.value).toBe('  How much is a used stroller worth?  ');

    const prevented = vi.fn();
    await (form(tree).props.onSubmit as (event: unknown) => unknown)({ preventDefault: prevented });
    await settle();
    expect(prevented).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith('How much is a used stroller worth?', []);

    tree = panel();
    expect(box(tree).props.value).toBe('');
    expect(text(tree)).toContain('How much is a used stroller worth?');
    expect(text(tree)).toContain('Strollers sell for about $60.');
  });

  it('CONTROL-0C29A459C27B a second question carries the conversation so far as history', async () => {
    ask
      .mockResolvedValueOnce({ ok: true, reply: 'Bikes and strollers.', links: [], source: 'engine' } satisfies MarketAssistantResult)
      .mockResolvedValueOnce({ ok: true, reply: 'About $45.', links: [], source: 'engine' } satisfies MarketAssistantResult);
    let tree = panel();
    await click(byName(tree, "What's in demand right now?", 'button'));
    tree = panel();
    change(box(tree), 'And bikes?');
    tree = panel();
    await (form(tree).props.onSubmit as (event: unknown) => unknown)({ preventDefault() {} });
    await settle();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask).toHaveBeenLastCalledWith('And bikes?', [
      { role: 'user', content: "What's in demand right now?" },
      { role: 'assistant', content: 'Bikes and strollers.' },
    ]);
    tree = panel();
    expect(text(tree)).toContain('About $45.');
  });

  it('CONTROL-0C29A459C27B a blank question is not sent', async () => {
    let tree = panel();
    change(box(tree), '    ');
    tree = panel();
    await (form(tree).props.onSubmit as (event: unknown) => unknown)({ preventDefault() {} });
    await settle();
    expect(ask).not.toHaveBeenCalled();
    tree = panel();
    expect(text(tree)).toContain('Hi Maya!');
  });

  it('CONTROL-0C29A459C27B the action error is shown as the reply turn', async () => {
    ask.mockResolvedValue({ ok: false, error: 'Could not read the marketplace board just now. Try again in a moment.' } satisfies MarketAssistantResult);
    let tree = panel();
    change(box(tree), 'Any bikes?');
    tree = panel();
    await (form(tree).props.onSubmit as (event: unknown) => unknown)({ preventDefault() {} });
    await settle();
    tree = panel();
    expect(text(tree)).toContain('Any bikes?');
    expect(text(tree)).toContain('Could not read the marketplace board just now. Try again in a moment.');
    expect(links(tree)).toHaveLength(0);
  });

  it('CONTROL-2744DBFEDF1F the Send button is the form submit, named, and disabled when empty or while an answer is pending', async () => {
    let tree = panel();
    const button = send(tree);
    expect(button.props.type).toBe('submit');
    expect(nodes(form(tree)).includes(button)).toBe(true);
    expect(button.props.disabled).toBe(true);

    change(box(tree), 'Is anyone selling a crib?');
    tree = panel();
    expect(send(tree).props.disabled).toBe(false);

    const answer = deferred();
    ask.mockReturnValue(answer.promise);
    await (form(tree).props.onSubmit as (event: unknown) => unknown)({ preventDefault() {} });
    tree = panel();
    expect(ask).toHaveBeenCalledWith('Is anyone selling a crib?', []);
    expect(text(tree)).toContain('Checking the board…');

    // While pending, typing a follow-up does not enable Send, and submitting does nothing.
    change(box(tree), 'And a high chair?');
    tree = panel();
    expect(send(tree).props.disabled).toBe(true);
    await (form(tree).props.onSubmit as (event: unknown) => unknown)({ preventDefault() {} });
    expect(ask).toHaveBeenCalledTimes(1);

    answer.resolve({ ok: true, reply: 'One crib, $30.', links: [], source: 'engine' });
    await settle();
    await settle();
    tree = panel();
    expect(text(tree)).not.toContain('Checking the board…');
    expect(text(tree)).toContain('One crib, $30.');
    expect(send(tree).props.disabled).toBe(false);
  });

  it('greets without a name when the member has none', () => {
    const tree = panel('');
    expect(text(tree)).toContain('Hi! Ask me prices, demand');
    const chip: Node = byName(tree, 'How are my listings doing?', 'button');
    expect(chip.props.onClick).toBeTypeOf('function');
  });
});
