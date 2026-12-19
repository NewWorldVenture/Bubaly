// app/(app)/admin/marketing/marketing-subnav.tsx — the menu of chips under the
// "Marketing" heading, mounted by app/(app)/admin/marketing/layout.tsx on every
// page of the super-admin marketing console. It writes nothing and takes no
// role: app/(app)/admin/layout.tsx turns away anyone who is not a stepped-up
// site admin before the menu renders. Its one control is the Link it draws per
// console page, so this drives every one of them: what it is called, which row
// it sits in, where it goes, and which one is marked as the page you are on.
//
// The real MarketingSubnav, rendered with tests/helpers/module-harness.tsx. A
// link has no handler to call: following it is the browser going to its href,
// so "followed" here is the menu rendered again at the address the link holds.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const route = vi.hoisted(() => ({ pathname: '/admin/marketing' as string | null }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

const { MarketingSubnav } = await import('@/app/(app)/admin/marketing/marketing-subnav');

const CONSOLE = 'app/(app)/admin/marketing';

// The menu as a site admin reads it: each row's heading, then its chips.
const MENU: [row: string, chips: [name: string, href: string][]][] = [
  ['Marketing bots', [
    ['Bots', '/admin/marketing/bots'],
    ['Drafts to review', '/admin/marketing/bots/review'],
  ]],
  ['Overview', [
    ['Dashboard', '/admin/marketing'],
    ['Control Center', '/admin/marketing/platform'],
    ['AI Assistant', '/admin/marketing/assistant'],
    ['Analytics', '/admin/marketing/analytics'],
    ['Audit', '/admin/marketing/audit'],
    ['Settings', '/admin/marketing/settings'],
  ]],
  ['CRM & Sales', [
    ['CRM', '/admin/marketing/crm'],
    ['Pipeline', '/admin/marketing/pipeline'],
    ['Proposals', '/admin/marketing/proposals'],
    ['Customers', '/admin/marketing/customers'],
    ['Lead Scoring', '/admin/marketing/leads'],
    ['Customer Health', '/admin/marketing/health'],
  ]],
  ['Audience & Intelligence', [
    ['Intelligence', '/admin/marketing/intelligence'],
    ['Visitor Funnel', '/admin/marketing/visitor-intelligence'],
    ['Lead Scores', '/admin/marketing/lead-scores'],
    ['Segments', '/admin/marketing/segments'],
    ['Personalization', '/admin/marketing/personalization'],
    ['Competitive', '/admin/marketing/competitive'],
  ]],
  ['Channels', [
    ['Campaigns', '/admin/marketing/campaigns'],
    ['Email', '/admin/marketing/email'],
    ['SMS', '/admin/marketing/sms'],
    ['Push', '/admin/marketing/push'],
    ['Social', '/admin/marketing/social'],
    ['Recurring', '/admin/marketing/social/recurring'],
    ['Ads', '/admin/marketing/ads'],
    ['Automation', '/admin/marketing/automation'],
    ['A/B Testing', '/admin/marketing/experiments'],
  ]],
  ['Growth', [
    ['Referrals', '/admin/marketing/referrals'],
    ['Affiliates', '/admin/marketing/affiliates'],
    ['Funnels', '/admin/marketing/funnels'],
    ['Landing Pages', '/admin/marketing/landing-pages'],
    ['Exit-Intent', '/admin/marketing/exit-intent'],
    ['Forms', '/admin/marketing/forms'],
  ]],
  ['Content & SEO', [
    ['Content', '/admin/marketing/content'],
    ['Assets', '/admin/marketing/assets'],
    ['Video', '/admin/marketing/video'],
    ['SEO', '/admin/marketing/seo'],
    ['AEO', '/admin/marketing/aeo'],
  ]],
  ['Reputation & Loyalty', [
    ['Reviews', '/admin/marketing/reviews'],
    ['Reputation', '/admin/marketing/reputation'],
    ['Surveys', '/admin/marketing/surveys'],
    ['Loyalty', '/admin/marketing/loyalty'],
  ]],
];
const CHIPS = MENU.flatMap(([, chips]) => chips);
const RECURRING = '/admin/marketing/social/recurring';

function menu(pathname: string | null) {
  resetHookSlots(h.hooks);
  route.pathname = pathname;
  const tree = render(h.hooks, createElement(MarketingSubnav));
  const navs = nodes(tree).filter((node) => node.type === 'nav');
  expect(navs).toHaveLength(1);
  const links = nodes(navs[0]).filter((node) => node.type === 'a');
  return { nav: navs[0], links };
}

const current = (links: Node[]) => links.filter((link) => link.props['aria-current'] !== undefined);
const names = (links: Node[]) => links.map((link) => text(link));
const looksCurrent = (link: Node) => String(link.props.className).includes('bg-brand text-white');

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the admin marketing menu', () => {
  // The admin sidebar is a second navigation landmark on every console page, so
  // a screen reader needs this one's name to tell the two apart.
  it('is a navigation landmark named Marketing, from the catalogue', () => {
    const { nav, links } = menu('/admin/marketing');
    expect(nav.props['aria-label']).toBe('Marketing');
    expect(readFileSync(`${CONSOLE}/marketing-subnav.tsx`, 'utf8')).toContain("aria-label={t('marketing.marketing')}");
    // The landmark holds the whole menu.
    expect(links).toHaveLength(44);
  });

  it('CONTROL-85E9C52919B2 each chip is a link named for its console page, in its row, in menu order', () => {
    const { nav, links } = menu('/admin/marketing');
    expect(CHIPS).toHaveLength(44);
    expect(links.map((link) => [text(link), link.props.href])).toEqual(CHIPS);
    // Every chip is a plain link: nothing in the menu is a button or a form.
    expect(nodes(nav).filter((node) => node.type === 'button' || node.type === 'form')).toHaveLength(0);
    // No two chips share a name or an address, so each name finds one link.
    expect(new Set(names(links)).size).toBe(44);
    expect(new Set(links.map((link) => link.props.href)).size).toBe(44);
    for (const [name] of CHIPS) expect(allByName(nav, name, 'a'), name).toHaveLength(1);

    // Each row is its heading followed by exactly its own chips.
    const rows = nodes(nav).filter((node) => node.type === 'div' && nodes(node).some((inner) => inner.type === 'span'));
    expect(rows).toHaveLength(8);
    expect(rows.map((row) => {
      const [heading] = nodes(row).filter((node) => node.type === 'span');
      const chips = nodes(row).filter((node) => node.type === 'a');
      return [text(heading), chips.map((chip) => [text(chip), chip.props.href])];
    })).toEqual(MENU);
    // The translated row came from the catalogue, not as a raw key.
    expect(text(nav)).not.toContain('adminMarketingBots.');
  });

  it('CONTROL-85E9C52919B2 every chip goes to a page that exists under the layout that mounts the menu', () => {
    expect(readFileSync(`${CONSOLE}/layout.tsx`, 'utf8')).toContain('<MarketingSubnav />');
    const { links } = menu('/admin/marketing');
    expect(links).toHaveLength(44);
    for (const link of links) {
      const href = String(link.props.href);
      expect(href === '/admin/marketing' || href.startsWith('/admin/marketing/'), href).toBe(true);
      expect(existsSync(`app/(app)${href}/page.tsx`), href).toBe(true);
    }
  });

  it('CONTROL-85E9C52919B2 every section of the marketing console has a chip', () => {
    const sections = readdirSync(CONSOLE, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(`${CONSOLE}/${entry.name}/page.tsx`))
      .map((entry) => `/admin/marketing/${entry.name}`);
    expect(sections.length).toBeGreaterThan(30);
    expect(sections).toContain('/admin/marketing/seo');
    const { links } = menu('/admin/marketing');
    const hrefs = links.map((link) => link.props.href);
    expect(sections.filter((section) => !hrefs.includes(section))).toEqual([]);
  });

  it.each(CHIPS)('CONTROL-85E9C52919B2 the %s chip goes to %s and, once followed, is the only chip marked as the current page', (name, href) => {
    // Before following it the visitor is on a different console page.
    const elsewhere = href === '/admin/marketing/audit' ? '/admin/marketing/seo' : '/admin/marketing/audit';
    const before = menu(elsewhere);
    const chip = byName(before.nav, name, 'a');
    expect(chip.props.href).toBe(href);
    expect(chip.props['aria-current']).toBeUndefined();
    expect(looksCurrent(chip)).toBe(false);
    expect(String(chip.props.className)).toContain('bg-elevated/60 text-muted');

    // Following it lands on that page: this chip, and only this chip, is the
    // current page, to a screen reader (aria-current) and to the eye (brand fill).
    const after = menu(String(chip.props.href));
    const now = byName(after.nav, name, 'a');
    expect(now.props.href).toBe(href);
    expect(now.props['aria-current']).toBe('page');
    expect(looksCurrent(now)).toBe(true);
    expect(current(after.links)).toEqual([now]);
    expect(after.links.filter(looksCurrent)).toEqual([now]);
    // The chip the visitor came from is no longer marked.
    const left = after.links.filter((link) => link.props.href === elsewhere);
    expect(left).toHaveLength(1);
    expect(left[0].props['aria-current']).toBeUndefined();
    expect(String(left[0].props.className)).toContain('text-muted');
  });

  // Recurring's address sits under Social's. Both chips were marked as the
  // current page there, the way Bots and Drafts to review once would have been.
  it('CONTROL-85E9C52919B2 the Recurring chip goes to the recurring posts page, where it is marked current and the Social chip above it is not', () => {
    const before = menu('/admin/marketing/audit');
    const chip = byName(before.nav, 'Recurring', 'a');
    expect(chip.props.href).toBe(RECURRING);
    expect(chip.props['aria-current']).toBeUndefined();
    expect(looksCurrent(chip)).toBe(false);

    const after = menu(String(chip.props.href));
    const now = byName(after.nav, 'Recurring', 'a');
    expect(now.props['aria-current']).toBe('page');
    expect(looksCurrent(now)).toBe(true);
    const social = byName(after.nav, 'Social', 'a');
    expect(social.props.href).toBe('/admin/marketing/social');
    expect(social.props['aria-current']).toBeUndefined();
    expect(looksCurrent(social)).toBe(false);
    expect(String(social.props.className)).toContain('bg-elevated/60 text-muted');
    // One page, one current chip, to a screen reader and to the eye.
    expect(names(current(after.links))).toEqual(['Recurring']);
    expect(names(after.links.filter(looksCurrent))).toEqual(['Recurring']);
  });

  it('CONTROL-85E9C52919B2 on Drafts to review the Bots chip above it is not marked', () => {
    const { links } = menu('/admin/marketing/bots/review');
    expect(names(current(links))).toEqual(['Drafts to review']);
    const bots = byName(links, 'Bots', 'a');
    expect(bots.props['aria-current']).toBeUndefined();
    expect(looksCurrent(bots)).toBe(false);
  });

  it('CONTROL-85E9C52919B2 on the Social page the Recurring chip under it is not marked', () => {
    const { links } = menu('/admin/marketing/social');
    expect(names(current(links))).toEqual(['Social']);
    const recurring = byName(links, 'Recurring', 'a');
    expect(recurring.props['aria-current']).toBeUndefined();
    expect(looksCurrent(recurring)).toBe(false);
  });

  it.each([
    ['/admin/marketing/campaigns/new', 'Campaigns'],
    ['/admin/marketing/campaigns/campaign-1', 'Campaigns'],
    ['/admin/marketing/surveys/survey-1', 'Surveys'],
    ['/admin/marketing/bots/new', 'Bots'],
    ['/admin/marketing/bots/bot-1', 'Bots'],
  ])('CONTROL-85E9C52919B2 on %s, a page inside a section, only the %s chip is marked current', (pathname, name) => {
    // Each of these is a real page with no chip of its own.
    const page = pathname.replace(/\/(campaign|survey|bot)-1$/, '/[id]');
    expect(existsSync(`app/(app)${page}/page.tsx`), page).toBe(true);
    const { links } = menu(pathname);
    expect(links.some((link) => link.props.href === pathname)).toBe(false);
    const marked = current(links);
    expect(names(marked)).toEqual([name]);
    expect(marked[0].props['aria-current']).toBe('page');
    expect(links.filter(looksCurrent)).toEqual(marked);
  });

  it('CONTROL-85E9C52919B2 a chip is not marked on a section whose address merely begins with its own', () => {
    // "Lead Scoring" is /leads and "Lead Scores" is /lead-scores.
    expect(names(current(menu('/admin/marketing/lead-scores').links))).toEqual(['Lead Scores']);
    expect(names(current(menu('/admin/marketing/leads').links))).toEqual(['Lead Scoring']);
    // "Bots" is not the page for an address that only starts with the word.
    expect(names(current(menu('/admin/marketing/botswana').links))).toEqual([]);
    // Dashboard's address begins every other chip's; it is marked on the dashboard alone.
    const dashboard = byName(menu('/admin/marketing/seo').nav, 'Dashboard', 'a');
    expect(dashboard.props.href).toBe('/admin/marketing');
    expect(dashboard.props['aria-current']).toBeUndefined();
    expect(names(current(menu('/admin/marketing').links))).toEqual(['Dashboard']);
  });

  it('CONTROL-85E9C52919B2 every chip is still offered, and none is marked, when the address is not a marketing page or is not known yet', () => {
    const outside = menu('/admin/users');
    expect(outside.links.map((link) => [text(link), link.props.href])).toEqual(CHIPS);
    expect(current(outside.links)).toHaveLength(0);
    expect(outside.links.filter(looksCurrent)).toHaveLength(0);

    // usePathname() answers null while the route is not known.
    const unknown = menu(null);
    expect(unknown.links.map((link) => [text(link), link.props.href])).toEqual(CHIPS);
    expect(current(unknown.links)).toHaveLength(0);
    expect(unknown.links.filter(looksCurrent)).toHaveLength(0);
  });
});
