// components/marketing/consent-manager.tsx — the cookie-consent surface every
// marketing page mounts (app/(marketing)/layout.tsx) plus the footer's
// "Privacy choices" button (components/marketing/site-footer.tsx). A first
// visit shows a banner (Accept all / Reject non-essential / Manage
// preferences, with links to the Cookie and Privacy policies); the preference
// centre has one switch per category and its own Reject / Accept / Save.
//
// The REAL ConsentManager, ConsentReopenLink, PreferenceCenter and
// lib/marketing/{visitor,consent-ui,consent} run here. Mocked are only the
// boundaries: the network (`fetch` to /api/mkt/consent and /api/mkt/track),
// the browser globals the visitor plumbing reads (window events, storage,
// cookie, navigator), next/link, and the shared Modal (as a plain dialog that
// carries its onClose), rendered with tests/helpers/module-harness.tsx.
import { existsSync } from 'node:fs';
import { createElement, Fragment, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, has, nodes, render, settle, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/modal', async () => ({ Modal: (await import('./helpers/module-harness')).ui.Modal }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { ConsentManager, ConsentReopenLink } = await import('@/components/marketing/consent-manager');

type Consents = Record<'necessary' | 'analytics' | 'personalization' | 'marketing_email' | 'marketing_sms', boolean>;
type Posted = { url: string; body: { consents?: Consents; gpc?: boolean; source?: string; kind?: string } };

let posted: Posted[] = [];
let storage: Map<string, string>;
let gpcSignal = false;

function memoryStorage(map: Map<string, string>) {
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  posted = [];
  storage = new Map();
  gpcSignal = false;
  const win = new EventTarget() as EventTarget & { innerHeight: number };
  win.innerHeight = 800;
  vi.stubGlobal('window', win);
  vi.stubGlobal('localStorage', memoryStorage(storage));
  vi.stubGlobal('sessionStorage', memoryStorage(new Map()));
  vi.stubGlobal('document', { cookie: '', querySelector: () => null });
  vi.stubGlobal('location', { protocol: 'https:', search: '', pathname: '/pricing' });
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
    get globalPrivacyControl() { return gpcSignal; },
  });
  // The consent route answers with the state it resolved and stored.
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Posted['body'];
    posted.push({ url, body });
    const payload = url === '/api/mkt/consent' ? { ok: true, state: body.consents } : { recorded: true };
    return { ok: true, json: async () => payload };
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

/**
 * The marketing layout: the manager, then the footer's reopen button. React
 * unmounts the preference centre when it closes, so its slots are dropped
 * whenever it is not on screen — a reopen starts from the manager's draft.
 */
function screen(): ReactNode {
  const tree = render(h.hooks, createElement(Fragment, null, createElement(ConsentManager), createElement(ConsentReopenLink)));
  if (!dialog(tree)) {
    for (const key of [...h.hooks.byPath.keys()]) if (key.includes('PreferenceCenter')) h.hooks.byPath.delete(key);
  }
  return tree;
}

const banner = (tree: ReactNode) => nodes(tree).find((n) => n.props['data-consent-banner'] !== undefined) ?? null;
const dialog = (tree: ReactNode) => nodes(tree).find((n) => n.type === 'div' && n.props.role === 'dialog' && n.props['aria-label'] === 'Privacy preferences') ?? null;
const switchFor = (tree: ReactNode, label: string): Node => {
  const found = nodes(tree).filter((n) => n.props.role === 'switch' && n.props['aria-label'] === label);
  expect(found).toHaveLength(1);
  return found[0];
};
const consentPosts = () => posted.filter((p) => p.url === '/api/mkt/consent');
const stored = () => JSON.parse(storage.get('bubaly_consent_v1') ?? 'null') as { state: Consents; decided: boolean } | null;

async function firstVisit(): Promise<ReactNode> {
  const tree = screen();
  await settle();
  return tree;
}

/** Open the preference centre from the footer, as a returning visitor would. */
async function openFromFooter(): Promise<ReactNode> {
  const reopen = byName(screen(), 'Privacy choices', 'button');
  await click(reopen);
  return screen();
}

const ALL_ON: Consents = { necessary: true, analytics: true, personalization: true, marketing_email: true, marketing_sms: true };
const ONLY_NECESSARY: Consents = { necessary: true, analytics: false, personalization: false, marketing_email: false, marketing_sms: false };

describe('the first-visit cookie banner', () => {
  it('CONTROL-6ED4FAE5757F the Cookie Policy link in the banner goes to the cookie policy page', async () => {
    const tree = await firstVisit();
    const b = banner(tree)!;
    expect(b.props.role).toBe('dialog');
    expect(b.props['aria-label']).toBe('Cookie consent');
    const link = byName(b, 'Cookie Policy', 'a');
    expect(link.props.href).toBe('/cookies');
    expect(existsSync('app/(marketing)/cookies/page.tsx')).toBe(true);
  });

  it('CONTROL-80EB2FBE32DF the Privacy Policy link in the banner goes to the privacy policy page', async () => {
    const b = banner(await firstVisit())!;
    const link = byName(b, 'Privacy Policy', 'a');
    expect(link.props.href).toBe('/privacy');
    expect(existsSync('app/(marketing)/privacy/page.tsx')).toBe(true);
  });

  it('CONTROL-FD01E125563B Accept all in the banner records every category granted, closes the banner and keeps it closed', async () => {
    const tree = await firstVisit();
    await click(byName(banner(tree)!, 'Accept all', 'button'));

    expect(consentPosts()).toEqual([{ url: '/api/mkt/consent', body: { consents: ALL_ON, gpc: false, source: 'banner_accept_all' } }]);
    expect(stored()).toMatchObject({ state: ALL_ON, decided: true });
    expect(banner(screen())).toBeNull();
    // The screen holds the choice: the preference centre shows every switch on.
    const prefs = await openFromFooter();
    expect(switchFor(prefs, 'Text updates').props['aria-checked']).toBe(true);
    expect(switchFor(prefs, 'Personalization').props['aria-checked']).toBe(true);
    // And a reload does not ask again.
    resetHookSlots(h.hooks);
    expect(banner(screen())).toBeNull();
  });

  it('CONTROL-F48A3961F47A Reject non-essential in the banner records only the necessary category, closes the banner and keeps it closed', async () => {
    const tree = await firstVisit();
    await click(byName(banner(tree)!, 'Reject non-essential', 'button'));

    expect(consentPosts()).toEqual([{ url: '/api/mkt/consent', body: { consents: ONLY_NECESSARY, gpc: false, source: 'banner_reject' } }]);
    expect(stored()).toMatchObject({ state: ONLY_NECESSARY, decided: true });
    expect(banner(screen())).toBeNull();
    // Analytics defaults ON, so OFF on screen is the rejection, not a default.
    const prefs = await openFromFooter();
    expect(switchFor(prefs, 'Analytics').props['aria-checked']).toBe(false);
    resetHookSlots(h.hooks);
    expect(banner(screen())).toBeNull();
  });

  it('CONTROL-452DC0CC7C22 Manage preferences swaps the banner for the preference centre without recording anything', async () => {
    const tree = await firstVisit();
    expect(dialog(tree)).toBeNull();
    await click(byName(banner(tree)!, 'Manage preferences', 'button'));

    const next = screen();
    expect(dialog(next)).not.toBeNull();
    expect(banner(next)).toBeNull();
    expect(has(next, 'Strictly necessary')).toBe(true);
    expect(consentPosts()).toEqual([]);
    expect(stored()).toBeNull();
  });
});

describe('the preference centre', () => {
  it('CONTROL-0D1748A7D681 CONTROL-6C705F27E360 closing the preference centre before any choice takes the dialog away and brings the banner back', async () => {
    const tree = await firstVisit();
    await click(byName(banner(tree)!, 'Manage preferences', 'button'));
    const open = dialog(screen())!;
    expect(open.props['aria-label']).toBe('Privacy preferences');

    (open.props.onClose as () => void)();
    const after = screen();
    expect(dialog(after)).toBeNull();
    expect(banner(after)).not.toBeNull();
    expect(consentPosts()).toEqual([]);
  });

  it('CONTROL-0D1748A7D681 CONTROL-6C705F27E360 closing the preference centre after a choice takes the dialog away and leaves the banner gone', async () => {
    const tree = await firstVisit();
    await click(byName(banner(tree)!, 'Reject non-essential', 'button'));
    const open = dialog(await openFromFooter())!;

    (open.props.onClose as () => void)();
    const after = screen();
    expect(dialog(after)).toBeNull();
    expect(banner(after)).toBeNull();
    expect(consentPosts()).toHaveLength(1);
  });

  it('CONTROL-56F143ED4CE2 the category switches flip on click, the necessary one is locked on, and Save choices records exactly what they show', async () => {
    const tree = await firstVisit();
    await click(byName(banner(tree)!, 'Manage preferences', 'button'));
    let prefs = screen();

    const necessary = switchFor(prefs, 'Strictly necessary');
    expect(necessary.type).toBe('button');
    expect(necessary.props.type).toBe('button');
    expect(necessary.props.disabled).toBe(true);
    expect(necessary.props['aria-checked']).toBe(true);
    await click(necessary);
    expect(switchFor(screen(), 'Strictly necessary').props['aria-checked']).toBe(true);

    expect(switchFor(prefs, 'Analytics').props['aria-checked']).toBe(true);
    expect(switchFor(prefs, 'Analytics').props.disabled).toBe(false);
    await click(switchFor(prefs, 'Analytics'));
    prefs = screen();
    expect(switchFor(prefs, 'Analytics').props['aria-checked']).toBe(false);

    expect(switchFor(prefs, 'Email updates').props['aria-checked']).toBe(false);
    await click(switchFor(prefs, 'Email updates'));
    prefs = screen();
    expect(switchFor(prefs, 'Email updates').props['aria-checked']).toBe(true);

    await click(byName(dialog(prefs)!, 'Save choices', 'button'));
    const saved: Consents = { necessary: true, analytics: false, personalization: false, marketing_email: true, marketing_sms: false };
    expect(consentPosts()).toEqual([{ url: '/api/mkt/consent', body: { consents: saved, gpc: false, source: 'prefs_save' } }]);
    expect(stored()).toMatchObject({ state: saved, decided: true });
    const after = screen();
    expect(dialog(after)).toBeNull();
    expect(banner(after)).toBeNull();

    const reopened = await openFromFooter();
    expect(switchFor(reopened, 'Analytics').props['aria-checked']).toBe(false);
    expect(switchFor(reopened, 'Email updates').props['aria-checked']).toBe(true);
  });

  it('CONTROL-04679FA124D4 Save choices records the switches as they stand and closes the preference centre', async () => {
    const tree = await firstVisit();
    await click(byName(banner(tree)!, 'Manage preferences', 'button'));
    await click(switchFor(screen(), 'Personalization'));
    const save = byName(dialog(screen())!, 'Save choices', 'button');
    await click(save);

    const saved: Consents = { necessary: true, analytics: true, personalization: true, marketing_email: false, marketing_sms: false };
    expect(consentPosts()).toEqual([{ url: '/api/mkt/consent', body: { consents: saved, gpc: false, source: 'prefs_save' } }]);
    const after = screen();
    expect(dialog(after)).toBeNull();
    expect(banner(after)).toBeNull();
    expect(switchFor(await openFromFooter(), 'Personalization').props['aria-checked']).toBe(true);
  });

  it('CONTROL-4D92877D2B51 Reject non-essential in the preference centre turns off what the switches had on and records only necessary', async () => {
    const tree = await firstVisit();
    await click(byName(banner(tree)!, 'Manage preferences', 'button'));
    await click(switchFor(screen(), 'Personalization'));
    expect(switchFor(screen(), 'Personalization').props['aria-checked']).toBe(true);

    await click(byName(dialog(screen())!, 'Reject non-essential', 'button'));
    expect(consentPosts()).toEqual([{ url: '/api/mkt/consent', body: { consents: ONLY_NECESSARY, gpc: false, source: 'prefs_reject' } }]);
    const after = screen();
    expect(dialog(after)).toBeNull();
    expect(banner(after)).toBeNull();
    const reopened = await openFromFooter();
    expect(switchFor(reopened, 'Personalization').props['aria-checked']).toBe(false);
    expect(switchFor(reopened, 'Analytics').props['aria-checked']).toBe(false);
  });

  it('CONTROL-788E8A9E6781 Accept all in the preference centre grants every category, including ones left off, and closes it', async () => {
    const tree = await firstVisit();
    await click(byName(banner(tree)!, 'Manage preferences', 'button'));
    const prefs = screen();
    expect(switchFor(prefs, 'Text updates').props['aria-checked']).toBe(false);

    await click(byName(dialog(prefs)!, 'Accept all', 'button'));
    expect(consentPosts()).toEqual([{ url: '/api/mkt/consent', body: { consents: ALL_ON, gpc: false, source: 'prefs_accept_all' } }]);
    const after = screen();
    expect(dialog(after)).toBeNull();
    expect(banner(after)).toBeNull();
    expect(switchFor(await openFromFooter(), 'Text updates').props['aria-checked']).toBe(true);
  });
});

describe('the footer Privacy choices button', () => {
  it('CONTROL-E52476240BB7 Privacy choices reopens the preference centre showing the saved choice', async () => {
    const tree = await firstVisit();
    await click(byName(banner(tree)!, 'Reject non-essential', 'button'));
    const reopen = byName(screen(), 'Privacy choices', 'button');
    expect(reopen.props.type).toBe('button');
    expect(dialog(screen())).toBeNull();

    await click(reopen);
    const prefs = screen();
    expect(dialog(prefs)).not.toBeNull();
    expect(banner(prefs)).toBeNull();
    expect(switchFor(prefs, 'Analytics').props['aria-checked']).toBe(false);
  });

  it('CONTROL-E52476240BB7 a browser sending Global Privacy Control sees no banner, and Privacy choices opens the centre with optional categories off', async () => {
    gpcSignal = true;
    const tree = await firstVisit();
    expect(banner(tree)).toBeNull();
    // No analytics touch for a GPC visitor who has not opted in.
    expect(posted.filter((p) => p.url === '/api/mkt/track')).toEqual([]);

    await click(byName(tree, 'Privacy choices', 'button'));
    const prefs = screen();
    expect(dialog(prefs)).not.toBeNull();
    expect(has(prefs, 'Your browser sends a Global Privacy Control signal')).toBe(true);
    expect(switchFor(prefs, 'Analytics').props['aria-checked']).toBe(false);

    await click(switchFor(prefs, 'Analytics'));
    await click(byName(dialog(screen())!, 'Save choices', 'button'));
    expect(consentPosts()).toEqual([{
      url: '/api/mkt/consent',
      body: { consents: { ...ONLY_NECESSARY, analytics: true }, gpc: true, source: 'prefs_save' },
    }]);
  });
});
