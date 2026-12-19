// components/marketing/legal.tsx — the shared layout of /privacy, /terms,
// /acceptable-use and /cookies. It is a server component with no handlers:
// its controls are a native <details>/<summary> "On this page" menu for phones,
// the jump links in that menu and in the desktop sidebar, and the two contact
// links under the document. A user "uses" them by the browser following their
// href, so each test locates the control by its accessible name and asserts
// where it leads and that the target is really on the page.
//
// The real LegalPage, real lib/i18n/server (the locale comes from the request
// cookie through a next/headers mock), rendered with tests/helpers/module-harness.
// The AEO answers section below the document reads the database and is a
// separate component, so it is the one module stubbed.
import { existsSync } from 'node:fs';
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, expand, nodes, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';
import { getMessages } from '@/lib/i18n/messages';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const request = vi.hoisted(() => ({ locale: 'en-US' as string }));
const aeo = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'bubaly-locale' ? { name, value: request.locale } : undefined) }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/marketing/marketing-aeo-section', () => ({
  MarketingAeoSection: (props: Record<string, unknown>) => {
    aeo.props.push(props);
    return null;
  },
}));

const { LegalPage } = await import('@/components/marketing/legal');
type Sections = Parameters<typeof LegalPage>[0]['sections'];

const SECTIONS: Sections = [
  { id: 'overview', heading: 'privacy.ourCommitmentToYourFamily', body: ['privacy.bubalyIsAFamilyOrganizer'] },
  {
    id: 'information-we-collect',
    heading: 'privacy.informationWeCollect',
    body: ['privacy.weCollectInformationInThree', ['privacy.accountDetailsYourNameEmail', 'privacy.paymentInformationIfYouSubscribe']],
  },
  { id: 'children', heading: 'privacy.informationCreatedThroughUse', body: ['privacy.theShortVersionWeCollect'] },
];

async function page(sections: Sections = SECTIONS, locale = 'en-US'): Promise<ReactNode> {
  request.locale = locale;
  const element = await LegalPage({
    title: 'Privacy Policy',
    summary: 'How we look after your data.',
    lastUpdated: '2026-06-24',
    sections,
    path: '/privacy',
  });
  return expand(element, h.hooks);
}

const msg = (locale: string, key: string) => getMessages(locale as 'en-US')[key];
const details = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'details');
const sectionById = (tree: ReactNode, id: string) => nodes(tree).find((n) => n.type === 'section' && n.props.id === id);
const linksIn = (node: Node) => nodes(node.props.children as ReactNode).filter((n) => n.type === 'a');

beforeEach(() => {
  resetHookSlots(h.hooks);
  aeo.props = [];
});

describe('the legal page layout', () => {
  it('CONTROL-CEB01E3ABEA7 the On this page summary is the toggle of a collapsed phone menu, named in the reader language', async () => {
    const tree = await page();
    const menus = details(tree);
    expect(menus).toHaveLength(1);
    const menu = menus[0];
    // Collapsed until the reader opens it; phones only, the sidebar owns lg+.
    expect(menu.props.open).toBeUndefined();
    expect(String(menu.props.className)).toContain('lg:hidden');
    // The <summary> must be the FIRST child of <details> to be its toggle.
    const children = ([] as ReactNode[]).concat(menu.props.children as ReactNode).filter(isValidElement) as Node[];
    const summary = children[0];
    expect(summary.type).toBe('summary');
    expect(text(summary).trim()).toBe('On this page');
    // The chevron is decorative: hidden from assistive tech, so the name stays the words.
    const icon = nodes(summary.props.children as ReactNode).find((n) => typeof n.type !== 'string' || n.type === 'svg');
    expect(icon?.props['aria-hidden']).toBeTruthy();
    // Touch target on coarse pointers.
    expect(String(summary.props.className)).toContain('coarse:min-h-11');

    // In German the same toggle reads in German.
    resetHookSlots(h.hooks);
    const german = details(await page(SECTIONS, 'de-DE'))[0];
    expect(text(german).startsWith(msg('de-DE', 'legal.onThisPage'))).toBe(true);
    expect(msg('de-DE', 'legal.onThisPage')).not.toBe('On this page');

    // A one-section document has nothing to jump between: no menu at all.
    resetHookSlots(h.hooks);
    expect(details(await page([SECTIONS[0]]))).toHaveLength(0);
  });

  it('CONTROL-2AEB8B9EE5A0 each phone menu link jumps to its own section, in document order, named by that section heading', async () => {
    const tree = await page();
    const links = linksIn(details(tree)[0]);
    expect(links).toHaveLength(3);
    expect(links.map((a) => a.props.href)).toEqual(['#overview', '#information-we-collect', '#children']);
    for (const [i, s] of SECTIONS.entries()) {
      const heading = msg('en-US', s.heading);
      const link = allByName(details(tree)[0], heading, 'a');
      expect(link).toHaveLength(1);
      expect(link[0].props.href).toBe(`#${s.id}`);
      // The target exists and is the section that heading heads.
      const target = sectionById(tree, s.id)!;
      expect(target).toBeDefined();
      expect(text(nodes(target).find((n) => n.type === 'h2')!)).toBe(`${i + 1}.${heading}`);
      expect(String(target.props.className)).toContain('scroll-mt-24');
    }
    expect(String(links[0].props.className)).toContain('coarse:min-h-11');
  });

  it('CONTROL-7D74515F888B each desktop sidebar link jumps to its own section, named by that section heading', async () => {
    const tree = await page(SECTIONS, 'fr-FR');
    const aside = nodes(tree).find((n) => n.type === 'aside')!;
    expect(String(aside.props.className)).toBe('hidden lg:block');
    const nav = nodes(aside).find((n) => n.type === 'nav')!;
    expect(text(nodes(nav).find((n) => n.type === 'p')!)).toBe(msg('fr-FR', 'legal.onThisPage'));
    const links = linksIn(nav);
    expect(links.map((a) => a.props.href)).toEqual(['#overview', '#information-we-collect', '#children']);
    const second = byName(nav, msg('fr-FR', 'privacy.informationWeCollect'), 'a');
    expect(second.props.href).toBe('#information-we-collect');
    expect(second).not.toBe(byName(nav, msg('fr-FR', 'privacy.ourCommitmentToYourFamily'), 'a'));
    expect(sectionById(tree, 'information-we-collect')).toBeDefined();
    // The body renders a list block as a <ul> of translated items.
    const body = text(sectionById(tree, 'information-we-collect')!);
    expect(body).toContain(msg('fr-FR', 'privacy.paymentInformationIfYouSubscribe'));
  });

  it('CONTROL-3668C5A799EC the support email link opens a mail to support, inside the translated question line', async () => {
    const tree = await page();
    const mail = byName(tree, 'support@bubaly.com', 'a');
    expect(mail.props.href).toBe('mailto:support@bubaly.com');
    const line = nodes(tree).filter((n) => n.type === 'p').find((p) => text(p).startsWith('Questions about this policy?'))!;
    expect(text(line)).toBe('Questions about this policy? Email support@bubaly.com or visit our contact page.');
    expect(nodes(line.props.children as ReactNode)).toContain(mail);
  });

  it('CONTROL-A96A6A5D4A6D the contact page link goes to /contact and is named in the reader language', async () => {
    for (const locale of ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT']) {
      resetHookSlots(h.hooks);
      const tree = await page(SECTIONS, locale);
      const contact = byName(tree, msg(locale, 'legal.contactPage'), 'a');
      expect(contact.props.href).toBe('/contact');
      // Every catalogue keeps both placeholders, so neither link drops out.
      const line = text(nodes(tree).filter((n) => n.type === 'p').find((p) => nodes(p.props.children as ReactNode).includes(contact))!);
      expect(line).not.toMatch(/\{email\}|\{contact\}/);
      expect(at(line, 'support@bubaly.com')).toBeLessThan(at(line, msg(locale, 'legal.contactPage')));
    }
    expect(existsSync('app/(marketing)/contact/page.tsx')).toBe(true);
  });

  it('dates the policy in the reader locale and hands the AEO section the page identity', async () => {
    const tree = await page(SECTIONS, 'de-DE');
    expect(text(tree)).toContain('24. Juni 2026');
    expect(text(nodes(tree).find((n) => n.type === 'h1')!)).toBe('Privacy Policy');
    expect(aeo.props).toEqual([{ path: '/privacy', name: 'Privacy Policy', description: 'How we look after your data.' }]);
  });
});
