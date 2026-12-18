// components/marketing/ai-showcase.tsx — the "Ask -> Act" demo at the heart of
// the public /ai page (app/(marketing)/ai/page.tsx). A rail of six sample
// prompts sits beside a chat panel that shows the active prompt, Bubaly's reply
// and the records it would create. The demo advances on its own every 4.2s; a
// visitor pointing at (or tabbing into) the rail or the panel stops it, and
// pressing a prompt shows that prompt. It writes nothing and takes no role.
//
// The real AiActionDemo, rendered with tests/helpers/module-harness.tsx. The
// slot hooks drop an effect's cleanup, so `mount` below keeps the one effect's
// cleanup and runs it before the effect re-runs, as React does; with the only
// effect in the component that is exact.
import { readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, expand, nodes, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import en from '@/lib/i18n/messages/en-US.json';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { AiActionDemo } = await import('@/components/marketing/ai-showcase');

const M = en as Record<string, string>;
const PROMPTS = [
  'aiShowcase.addSoccerPracticeEveryTuesday',
  'aiShowcase.planDinnersForThisWeek',
  'aiShowcase.buildAGroceryListFrom',
  'aiShowcase.giveTheKidsAgeAppropriate',
  'aiShowcase.remindUsToChangeThe',
  'aiShowcase.howAreWeDoingOn',
].map((key) => M[key]);

let cleanups: (() => void)[] = [];

/** Render until effects settle, running the previous effect's cleanup first. */
function view(): ReactNode {
  for (let pass = 0; pass < 40; pass++) {
    h.hooks.pending = [];
    const tree = expand(createElement(AiActionDemo), h.hooks);
    const effects = h.hooks.pending;
    h.hooks.pending = [];
    if (!effects.length) return tree;
    for (const cleanup of cleanups) cleanup();
    cleanups = [];
    for (const run of effects) {
      const out = run();
      if (typeof out === 'function') cleanups.push(out as () => void);
    }
  }
  throw new Error('effects did not settle');
}

const promptButtons = (tree: ReactNode) =>
  nodes(tree).filter((node) => node.type === 'button' && PROMPTS.includes(text(node).trim()));
const pressed = (tree: ReactNode) => promptButtons(tree).filter((node) => node.props['aria-pressed'] === true).map((node) => text(node).trim());
const rail = (tree: ReactNode): Node => {
  const found = nodes(tree).filter((node) => node.type === 'div' && typeof node.props.onFocusCapture === 'function');
  expect(found).toHaveLength(1);
  return found[0];
};
const panel = (tree: ReactNode): Node => {
  const found = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).includes('ai-panel'));
  expect(found).toHaveLength(1);
  return found[0];
};
/** The chat bubble: the panel's text, which repeats the active prompt. */
const chat = (tree: ReactNode) => text(panel(tree));

beforeEach(() => {
  resetHookSlots(h.hooks);
  cleanups = [];
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});
afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  vi.useRealTimers();
});

describe('the /ai Ask -> Act demo', () => {
  it('is mounted on the /ai page and advances to the next sample prompt every 4.2 seconds on its own', () => {
    const page = readFileSync('app/(marketing)/ai/page.tsx', 'utf8');
    expect(page).toContain("import { AiActionDemo } from '@/components/marketing/ai-showcase';");
    expect(page).toContain('<AiActionDemo');
    let tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[0]]);
    expect(chat(tree)).toContain(PROMPTS[0]);
    expect(chat(tree)).toContain(M['aiShowcase.doneIAddedARepeating']);
    vi.advanceTimersByTime(4199);
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[0]]);
    vi.advanceTimersByTime(1);
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[1]]);
    expect(chat(tree)).toContain(M['aiShowcase.hereSALightBalanced']);
    expect(chat(tree)).not.toContain(PROMPTS[0]);
    // It wraps from the last prompt back to the first.
    vi.advanceTimersByTime(4200 * 5);
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[0]]);
  });

  it('CONTROL-EB39FA1737BA pressing a sample prompt marks it pressed and shows that prompt, its reply and the records it creates', async () => {
    let tree = view();
    const buttons = promptButtons(tree);
    expect(buttons).toHaveLength(6);
    for (const button of buttons) expect(button.props.type).toBe('button');

    // The button's accessible name is the translated prompt itself.
    const grocery = byName(tree, PROMPTS[2], 'button');
    expect(grocery.props['aria-pressed']).toBe(false);
    await click(grocery);
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[2]]);
    expect(chat(tree)).toContain(PROMPTS[2]);
    expect(chat(tree)).toContain(M['aiShowcase.added23ItemsGroupedBy']);
    expect(chat(tree)).toContain(M['aiShowcase.groceryList23Items']);
    expect(chat(tree)).toContain(M['aiShowcase.produce8Meat4Dairy']);
    expect(chat(tree)).not.toContain(M['aiShowcase.doneIAddedARepeating']);

    // A different prompt lands on a different demo, with two records.
    await click(byName(tree, PROMPTS[3], 'button'));
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[3]]);
    expect(chat(tree)).toContain(M['aiShowcase.assignedAndSplitThemFairly']);
    expect(chat(tree)).toContain(M['aiShowcase.makeYourBedEmma']);
    expect(chat(tree)).toContain(M['aiShowcase.takeOutRecyclingJack']);
    expect(chat(tree)).not.toContain(M['aiShowcase.groceryList23Items']);

    // And back to an earlier one.
    await click(byName(tree, PROMPTS[0], 'button'));
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[0]]);
    expect(chat(tree)).toContain(M['aiShowcase.soccerPractice']);
    expect(chat(tree)).toContain(M['aiShowcase.leaveByReminder']);
  });

  it('CONTROL-EB39FA1737BA pressing a sample prompt keeps it on screen even when no hover or focus reached the rail first', async () => {
    let tree = view();
    // A click from voice control, switch access or a script: no mouseenter and
    // no focus on the rail, only the button's own click.
    await click(byName(tree, PROMPTS[4], 'button'));
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[4]]);
    vi.advanceTimersByTime(4200 * 3);
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[4]]);
    expect(chat(tree)).toContain(M['aiShowcase.changeHvacFilter']);
    expect(chat(tree)).not.toContain(PROMPTS[5]);
  });

  it('CONTROL-B1D7553417BD pointing at the prompt rail stops the rotation so the visitor can read and choose', () => {
    let tree = view();
    vi.advanceTimersByTime(4200);
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[1]]);
    expect(text(rail(tree))).toContain(M['aiShowcase.tryAsking']);
    expect(text(rail(tree))).toContain(M['handledProof.sampleBadge']);
    (rail(tree).props.onMouseEnter as () => void)();
    tree = view();
    vi.advanceTimersByTime(4200 * 4);
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[1]]);
    expect(chat(tree)).toContain(PROMPTS[1]);
  });

  it('CONTROL-B1D7553417BD tabbing into the prompt rail stops the rotation for a keyboard visitor', () => {
    let tree = view();
    vi.advanceTimersByTime(4200 * 2);
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[2]]);
    (rail(tree).props.onFocusCapture as () => void)();
    tree = view();
    vi.advanceTimersByTime(4200 * 3);
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[2]]);
    // The focused prompt buttons sit inside the rail, so their focus reaches it.
    expect(promptButtons(rail(tree))).toHaveLength(6);
  });

  it('CONTROL-BE3CFDF5812E pointing at the chat panel stops the rotation so the visitor can read the reply', () => {
    let tree = view();
    vi.advanceTimersByTime(4200 * 3);
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[3]]);
    expect(chat(tree)).toContain(M['aiShowcase.bubalyAssistant']);
    (panel(tree).props.onMouseEnter as () => void)();
    tree = view();
    vi.advanceTimersByTime(4200 * 5);
    tree = view();
    expect(pressed(tree)).toEqual([PROMPTS[3]]);
    expect(chat(tree)).toContain(M['aiShowcase.assignedAndSplitThemFairly']);
  });
});
