// components/wallet/wallet-subnav.tsx — the tab strip at the top of every
// wallet page (dashboard, treasury, send, goals, allowance, gifts, babysitters,
// activity, cards, invest, settings). Its one control is the per-tab Link: a
// named link to a wallet route, marked as the current page (aria-current and
// the brand colours) when the visitor is on that route. It writes nothing and
// takes no role: each page it links to does its own role gate.
//
// The real WalletSubnav, rendered with tests/helpers/module-harness.tsx.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({ pathname: '/wallet' }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { WalletSubnav } = await import('@/components/wallet/wallet-subnav');

const TABS: [string, string][] = [
  ['Overview', '/wallet'],
  ['Treasury', '/wallet/treasury'],
  ['Send', '/wallet/send'],
  ['Goals', '/wallet/goals'],
  ['Allowance', '/wallet/allowance'],
  ['Gifts', '/wallet/gift'],
  ['Babysitters', '/wallet/babysitters'],
  ['Activity', '/wallet/activity'],
  ['Cards', '/wallet/cards'],
  ['Invest', '/wallet/invest'],
  ['Settings', '/wallet/settings'],
];

function strip(pathname: string) {
  nav.pathname = pathname;
  resetHookSlots(h.hooks);
  return render(h.hooks, createElement(WalletSubnav));
}
const links = (tree: ReturnType<typeof strip>) => nodes(tree).filter((node) => node.type === 'a');
const current = (tree: ReturnType<typeof strip>) => links(tree).filter((link) => link.props['aria-current'] === 'page');
const isActiveLook = (link: Node) => String(link.props.className).includes('bg-brand text-white');

beforeEach(() => { nav.pathname = '/wallet'; });

describe('the wallet subnav', () => {
  it('is a named navigation landmark holding one link per wallet page', () => {
    const tree = strip('/wallet');
    const landmark = nodes(tree).find((node) => node.type === 'nav');
    expect(landmark?.props['aria-label']).toBe('Wallet sections');
    expect(links(tree)).toHaveLength(TABS.length);
    expect(text(tree)).not.toContain('walletSubnav.');
  });

  it('CONTROL-EC4FEE4271B5 each tab link is named, goes to its wallet route, and becomes the current page once followed', () => {
    expect(TABS).toHaveLength(11);
    for (const [label, href] of TABS) {
      // Before following it: the visitor is on a different wallet page.
      const elsewhere = href === '/wallet/goals' ? '/wallet/cards' : '/wallet/goals';
      const before = strip(elsewhere);
      const link = byName(before, label, 'a');
      expect(link.props.href).toBe(href);
      expect(link.props['aria-current']).toBeUndefined();
      expect(isActiveLook(link)).toBe(false);
      expect(String(link.props.className)).toContain('text-muted');
      // The route the link names is a real page.
      const page = href === '/wallet' ? 'app/(app)/wallet/page.tsx' : `app/(app)${href}/page.tsx`;
      expect(existsSync(page)).toBe(true);

      // Following it lands on that route: this tab, and only this tab, is current.
      const after = strip(link.props.href as string);
      const now = byName(after, label, 'a');
      expect(now.props['aria-current']).toBe('page');
      expect(isActiveLook(now)).toBe(true);
      expect(current(after)).toEqual([now]);
      expect(links(after).filter(isActiveLook)).toHaveLength(1);
    }
  });

  it('marks no tab current on a wallet page the strip does not list', () => {
    const tree = strip('/wallet/children/child-1');
    expect(links(tree)).toHaveLength(TABS.length);
    expect(current(tree)).toHaveLength(0);
    expect(links(tree).filter(isActiveLook)).toHaveLength(0);
  });
});
