import { existsSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderServerPage, textOf } from './helpers/render-server-page';

// components/marketing/cta.tsx, the closing band of the marketing pages (/faq,
// /privacy, /terms, /cookies, /ai, /mobile…), rendered for real: next/link,
// lucide, ButtonLink and the Section primitive included. Only the server
// translator is replaced, with a real catalogue, because next/headers has no
// request here. `catalogue` picks which one, so the band can be read in German.
let catalogue = 'en-US';
vi.mock('@/lib/i18n/server', async () => {
  const { translate } = await import('@/lib/i18n/translate');
  return {
    getTranslations: async () => {
      const messages = JSON.parse(readFileSync(`lib/i18n/messages/${catalogue}.json`, 'utf8')) as Record<string, string>;
      return (key: string, params?: Record<string, string | number>) => translate(messages, key, params);
    },
  };
});

const { CTASection } = await import('@/components/marketing/cta');
const read = (locale: string) => JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
const en = read('en-US');
const de = read('de-DE');
const said = (s: string) => s.replace(/'/g, '’');

type Anchor = { href: string; attrs: string; inner: string; name: string };

function anchors(html: string): Anchor[] {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
    attrs: m[1],
    href: /\bhref="([^"]*)"/.exec(m[1])?.[1] ?? '',
    inner: m[2],
    name: textOf(m[2]),
  }));
}

async function render(props: { title?: string; subtitle?: string } = {}, locale = 'en-US'): Promise<string> {
  catalogue = locale;
  try {
    return await renderServerPage(createElement(CTASection, props));
  } finally {
    catalogue = 'en-US';
  }
}

describe('the marketing closing band', () => {
  it('"Start your free trial" is one link to /signup, styled as a large button, named by its words with a hidden arrow', async () => {
    const html = await render();
    const links = anchors(html);
    expect(links).toHaveLength(1);
    const [link] = links;
    expect(link.name).toBe(said(en['cta.startYourFreeTrial']));
    expect(link.href).toBe('/signup');
    // The destination is a real page.
    expect(existsSync('app/(auth)/signup/page.tsx')).toBe(true);
    // The link IS the button: no <button> nested inside the anchor (A11Y-001),
    // and it wears Button's large primary look with a visible focus ring.
    expect(html).not.toMatch(/<button\b/);
    expect(link.attrs).toMatch(/h-\[3\.25rem\]/);
    expect(link.attrs).toMatch(/bg-brand/);
    expect(link.attrs).toMatch(/focus-ring/);
    expect(link.attrs).toMatch(/mt-8/);
    // The arrow is decorative and carries no title or text, so the accessible
    // name is the words alone.
    expect(link.inner).toMatch(/<svg\b/);
    expect(link.inner).not.toMatch(/<title\b/);
  });

  it('the trial button reads in the visitor\'s language, as do the default heading and paragraph', async () => {
    const html = await render({}, 'de-DE');
    expect(de['cta.startYourFreeTrial']).not.toBe(en['cta.startYourFreeTrial']);
    const [link] = anchors(html);
    expect(link.name).toBe(said(de['cta.startYourFreeTrial']));
    expect(link.href).toBe('/signup');
    const words = textOf(html);
    expect(words).toContain(said(de['root.lessManagingLifeMoreLivingIt']));
    expect(words).toContain(said(de['cta.setUpYourFamilyInMinutes']));
    expect(words).not.toContain(said(en['cta.setUpYourFamilyInMinutes']));
  });

  it('shows the default heading and paragraph when a page passes none', async () => {
    const html = await render();
    expect(html).toMatch(new RegExp(`<h2[^>]*>${said(en['root.lessManagingLifeMoreLivingIt'])}</h2>`));
    expect(textOf(html)).toContain(said(en['cta.setUpYourFamilyInMinutes']));
  });

  it('shows a page\'s own heading and paragraph in place of the defaults, keeping the same trial link', async () => {
    const html = await render({ title: 'Take the display home', subtitle: 'One screen for the whole kitchen.' });
    expect(html).toMatch(/<h2[^>]*>Take the display home<\/h2>/);
    const words = textOf(html);
    expect(words).toContain('One screen for the whole kitchen.');
    expect(words).not.toContain(said(en['root.lessManagingLifeMoreLivingIt']));
    expect(words).not.toContain(said(en['cta.setUpYourFamilyInMinutes']));
    const [link] = anchors(html);
    expect(link.href).toBe('/signup');
    expect(link.name).toBe(said(en['cta.startYourFreeTrial']));
  });
});
