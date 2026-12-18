// app/(marketing)/pricing/pricing-content.tsx — the public /pricing page. A
// visitor picks Monthly or Yearly billing, reads each plan's price for that
// period, and follows a plan's call to action to sign up with the plan and the
// period they chose. The page also explains why families switch, and its
// footer points to the Help Center and to Contact Support.
//
// The real PricingContent, rendered with tests/helpers/module-harness.tsx.
// Mocked: React's hooks (slots), the locale provider (the real en-US
// catalogue), next/navigation's router and next/link. Every price is the
// real plan constant run through the real formatter.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => {
  // Today's three-plan page, not the one-plan switch.
  delete process.env.NEXT_PUBLIC_BUBALY_SINGLE_PLAN;
  return (await import('./helpers/module-state')).createModuleState();
});
const router = vi.hoisted(() => ({ refresh: (() => {}) as () => void }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { PricingContent } = await import('@/app/(marketing)/pricing/pricing-content');

// The page listens for focus and visibility to refresh the server tree; the
// suite has no DOM, so each case gets fresh plain event targets (the harness
// never unmounts, so a shared target would collect every case's listeners).
let fakeWindow = new EventTarget();
let fakeDocument = Object.assign(new EventTarget(), { visibilityState: 'visible' });

function page() {
  return render(h.hooks, createElement(PricingContent, {}));
}

/** The plan card (an <article>) whose heading is `name`. */
function card(tree: ReturnType<typeof page>, name: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'article'
    && nodes(node).some((child) => child.type === 'h2' && text(child) === name));
  expect(found).toHaveLength(1);
  return found[0];
}

const periodButtons = (tree: ReturnType<typeof page>) => nodes(tree).filter((node) => node.type === 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  router.refresh = vi.fn();
  fakeWindow = new EventTarget();
  fakeDocument = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('document', fakeDocument);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the pricing page', () => {
  it('CONTROL-D5B399C9B177 the Monthly button switches every paid price, its billing line and its signup link to monthly billing', async () => {
    let tree = page();
    // The page opens on yearly billing: Monthly is the unselected segment.
    expect(periodButtons(tree)).toHaveLength(2);
    const monthly = byName(tree, 'Monthly', 'button');
    expect(monthly).toBe(periodButtons(tree)[0]);
    expect(String(monthly.props.className)).not.toContain('bg-violet-600');
    expect(text(card(tree, 'Family Basic'))).toContain('$9.99');
    expect(text(tree)).toContain('Save up to 17%');

    await click(monthly);
    tree = page();

    const basic = card(tree, 'Family Basic');
    const plus = card(tree, 'Family+');
    expect(text(basic)).toContain('$12.04');
    expect(text(basic)).not.toContain('$9.99');
    expect(text(basic)).toContain('billed monthly');
    expect(text(plus)).toContain('$30.11');
    expect(text(plus)).not.toContain('$24.99');
    expect(text(plus)).toContain('billed monthly');
    // The chosen segment is the highlighted one, and the yearly saving is gone.
    expect(String(byName(tree, 'Monthly', 'button').props.className)).toContain('bg-violet-600');
    expect(String(byName(tree, 'Yearly', 'button').props.className)).not.toContain('bg-violet-600');
    expect(text(tree)).not.toContain('Save up to');
    // The period the visitor chose rides into signup.
    expect(byName(basic, 'Start Family Basic', 'a').props.href).toBe('/signup?plan=basic&billing=monthly');
    expect(byName(plus, 'Start Family+', 'a').props.href).toBe('/signup?plan=plus&billing=monthly');
  });

  it('CONTROL-7CF42EEE4DDB the Yearly button switches the paid prices back to the yearly rate with the annual total and saving', async () => {
    let tree = page();
    await click(byName(tree, 'Monthly', 'button'));
    tree = page();
    expect(text(card(tree, 'Family Basic'))).toContain('$12.04');

    const yearly = byName(tree, 'Yearly', 'button');
    expect(yearly).toBe(periodButtons(tree)[1]);
    await click(yearly);
    tree = page();

    const basic = card(tree, 'Family Basic');
    const plus = card(tree, 'Family+');
    expect(text(basic)).toContain('$9.99');
    expect(text(basic)).not.toContain('$12.04');
    expect(text(basic)).toContain('billed $119.88/yr · save 17%');
    expect(text(plus)).toContain('$24.99');
    expect(text(plus)).toContain('billed $299.88/yr · save 17%');
    expect(text(tree)).toContain('Save up to 17%');
    expect(String(byName(tree, 'Yearly', 'button').props.className)).toContain('bg-violet-600');
    expect(String(byName(tree, 'Monthly', 'button').props.className)).not.toContain('bg-violet-600');
    expect(byName(basic, 'Start Family Basic', 'a').props.href).toBe('/signup?plan=basic&billing=yearly');
    expect(byName(plus, 'Start Family+', 'a').props.href).toBe('/signup?plan=plus&billing=yearly');
  });

  it('CONTROL-08717F0BF671 each plan card has one named call-to-action link to signup for that plan and the chosen period', async () => {
    let tree = page();
    expect(existsSync('app/(auth)/signup/page.tsx')).toBe(true);
    const trial = card(tree, '5-Day Free Trial');
    const basic = card(tree, 'Family Basic');
    const plus = card(tree, 'Family+');
    for (const [plan, name, href] of [
      [trial, 'Start your free trial', '/signup'],
      [basic, 'Start Family Basic', '/signup?plan=basic&billing=yearly'],
      [plus, 'Start Family+', '/signup?plan=plus&billing=yearly'],
    ] as const) {
      const links = nodes(plan).filter((node) => node.type === 'a');
      expect(links).toHaveLength(1);
      const cta = byName(plan, name, 'a');
      expect(cta).toBe(links[0]);
      expect(cta.props.href).toBe(href);
      // A link, not a button inside a link.
      expect(nodes(cta).filter((node) => node.type === 'button')).toHaveLength(0);
    }
    // Only Family Basic is the featured card, and its CTA carries the gradient.
    expect(String(byName(basic, 'Start Family Basic', 'a').props.className)).toContain('bg-gradient-to-r');
    expect(String(byName(plus, 'Start Family+', 'a').props.className)).not.toContain('bg-gradient-to-r');

    // The trial link carries no period; the paid ones follow the toggle.
    await click(byName(tree, 'Monthly', 'button'));
    tree = page();
    expect(byName(card(tree, '5-Day Free Trial'), 'Start your free trial', 'a').props.href).toBe('/signup');
    expect(byName(card(tree, 'Family+'), 'Start Family+', 'a').props.href).toBe('/signup?plan=plus&billing=monthly');
  });

  it('CONTROL-247BB4EFEAD8 the why-families-switch section lists the six homepage outcomes plus Kitchen Mode, each with its plan badge', () => {
    const tree = page();
    const sections = nodes(tree).filter((node) => node.type === 'section'
      && nodes(node).some((child) => child.type === 'h2' && text(child) === 'Why families switch to Bubaly'));
    expect(sections).toHaveLength(1);
    const why = sections[0];
    const tiles = nodes(why).filter((node) => node.type === 'div' && String(node.props.className).includes('rounded-2xl'));
    expect(tiles).toHaveLength(7);
    expect(text(tiles[0])).toContain('Run today without the scramble');
    expect(text(tiles[0])).toContain('Family Basic');
    expect(text(tiles[6])).toContain('Kitchen Mode');
    // No key leaks: every tile title is a sentence.
    expect(text(why)).not.toMatch(/heroOutcomes\.|pricingContent\./);
    // It sits below the plan cards, so the prices lead.
    const all = text(tree);
    expect(at(all, 'Start Family+')).toBeLessThan(at(all, 'Why families switch to Bubaly'));
    // Nothing in it is interactive.
    expect(nodes(why).filter((node) => node.type === 'a' || node.type === 'button')).toHaveLength(0);
  });

  it('CONTROL-E92D03C9B176 the Help Center link in the footer opens the FAQ page', () => {
    const tree = page();
    const help = byName(tree, 'Help Center', 'a');
    expect(help.props.href).toBe('/faq');
    expect(existsSync('app/(marketing)/faq/page.tsx')).toBe(true);
    expect(text(tree)).toContain('Questions? Visit our Help Center');
  });

  it('CONTROL-8668BD5A255C the Contact Support link in the footer opens the contact page', () => {
    const tree = page();
    const contact = byName(tree, 'Contact Support', 'a');
    expect(contact.props.href).toBe('/contact');
    expect(contact).not.toBe(byName(tree, 'Help Center', 'a'));
    expect(existsSync('app/(marketing)/contact/page.tsx')).toBe(true);
  });

  it('the billing toggle tells assistive technology which period is selected, not only by colour', async () => {
    let tree = page();
    expect(byName(tree, 'Yearly', 'button').props['aria-pressed']).toBe(true);
    expect(byName(tree, 'Monthly', 'button').props['aria-pressed']).toBe(false);
    expect(byName(tree, 'Monthly', 'button').props.type).toBe('button');
    expect(byName(tree, 'Yearly', 'button').props.type).toBe('button');

    await click(byName(tree, 'Monthly', 'button'));
    tree = page();
    expect(byName(tree, 'Monthly', 'button').props['aria-pressed']).toBe(true);
    expect(byName(tree, 'Yearly', 'button').props['aria-pressed']).toBe(false);
    expect(text(card(tree, 'Family Basic'))).toContain('$12.04');
  });

  it('returning to the tab refreshes the plan grid at most once a minute', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    page();
    fakeWindow.dispatchEvent(new Event('focus'));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_030_000);
    fakeDocument.dispatchEvent(new Event('visibilitychange'));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_061_000);
    fakeWindow.dispatchEvent(new Event('focus'));
    expect(router.refresh).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });
});
