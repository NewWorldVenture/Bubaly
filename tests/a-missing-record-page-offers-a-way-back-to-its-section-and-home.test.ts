// components/app/app-not-found.tsx — the in-shell 404 body every section's
// "that record is gone" branch renders (a deleted trip, an old contact link, a
// child's wallet another member cannot see). It has two controls, both links:
// the primary one back to the section that sent the visitor here (`backHref`),
// and an outline one to /home. Neither writes anything, so there is no role to
// refuse: whoever hit the missing record sees both.
//
// The real AppNotFound and the real ButtonLink, rendered with
// tests/helpers/module-harness.tsx against the real English catalogue.
import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/i18n/server', async () => {
  const { getRawMessages, translate } = await import('@/lib/i18n/messages');
  return {
    getTranslations: async () => (key: string, params?: Record<string, string | number>) =>
      translate(getRawMessages('en-US' as never), key, params),
  };
});

const { AppNotFound } = await import('@/components/app/app-not-found');

type Props = Parameters<typeof AppNotFound>[0];
async function page(props: Props) {
  return render(h.hooks, await AppNotFound(props));
}

/** The App Router page a link's href lands on, so a link to nowhere fails. */
function routeExists(href: string): boolean {
  const base = `app/(app)${href}`;
  return existsSync(`${base}/page.tsx`);
}

beforeEach(() => { resetHookSlots(h.hooks); });
afterEach(() => { resetHookSlots(h.hooks); });

describe('a missing record page', () => {
  it('CONTROL-D50F095C0D30 CONTROL-EBF33496C87F the primary back control is one named link to the section the caller names, not a button inside a link', async () => {
    // The default: the dashboard boundary (app/(app)/dashboard/not-found.tsx).
    const dashboardTree = await page({ backHref: '/dashboard' });
    expect(text(dashboardTree)).toContain('We couldn’t find that');
    const links = nodes(dashboardTree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(2);
    const dashboard = byName(dashboardTree, 'Go to dashboard', 'a');
    expect(dashboard).toBe(links[0]);
    expect(dashboard.props.href).toBe('/dashboard');
    expect(routeExists('/dashboard')).toBe(true);
    // The old <Link><Button/></Link> pair is one element: no button inside.
    expect(nodes(dashboardTree).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(allByName(dashboardTree, 'Go to dashboard')).toHaveLength(1);
    // The primary look (brand fill), not the outline one.
    expect(String(dashboard.props.className)).toContain('bg-brand');
    expect(String(dashboard.props.className)).not.toContain('border-border');

    // A caller's own section and label: the child-wallet page.
    const walletTree = await page({ backHref: '/wallet', backLabel: 'Back to Wallet', title: 'That wallet isn’t here' });
    expect(text(walletTree)).toContain('That wallet isn’t here');
    const wallet = byName(walletTree, 'Back to Wallet', 'a');
    expect(wallet.props.href).toBe('/wallet');
    expect(routeExists('/wallet')).toBe(true);
    expect(allByName(walletTree, 'Go to dashboard')).toHaveLength(0);
  });

  it('CONTROL-D50F095C0D30 the primary back control does not call a link to another section the dashboard', async () => {
    // Most callers pass only their section, e.g. a kid's missing chore
    // (app/(app)/kids/submit/[assignmentId]/page.tsx) or a missing campaign
    // (app/(app)/admin/marketing/campaigns/[id]/page.tsx). Their link must not
    // promise the dashboard while it goes to /kids or the campaigns list.
    const kidsTree = await page({ backHref: '/kids' });
    const kids = nodes(kidsTree).filter((node) => node.type === 'a')[0];
    expect(kids.props.href).toBe('/kids');
    expect(routeExists('/kids')).toBe(true);
    expect(text(kids)).toBe('Go back');
    expect(allByName(kidsTree, 'Go to dashboard')).toHaveLength(0);
    expect(byName(kidsTree, 'Go back', 'a')).toBe(kids);

    const campaignsTree = await page({ backHref: '/admin/marketing/campaigns' });
    const campaigns = byName(campaignsTree, 'Go back', 'a');
    expect(campaigns.props.href).toBe('/admin/marketing/campaigns');
    expect(routeExists('/admin/marketing/campaigns')).toBe(true);
    expect(allByName(campaignsTree, 'Go to dashboard')).toHaveLength(0);

    // The dashboard itself keeps its own name.
    const dashboardTree = await page({});
    expect(byName(dashboardTree, 'Go to dashboard', 'a').props.href).toBe('/dashboard');
  });

  it('CONTROL-E691C671657B CONTROL-18BC3A8BCCE5 the Home control is one named outline link to the home page', async () => {
    const tree = await page({ backHref: '/wallet', backLabel: 'Back to Wallet' });
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(2);
    const home = byName(tree, 'Home', 'a');
    expect(home).toBe(links[1]);
    expect(home.props.href).toBe('/home');
    expect(routeExists('/home')).toBe(true);
    expect(nodes(home).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(String(home.props.className)).toContain('border-border');
    expect(String(home.props.className)).not.toContain('bg-brand');
  });
});
