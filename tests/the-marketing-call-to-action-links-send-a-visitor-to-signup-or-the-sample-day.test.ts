import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderServerPage, textOf } from './helpers/render-server-page';

// The marketing call-to-action links in components/marketing/visual-mocks.tsx,
// rendered for real (next/link included) the way the homepage hero renders
// them: PrimaryLink sends a visitor to sign up, WatchDemoLink jumps to the
// sample day further down the page. Only the server translator is replaced,
// with the real English catalogue, because next/headers has no request here.
vi.mock('@/lib/i18n/server', async () => {
  const { translate } = await import('@/lib/i18n/translate');
  const messages = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(messages, key, params) };
});

const { PrimaryLink, WatchDemoLink } = await import('@/components/marketing/visual-mocks');
const { DayWithBubaly } = await import('@/components/marketing/family-office-home');
const en = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;

type Anchor = { href: string; attrs: string; inner: string };

/** Every <a> in the markup, with its href, its raw attributes and its inner HTML. */
function anchors(html: string): Anchor[] {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
    attrs: m[1],
    href: /\bhref="([^"]*)"/.exec(m[1])?.[1] ?? '',
    inner: m[2],
  }));
}

/** The accessible name of a link: its text. An <svg> with no <title> adds nothing. */
function accessibleName(inner: string): string {
  return textOf(inner);
}

describe('the marketing call-to-action links', () => {
  it('PrimaryLink takes the visitor to the page it names, under the words it is given', async () => {
    const html = await renderServerPage(PrimaryLink({ href: '/display', children: en['kitchenMode.cta'] }));
    const links = anchors(html);
    expect(links).toHaveLength(1);
    // The destination is the caller's, not a hard-coded /signup.
    expect(links[0].href).toBe('/display');
    expect(accessibleName(links[0].inner)).toBe(en['kitchenMode.cta']);

    const hero = await renderServerPage(PrimaryLink({ href: '/signup', children: en['officeHome.ctaPrimary'] }));
    expect(anchors(hero).map((a) => [a.href, accessibleName(a.inner)])).toEqual([['/signup', en['officeHome.ctaPrimary']]]);
  });

  it('WatchDemoLink jumps to the sample day on the homepage, named by its words and not its play icon', async () => {
    const html = await renderServerPage(WatchDemoLink({ href: '#a-day', children: en['officeHome.ctaSecondary'] }));
    const links = anchors(html);
    expect(links).toHaveLength(1);
    expect(links[0].href).toBe('#a-day');
    // The play icon is decoration: an <svg> with no <title>, so the name is the words alone.
    expect(links[0].inner).toMatch(/<svg\b/);
    expect(links[0].inner).not.toMatch(/<title>/);
    expect(accessibleName(links[0].inner)).toBe(en['officeHome.ctaSecondary']);

    // The fragment lands on a real section: the sample day carries that id.
    const day = await renderServerPage(createElement(DayWithBubaly));
    expect(day).toMatch(/<section[^>]*\bid="a-day"/);
    expect(textOf(day)).toContain(en['officeHome.day.title']);
  });
});
