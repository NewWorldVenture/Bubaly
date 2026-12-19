// components/marketing/faq-accordion.tsx — the list of questions on the public
// site: the Trust Center's "Security FAQ" (/security) and the "Answers about …"
// Knowledge Center that MarketingAeoSection puts at the foot of the marketing
// pages. Each question is a card with one control, the question itself:
// pressing it shows the answer underneath and puts away the one that was open,
// and pressing the open question puts its own answer away.
//
// It is public and read-only. It writes nothing and takes no role or plan, so
// there is nothing to refuse: every visitor gets the same list. The questions
// and answers arrive already translated from the page that mounts it, so the
// component holds no text of its own.
//
// A closed answer is put away, not left out. MarketingAeoSection hands the same
// questions to the FAQPage structured data, whose own rule is "the same Q&A
// rendered on the page" — so every answer is in the markup the server sends,
// the closed ones `hidden`, and each question says which answer it controls.
//
// The REAL FAQAccordion, rendered with tests/helpers/module-harness.tsx. Only
// React's hooks are replaced (by the harness's slots); the icon and the class
// helper are the real ones. The last block renders it once more with React's
// own hooks, through react-dom/server, for the markup a crawler is sent.
import { readFileSync } from 'node:fs';
import { createElement, Fragment, isValidElement, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));

const { FAQAccordion } = await import('@/components/marketing/faq-accordion');

type Item = { q: string; a: string };

const ITEMS: Item[] = [
  { q: 'Who can see our family data?', a: 'Only the people you invite, each within the role you gave them.' },
  { q: 'Where is it stored?', a: 'In the region you chose when you signed up.' },
  { q: 'Can we take everything with us?', a: 'Yes. One archive, whenever you ask for it.' },
];

// The second list on a page that has two, as /security does.
const OTHER: Item[] = [
  { q: 'Is there a free trial?', a: 'Five days, with no card.' },
  { q: 'Can we cancel?', a: 'Any time, from Billing.' },
];

const page = (items: Item[] = ITEMS) => render(h.hooks, createElement(FAQAccordion, { items }));

/** What a reader sees: the text of the tree, leaving out anything `hidden`. */
function shown(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(shown).join('');
  if (isValidElement<{ children?: ReactNode; hidden?: boolean }>(node)) return node.props.hidden ? '' : shown(node.props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}

/** The control for one question: the button a reader presses, by its name. */
const question = (tree: ReactNode, item: Item) => byName(tree, item.q, 'button');
/** Each question's own report of whether its answer is open, in list order. */
const expanded = (tree: ReactNode, items: Item[] = ITEMS) => items.map((item) => question(tree, item).props['aria-expanded']);
/** The answers a reader can see right now, in list order. */
const answersShown = (tree: ReactNode, items: Item[] = ITEMS) => items.filter((item) => shown(tree).includes(item.a)).map((item) => item.a);
/** The cards, one per question, top to bottom. */
const cards = (tree: ReactNode) => nodes(tree).filter((node) => String(node.props.className ?? '').split(' ').includes('glass-card'));
const chevron = (button: Node) => nodes(button).filter((node) => node.type === ChevronDown);
/** The one element a question says it controls: its answer. */
function answerOf(tree: ReactNode, item: Item): Node {
  const id = question(tree, item).props['aria-controls'];
  expect(typeof id, `"${item.q}" names the answer it controls`).toBe('string');
  const found = nodes(tree).filter((node) => node.props.id === id);
  expect(found, `one element has the id "${String(id)}"`).toHaveLength(1);
  return found[0];
}

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the FAQ accordion', () => {
  it('is what the Trust Center FAQ and the Knowledge Center on the marketing pages render', () => {
    expect(readFileSync('app/(marketing)/security/page.tsx', 'utf8')).toContain('<FAQAccordion items={SECURITY_FAQ.map(');
    expect(readFileSync('components/marketing/marketing-aeo-section.tsx', 'utf8')).toContain('<FAQAccordion items={items} />');
  });

  it('lists every question once, in the order the page gave, each a native button named by its question', () => {
    const tree = page();
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    // One control per question and no others: nothing else here can be pressed.
    expect(buttons.map((button) => text(button))).toEqual(ITEMS.map((item) => item.q));
    expect(nodes(tree).filter((node) => typeof node.props.onClick === 'function')).toEqual(buttons);
    expect(buttons.map((button) => button.props.disabled)).toEqual([undefined, undefined, undefined]);
    // The name is the question's own text, not a label that could drift from it.
    expect(buttons.map((button) => button.props['aria-label'])).toEqual([undefined, undefined, undefined]);
    expect(ITEMS.map((item) => question(tree, item))).toEqual(buttons);
    // One card per question.
    expect(cards(tree).map((card) => nodes(card).filter((node) => node.type === 'button'))).toEqual(buttons.map((button) => [button]));
  });

  it('arrives with the first answer open and the others put away', () => {
    const tree = page();
    expect(expanded(tree)).toEqual([true, false, false]);
    expect(answersShown(tree)).toEqual([ITEMS[0].a]);
    // The open answer is in its own question's card, under the question.
    const [first, second, third] = cards(tree);
    expect(shown(first)).toBe(`${ITEMS[0].q}${ITEMS[0].a}`);
    expect(shown(second)).toBe(ITEMS[1].q);
    expect(shown(third)).toBe(ITEMS[2].q);
  });

  it('CONTROL-8A8543AB18D9 pressing a question shows its answer under it and puts away the one that was open, and pressing the open question puts its answer away', async () => {
    let tree = page();
    expect(expanded(tree)).toEqual([true, false, false]);

    // A closed question, two below the open one.
    await click(question(tree, ITEMS[2]));
    tree = page();
    expect(expanded(tree)).toEqual([false, false, true]);
    expect(answersShown(tree)).toEqual([ITEMS[2].a]);
    expect(cards(tree).map(shown)).toEqual([ITEMS[0].q, ITEMS[1].q, `${ITEMS[2].q}${ITEMS[2].a}`]);

    // Another closed one, above it: the answer follows the question pressed.
    await click(question(tree, ITEMS[1]));
    tree = page();
    expect(expanded(tree)).toEqual([false, true, false]);
    expect(answersShown(tree)).toEqual([ITEMS[1].a]);
    expect(cards(tree).map(shown)).toEqual([ITEMS[0].q, `${ITEMS[1].q}${ITEMS[1].a}`, ITEMS[2].q]);

    // The open question: its answer goes, and nothing else opens in its place.
    await click(question(tree, ITEMS[1]));
    tree = page();
    expect(expanded(tree)).toEqual([false, false, false]);
    expect(answersShown(tree)).toEqual([]);
    expect(cards(tree).map(shown)).toEqual(ITEMS.map((item) => item.q));

    // And the same press again brings it back.
    await click(question(tree, ITEMS[1]));
    tree = page();
    expect(expanded(tree)).toEqual([false, true, false]);
    expect(answersShown(tree)).toEqual([ITEMS[1].a]);

    // Back to where the page started, by pressing the first question.
    await click(question(tree, ITEMS[0]));
    tree = page();
    expect(expanded(tree)).toEqual([true, false, false]);
    expect(answersShown(tree)).toEqual([ITEMS[0].a]);
  });

  it('turns the chevron over on the open question and on no other', async () => {
    const turned = (tree: ReactNode) => ITEMS.map((item) => {
      const icons = chevron(question(tree, item));
      expect(icons).toHaveLength(1);
      return String(icons[0].props.className).split(' ').includes('rotate-180');
    });
    let tree = page();
    expect(turned(tree)).toEqual([true, false, false]);
    await click(question(tree, ITEMS[2]));
    tree = page();
    expect(turned(tree)).toEqual([false, false, true]);
    await click(question(tree, ITEMS[2]));
    tree = page();
    expect(turned(tree)).toEqual([false, false, false]);
  });

  it('keeps two lists on one page apart: a press in one leaves the other as it was', async () => {
    const both = () => render(h.hooks, createElement(Fragment, null,
      createElement(FAQAccordion, { key: 'security', items: ITEMS }),
      createElement(FAQAccordion, { key: 'knowledge', items: OTHER })));
    let tree = both();
    expect(expanded(tree)).toEqual([true, false, false]);
    expect(expanded(tree, OTHER)).toEqual([true, false]);

    await click(question(tree, OTHER[1]));
    tree = both();
    expect(expanded(tree)).toEqual([true, false, false]);
    expect(expanded(tree, OTHER)).toEqual([false, true]);
    expect(answersShown(tree)).toEqual([ITEMS[0].a]);
    expect(answersShown(tree, OTHER)).toEqual([OTHER[1].a]);

    await click(question(tree, ITEMS[0]));
    tree = both();
    expect(expanded(tree)).toEqual([false, false, false]);
    expect(expanded(tree, OTHER)).toEqual([false, true]);
    expect(answersShown(tree)).toEqual([]);
    expect(answersShown(tree, OTHER)).toEqual([OTHER[1].a]);
  });

  it('keeps every answer in the page: a closed one is hidden under its question, not left out', async () => {
    let tree = page();
    // All three answers are in the markup, each in its own question's card…
    expect(cards(tree).map((card) => text(card))).toEqual(ITEMS.map((item) => `${item.q}${item.a}`));
    expect(ITEMS.map((item) => text(answerOf(tree, item)))).toEqual(ITEMS.map((item) => item.a));
    // …and only the open one is shown.
    expect(ITEMS.map((item) => answerOf(tree, item).props.hidden)).toEqual([false, true, true]);
    expect(answersShown(tree)).toEqual([ITEMS[0].a]);

    await click(question(tree, ITEMS[2]));
    tree = page();
    expect(cards(tree).map((card) => text(card))).toEqual(ITEMS.map((item) => `${item.q}${item.a}`));
    expect(ITEMS.map((item) => answerOf(tree, item).props.hidden)).toEqual([true, true, false]);

    await click(question(tree, ITEMS[2]));
    tree = page();
    expect(cards(tree).map((card) => text(card))).toEqual(ITEMS.map((item) => `${item.q}${item.a}`));
    expect(ITEMS.map((item) => answerOf(tree, item).props.hidden)).toEqual([true, true, true]);
  });

  it('ties each question to its own answer: the question names the answer it opens, and the answer is a region named by its question', async () => {
    let tree = page();
    const ties = (current: ReactNode) => ITEMS.map((item) => {
      const button = question(current, item);
      const answer = answerOf(current, item);
      return { id: button.props.id, labelledBy: answer.props['aria-labelledby'], role: answer.props.role, says: text(answer) };
    });
    const first = ties(tree);
    expect(first.map((tie) => tie.role)).toEqual(['region', 'region', 'region']);
    expect(first.map((tie) => tie.says)).toEqual(ITEMS.map((item) => item.a));
    // The answer points back at the very button that opens it.
    expect(first.map((tie) => typeof tie.id)).toEqual(['string', 'string', 'string']);
    expect(first.map((tie) => tie.labelledBy)).toEqual(first.map((tie) => tie.id));
    // Six different ids: three questions, three answers.
    const ids = ITEMS.flatMap((item) => [question(tree, item).props.id, answerOf(tree, item).props.id]);
    expect(new Set(ids).size).toBe(6);

    // The ties are the same whichever answer is open, or none.
    await click(question(tree, ITEMS[1]));
    tree = page();
    expect(ties(tree)).toEqual(first);
    await click(question(tree, ITEMS[1]));
    tree = page();
    expect(ties(tree)).toEqual(first);
  });

  it('makes each question a heading, so the list can be read by its headings', () => {
    const tree = page();
    const headings = nodes(tree).filter((node) => node.type === 'h3');
    expect(headings.map((heading) => text(heading))).toEqual(ITEMS.map((item) => item.q));
    // The heading holds the button and nothing else; the answer is outside it.
    expect(headings.map((heading) => heading.props.children)).toEqual(ITEMS.map((item) => question(tree, item)));
    expect(headings.map((heading) => nodes(heading).filter((node) => node.props.role === 'region'))).toEqual([[], [], []]);
    // Still one card per question, the heading first and the answer after it.
    expect(cards(tree).map((card) => nodes(card).filter((node) => node.type === 'h3' || node.props.role === 'region').map((node) => node.type)))
      .toEqual([['h3', 'div'], ['h3', 'div'], ['h3', 'div']]);
  });
});

describe('the FAQ accordion as the server sends it', () => {
  it('sends every answer, hides all but the first, and gives two lists on one page ids of their own', async () => {
    // React's own hooks this once: the component again, without the harness.
    vi.doUnmock('react');
    vi.resetModules();
    const { FAQAccordion: Served } = await import('@/components/marketing/faq-accordion');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(createElement('main', null,
      createElement(Served, { items: ITEMS }),
      createElement(Served, { items: OTHER })));
    const all = [...ITEMS, ...OTHER];

    // What the FAQPage structured data names is in the page it describes.
    expect(all.map((item) => html.includes(`>${item.q}</span>`))).toEqual([true, true, true, true, true]);
    expect(all.map((item) => html.includes(`>${item.a}</div>`))).toEqual([true, true, true, true, true]);

    const tags = html.match(/<(?:button|div)\b[^>]*>/g) ?? [];
    const attr = (tag: string, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1];
    const buttons = tags.filter((tag) => tag.startsWith('<button'));
    const regions = tags.filter((tag) => attr(tag, 'role') === 'region');
    expect(buttons).toHaveLength(5);
    expect(regions).toHaveLength(5);
    // Each list opens on its first answer; the rest are in the markup, hidden.
    expect(buttons.map((tag) => attr(tag, 'aria-expanded'))).toEqual(['true', 'false', 'false', 'true', 'false']);
    expect(regions.map((tag) => attr(tag, 'hidden'))).toEqual([undefined, '', '', undefined, '']);
    // Ten ids, all different, and each button's answer points back at it.
    const ids = [...buttons, ...regions].map((tag) => attr(tag, 'id'));
    expect(ids.map((id) => typeof id)).toEqual(Array.from({ length: 10 }, () => 'string'));
    expect(new Set(ids).size).toBe(10);
    expect(buttons.map((tag) => attr(tag, 'aria-controls'))).toEqual(regions.map((tag) => attr(tag, 'id')));
    expect(regions.map((tag) => attr(tag, 'aria-labelledby'))).toEqual(buttons.map((tag) => attr(tag, 'id')));
    // Every question is a heading in the markup too.
    expect(html.match(/<h3><button\b/g)).toHaveLength(5);
  });
});
