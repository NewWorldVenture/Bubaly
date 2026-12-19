// app/not-found.tsx — the 404 page Next renders for any route nobody matched
// (and for every notFound() a page calls). It is a server component: it reads
// the request's catalogue with getTranslations() and offers two ways back, a
// primary "Go to dashboard" link and an outline "Back to home" link. Both are
// ButtonLinks: one <a> each, wearing the button look, never a button inside a
// link. Neither writes anything, so there is no role to refuse.
//
// The real NotFound and the real ButtonLink, rendered with
// tests/helpers/module-harness.tsx. Only the request boundary
// (lib/i18n/server, which reads next/headers) and next/link are replaced.
import { existsSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, translate } from '@/lib/i18n/messages';
import { allByName, byName, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const request = vi.hoisted(() => ({ locale: 'en-US' as string }));

vi.mock('@/lib/i18n/server', async () => {
  const messages = await import('@/lib/i18n/messages');
  return {
    getTranslations: async () => (key: string, params?: Record<string, string | number>) =>
      messages.translate(messages.getMessages(request.locale as 'en-US'), key, params),
  };
});
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { default: NotFound } = await import('@/app/not-found');

async function page() {
  return render(h.hooks, await NotFound());
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  request.locale = 'en-US';
});

describe('the not-found page', () => {
  it('says the page is missing, with a 404 and one heading', async () => {
    const tree = await page();
    expect(text(tree)).toContain('404');
    const headings = nodes(tree).filter((node) => node.type === 'h1');
    expect(headings).toHaveLength(1);
    expect(text(headings[0])).toBe('Page not found');
    expect(text(tree)).toContain('The page you’re looking for doesn’t exist or may have moved.');
    // Exactly the two ways back, and no stray buttons.
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(2);
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
  });

  it('CONTROL-65C8C8AE6D99 CONTROL-465464A408D6 the Go to dashboard control is one named primary link to the dashboard route, not a button inside a link', async () => {
    const tree = await page();
    const dashboard = byName(tree, 'Go to dashboard', 'a');
    expect(allByName(tree, 'Go to dashboard')).toHaveLength(1);
    expect(dashboard.props.href).toBe('/dashboard');
    expect(existsSync('app/(app)/dashboard/page.tsx')).toBe(true);
    // The old Link-around-a-Button pair is one element: the link carries the
    // primary button look itself and holds no second tab stop.
    expect(nodes(dashboard).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(String(dashboard.props.className)).toContain('bg-brand');
    expect(String(dashboard.props.className)).not.toContain('bg-transparent');
    // It is the first way back on the page.
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links[0]).toBe(dashboard);
  });

  it('CONTROL-5FEE13575870 CONTROL-83A956B60DC3 the Back to home control is one named outline link to the home page, not a button inside a link', async () => {
    const tree = await page();
    const home = byName(tree, 'Back to home', 'a');
    expect(allByName(tree, 'Back to home')).toHaveLength(1);
    expect(home.props.href).toBe('/');
    expect(existsSync('app/(marketing)/page.tsx')).toBe(true);
    expect(nodes(home).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(String(home.props.className)).toContain('bg-transparent');
    expect(String(home.props.className)).toContain('border-border');
    expect(String(home.props.className)).not.toContain('bg-brand');
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links[1]).toBe(home);
    expect(home).not.toBe(byName(tree, 'Go to dashboard', 'a'));
  });

  it('names both ways back in the visitor’s language', async () => {
    request.locale = 'de-DE';
    const de = getMessages('de-DE');
    const tree = await page();
    const dashboardName = translate(de, 'notFound.goToDashboard');
    const homeName = translate(de, 'notFound.backToHome');
    expect(dashboardName).toBe('Zur Übersicht');
    expect(homeName).toBe('Zurück zur Startseite');
    expect(byName(tree, dashboardName, 'a').props.href).toBe('/dashboard');
    expect(byName(tree, homeName, 'a').props.href).toBe('/');
    expect(text(nodes(tree).filter((node) => node.type === 'h1')[0])).toBe('Seite nicht gefunden');
    expect(allByName(tree, 'Go to dashboard')).toHaveLength(0);
  });
});
