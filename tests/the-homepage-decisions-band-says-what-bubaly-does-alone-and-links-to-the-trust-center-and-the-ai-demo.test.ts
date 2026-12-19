import { existsSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderServerPage, textOf } from './helpers/render-server-page';

// components/marketing/decisions-band.tsx, the homepage band "It handles the
// routine. It asks about the rest.", rendered for real (next/link, lucide and
// the marketing primitives included). Only the server translator is replaced,
// with the real English catalogue, because next/headers has no request here.
vi.mock('@/lib/i18n/server', async () => {
  const { translate } = await import('@/lib/i18n/translate');
  const messages = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(messages, key, params) };
});

const { DecisionsBand } = await import('@/components/marketing/decisions-band');
const en = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;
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

function linkNamed(html: string, name: string): Anchor {
  const found = anchors(html).filter((a) => a.name === said(name));
  expect(found).toHaveLength(1);
  return found[0];
}

describe('the homepage decisions band', () => {
  it('renders its three cards and exactly two links, in order', async () => {
    const html = await renderServerPage(createElement(DecisionsBand));
    const words = textOf(html);
    expect(words).toContain(said(en['decisionsBand.title']));
    expect(words).toContain(said(en['decisionsBand.handlesTitle']));
    expect(words).toContain(said(en['decisionsBand.asksTitle']));
    expect(words).toContain(said(en['decisionsBand.neverTitle']));
    expect(anchors(html).map((a) => a.name)).toEqual([
      said(en['decisionsBand.readTrustCenter']),
      said(en['decisionsBand.seeItAct']),
    ]);
  });

  it('"Read the Trust Center" takes the visitor to the AI trust section of /security, named by its text with a hidden icon', async () => {
    const html = await renderServerPage(createElement(DecisionsBand));
    const link = linkNamed(html, en['decisionsBand.readTrustCenter']);
    expect(link.href).toBe('/security#ai-trust');
    // The destination is a real page carrying a section with that id.
    const security = readFileSync('app/(marketing)/security/page.tsx', 'utf8');
    expect(security).toMatch(/<section id="ai-trust"/);
    // The icon is decorative: the accessible name is the words alone.
    expect(link.inner).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(link.attrs).toMatch(/focus-ring/);
    expect(link.attrs).toMatch(/min-h-11/);
  });

  it('"See it act" takes the visitor to the /ai page, where the assistant demo runs, named by its text with a hidden icon', async () => {
    const html = await renderServerPage(createElement(DecisionsBand));
    const link = linkNamed(html, en['decisionsBand.seeItAct']);
    expect(link.href).toBe('/ai');
    expect(existsSync('app/(marketing)/ai/page.tsx')).toBe(true);
    expect(readFileSync('app/(marketing)/ai/page.tsx', 'utf8')).toMatch(/<AiActionDemo \/>/);
    expect(link.inner).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(link.attrs).toMatch(/focus-ring/);
    expect(link.attrs).toMatch(/min-h-11/);
  });
});
