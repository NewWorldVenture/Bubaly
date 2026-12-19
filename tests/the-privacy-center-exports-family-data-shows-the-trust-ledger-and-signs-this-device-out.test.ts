// components/settings/privacy-center.tsx — Settings › Privacy. A parent or
// adult downloads the family export (GET /api/privacy/export), reads the recent
// exports and the access log from trust_audit_logs, sees this device's session
// and signs it out, and finds the two ways to leave (request deletion, or close
// the account from Billing). Every read that fails offers a retry.
//
// The REAL PrivacyCenter (and the real SignOutForm inside it), rendered with
// tests/helpers/module-harness.tsx against an InMemorySupabase. Only module
// boundaries are replaced: the Supabase client (its auth calls answered by the
// test), app context, toast, the locale provider, the UI primitives, the
// router, the browser sign-out library and the network (`fetch`).
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createFormat } from '@/lib/utils/format';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const io = vi.hoisted(() => ({
  auditFault: null as null | ((calls: string[]) => boolean),
  user: null as null | { id: string; last_sign_in_at?: string | null },
  userError: null as null | { message: string },
  aal: { currentLevel: 'aal1', nextLevel: 'aal1' } as { currentLevel: string; nextLevel: string },
  router: { replace: [] as string[], refreshed: 0 },
  signOut: { captured: 0, signedOut: [] as unknown[] },
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const db = h.db as InMemorySupabase;
    return {
      from: (table: string) => {
        const calls: string[] = [];
        const builder = db.from(table) as unknown as Record<string, unknown>;
        const proxy: object = new Proxy(builder, {
          get(target, property) {
            if (property === 'then') {
              return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => (io.auditFault?.(calls)
                ? Promise.resolve({ data: null, error: { message: 'ledger unavailable' } }).then(resolve, reject)
                : (target as unknown as PromiseLike<unknown>).then(resolve, reject));
            }
            const value = Reflect.get(target, property);
            if (typeof value !== 'function') return value;
            return (...args: unknown[]) => {
              calls.push(`${String(property)}(${args.map((a) => JSON.stringify(a)).join(',')})`);
              const result = Reflect.apply(value, target, args);
              return result === target ? proxy : result;
            };
          },
        });
        return proxy;
      },
      auth: {
        getUser: async () => ({ data: { user: io.user }, error: io.userError }),
        mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: io.aal, error: null }) },
      },
    };
  },
}));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/card', () => ({ Card: ({ children }: { children?: ReactNode }) => children }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: (href: string) => { io.router.replace.push(href); },
    refresh: () => { io.router.refreshed += 1; },
  }),
}));
vi.mock('@/lib/auth/browser-signout', () => ({
  captureSignOutIntent: () => { io.signOut.captured += 1; return { kind: 'session', userId: 'user-1', sessionId: 'session-1' }; },
  signOutBrowserSession: (intent: unknown) => { io.signOut.signedOut.push(intent); return { status: 'signed-out' }; },
  isBrowserSignedOut: () => true,
}));

const { PrivacyCenter } = await import('@/components/settings/privacy-center');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
const OTHER_FAMILY = '0f0f0f0f-0000-4000-8000-000000000002';
const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'adult', is_active: true, color: null, birthday: null };

let db: InMemorySupabase;
let fetchCalls: { url: string; init: RequestInit | undefined }[];
let replies: (() => Response | Promise<Response>)[];
let anchors: { href: string; download: string; clicked: number }[];
let assigned: string[];
let revoked: string[];

const ledgerRow = (id: string, over: Record<string, unknown>) => ({
  id, family_id: FAMILY, actor_kind: 'member', actor_id: 'member-1', domain: 'privacy', capability: 'export',
  decision: 'allowed', reason: null, created_at: '2026-11-02T15:30:00Z', ...over,
});

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.toasts = { success: [], error: [] };
  h.timeZone = ZONE;
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent', userEmail: 'ada@example.com', familyId: FAMILY, userId: 'user-1' });
  io.auditFault = null;
  io.user = { id: 'user-1', last_sign_in_at: '2026-12-01T08:00:00Z' };
  io.userError = null;
  io.aal = { currentLevel: 'aal1', nextLevel: 'aal1' };
  io.router = { replace: [], refreshed: 0 };
  io.signOut = { captured: 0, signedOut: [] };
  fetchCalls = [];
  replies = [];
  anchors = [];
  assigned = [];
  revoked = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    fetchCalls.push({ url, init });
    const next = replies.shift();
    if (!next) throw new Error('unexpected fetch');
    return next();
  }));
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      expect(tag).toBe('a');
      const anchor = { href: '', download: '', clicked: 0, click() { anchor.clicked += 1; } };
      anchors.push(anchor);
      return anchor;
    },
  });
  vi.stubGlobal('window', { location: { assign: (href: string) => { assigned.push(href); } } });
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:export-1');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => { revoked.push(url); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** Mount (or re-render) and let the ledger and session reads answer. */
async function screen(): Promise<ReactNode> {
  render(h.hooks, createElement(PrivacyCenter));
  await settle();
  return render(h.hooks, createElement(PrivacyCenter));
}

const exportButton = (tree: ReactNode): Node => {
  const found = nodes(tree).filter((node) => node.type === 'button' && /Download export|Building your export/.test(text(node)));
  expect(found).toHaveLength(1);
  return found[0];
};

const retries = (tree: ReactNode) => allByName(tree, 'Try again', 'button');

/** The retry inside the alert that says `message`. */
function retryFor(tree: ReactNode, message: string): Node {
  const alerts = nodes(tree).filter((node) => node.props.role === 'alert' && text(node).includes(message));
  expect(alerts).toHaveLength(1);
  return byName(alerts[0], 'Try again', 'button');
}

// The family's zone, not the machine's: every time on the page is the family's.
const ZONE = 'America/New_York';
const fmt = (iso: string) => createFormat('en-US', t, ZONE).fmtDateTime(iso);

const fileReply = () => new Response(new Blob(['{"family":{}}'], { type: 'application/json' }), {
  status: 200, headers: { 'Content-Disposition': 'attachment; filename="bubaly-export-fixture-2026-12-18.json"' },
});

describe('the Privacy Center', () => {
  it('CONTROL-1B15E4F8EE3F the Download export button fetches the export, saves the file under the server name, and shows the new ledger row', async () => {
    db.seed('trust_audit_logs', [ledgerRow('old-export', { actor_id: 'member-2', created_at: '2026-10-01T09:00:00Z' })]);
    let tree: ReactNode = await screen();
    expect(has(tree, t('privacyCenter.exportTitle'))).toBe(true);
    const button = exportButton(tree);
    expect(text(button)).toContain('Download export');
    expect(button.props.disabled).toBe(false);
    expect(has(tree, fmt('2026-10-01T09:00:00Z'))).toBe(true);

    let pending!: () => void;
    replies.push(async () => {
      // The route writes the ledger row before it sends bytes.
      db.seed('trust_audit_logs', [ledgerRow('new-export', { created_at: '2026-12-18T10:15:00Z' })]);
      await new Promise<void>((resolve) => { pending = resolve; });
      return fileReply();
    });
    const clicking = click(button);
    await Promise.resolve();
    // While the file builds, the button is pending and disabled.
    tree = render(h.hooks, createElement(PrivacyCenter));
    const busy = exportButton(tree);
    expect(text(busy)).toContain(t('privacyCenter.exporting'));
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['data-loading']).toBe(true);
    pending();
    await clicking;

    expect(fetchCalls).toEqual([{ url: '/api/privacy/export', init: { method: 'GET', headers: { Accept: 'application/json' } } }]);
    expect(anchors).toEqual([{ href: 'blob:export-1', download: 'bubaly-export-fixture-2026-12-18.json', clicked: 1, click: expect.any(Function) }]);
    expect(revoked).toEqual(['blob:export-1']);
    expect(h.toasts.success).toEqual([t('privacyCenter.exportDone')]);

    tree = await screen();
    expect(text(exportButton(tree))).toContain('Download export');
    expect(exportButton(tree).props.disabled).toBe(false);
    // The re-read shows the export just made, by Ada, next to Ben's older one.
    const exportsList = nodes(tree).filter((node) => node.type === 'ul')[0];
    expect(text(exportsList)).toContain(`${fmt('2026-12-18T10:15:00Z')}·Ada`);
    expect(text(exportsList)).toContain(`${fmt('2026-10-01T09:00:00Z')}·Ben`);
  });

  it('CONTROL-1B15E4F8EE3F the Download export button names the unreadable sections when the export fails and sends a step-up to the authenticator', async () => {
    let tree: ReactNode = await screen();
    replies.push(() => Response.json({ error: 'export_failed', failed: ['finance', 'school'] }, { status: 500 }));
    await click(exportButton(tree));
    tree = await screen();
    expect(has(tree, t('privacyCenter.exportFailed', { sections: 'finance, school' }))).toBe(true);
    expect(anchors).toHaveLength(0);
    expect(h.toasts.success).toHaveLength(0);

    replies.push(() => Response.json({ error: 'step_up_required', stepUp: '/auth/step-up?next=%2Fdashboard%2Fsettings' }, { status: 403 }));
    await click(exportButton(tree));
    expect(h.toasts.error).toEqual([t('privacyCenter.exportStepUp')]);
    expect(assigned).toEqual(['/auth/step-up?next=%2Fdashboard%2Fsettings']);
    tree = await screen();
    expect(exportButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-6B83368C978A the Download glyph is decorative: the button is named by its text', async () => {
    const tree = await screen();
    const button = exportButton(tree);
    expect(text(button).trim()).toBe('Download export');
    expect(button.props['aria-label']).toBeUndefined();
  });

  it('CONTROL-5CCF0C0ABA0B CONTROL-59E0E8D31B40 the export error Try again button re-runs the export and clears the error', async () => {
    let tree: ReactNode = await screen();
    replies.push(() => Response.json({ error: 'rate_limited' }, { status: 429 }));
    await click(exportButton(tree));
    tree = await screen();
    const retry = retryFor(tree, t('privacyCenter.exportRateLimited'));
    expect(retry.props.type).toBe('button');
    expect(text(retry).trim()).toBe('Try again');

    replies.push(fileReply);
    await click(retry);
    tree = await screen();
    expect(fetchCalls).toHaveLength(2);
    expect(anchors.map((a) => a.download)).toEqual(['bubaly-export-fixture-2026-12-18.json']);
    expect(has(tree, t('privacyCenter.exportRateLimited'))).toBe(false);
    expect(h.toasts.success).toEqual([t('privacyCenter.exportDone')]);
  });

  it('CONTROL-869EF89327F8 the recent exports Try again button re-reads the ledger and shows the exports', async () => {
    db.seed('trust_audit_logs', [
      ledgerRow('e1', { created_at: '2026-11-02T15:30:00Z' }),
      ledgerRow('other', { family_id: OTHER_FAMILY, actor_id: 'stranger', created_at: '2026-11-03T15:30:00Z' }),
    ]);
    io.auditFault = () => true;
    let tree: ReactNode = await screen();
    const retry = retryFor(tree, t('privacyCenter.couldNotLoadExports'));
    expect(has(tree, t('privacyCenter.couldNotLoadAccess'))).toBe(true);

    io.auditFault = null;
    await click(retry);
    tree = await screen();
    expect(has(tree, t('privacyCenter.couldNotLoadExports'))).toBe(false);
    expect(retries(tree)).toHaveLength(0);
    const exportsList = nodes(tree).filter((node) => node.type === 'ul')[0];
    expect(text(exportsList)).toBe(`${fmt('2026-11-02T15:30:00Z')}·Ada`);
  });

  it('CONTROL-FB599FE3D566 the access log Try again button re-reads the last 50 ledger rows for this family only', async () => {
    db.seed('trust_audit_logs', [
      ledgerRow('a1', { actor_kind: 'ai_agent', actor_id: null, domain: 'calendar', capability: 'write', decision: 'needs_approval', reason: 'New event', created_at: '2026-11-04T10:00:00Z' }),
      ledgerRow('other', { family_id: OTHER_FAMILY, decision: 'denied', reason: 'stranger row' }),
    ]);
    const reads: string[][] = [];
    io.auditFault = (calls) => { reads.push(calls); return true; };
    let tree: ReactNode = await screen();
    const retry = retryFor(tree, t('privacyCenter.couldNotLoadAccess'));

    io.auditFault = (calls) => { reads.push(calls); return false; };
    await click(retry);
    tree = await screen();
    expect(has(tree, t('privacyCenter.couldNotLoadAccess'))).toBe(false);
    expect(reads.at(-2)).toEqual([
      'select("id, actor_kind, actor_id, domain, capability, decision, reason, created_at")',
      `eq("family_id","${FAMILY}")`, 'order("created_at",{"ascending":false})', 'limit(50)',
    ]);
    expect(has(tree, 'needs approval')).toBe(true);
    expect(has(tree, 'calendar · write')).toBe(true);
    expect(has(tree, 'Bubaly — New event')).toBe(true);
    expect(has(tree, 'stranger row')).toBe(false);
  });

  it('CONTROL-104116995759 the session Try again button re-reads this device and shows its sign-in and assurance', async () => {
    io.userError = { message: 'auth unavailable' };
    let tree: ReactNode = await screen();
    const retry = retryFor(tree, t('privacyCenter.couldNotLoadSession'));
    expect(has(tree, t('privacyCenter.thisDevice'))).toBe(false);

    io.userError = null;
    io.aal = { currentLevel: 'aal2', nextLevel: 'aal2' };
    await click(retry);
    tree = await screen();
    expect(has(tree, t('privacyCenter.couldNotLoadSession'))).toBe(false);
    expect(has(tree, t('privacyCenter.thisDevice'))).toBe(true);
    expect(has(tree, 'Signed in as ada@example.com')).toBe(true);
    expect(has(tree, t('privacyCenter.lastSignIn', { when: fmt('2026-12-01T08:00:00Z') }))).toBe(true);
    expect(has(tree, t('privacyCenter.sessionAal2'))).toBe(true);
  });

  it('CONTROL-9C03DD87349B CONTROL-A310BF3000AF the Sign out of this device button submits the sign-out form and sends the device to the login page', async () => {
    const tree = await screen();
    const signOut = byName(tree, 'Sign out of this device', 'button');
    expect(signOut.props.type).toBe('submit');
    const forms = nodes(tree).filter((node) => node.type === 'form');
    expect(forms).toHaveLength(1);
    const signOutForm = forms[0];
    expect(signOutForm.props.action).toBe('/auth/signout');
    expect(signOutForm.props.method).toBe('post');
    expect(nodes(signOutForm)).toContain(signOut);
    expect(existsSync('app/auth/signout/route.ts')).toBe(true);

    expect(io.router.replace).toEqual([]);
    await submit(signOutForm);
    expect(io.signOut.signedOut).toEqual([{ kind: 'session', userId: 'user-1', sessionId: 'session-1' }]);
    expect(io.router.replace).toEqual(['/login']);
    expect(io.router.refreshed).toBe(1);
    const after = render(h.hooks, createElement(PrivacyCenter));
    const busy = byName(after, 'Sign out of this device', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['data-loading']).toBe(true);
  });

  it('CONTROL-71E52CF34E0D the Request deletion link goes to the feedback board', async () => {
    const tree = await screen();
    const link = byName(tree, 'Request deletion', 'a');
    expect(link.props.href).toBe('/feedback');
    expect(existsSync('app/(app)/feedback/page.tsx')).toBe(true);
    expect(allByName(tree, 'Request deletion')).toHaveLength(1);
  });

  it('CONTROL-57F6A97BF644 the Close the account instead link goes to Billing', async () => {
    const tree = await screen();
    const link = byName(tree, 'Close the account instead', 'a');
    expect(link.props.href).toBe('/dashboard/billing');
    expect(existsSync('app/(app)/dashboard/billing/page.tsx')).toBe(true);
  });

  it('a teen sees no ledger read and no ledger retry, only that managers read the log', async () => {
    Object.assign(h.app, { role: 'teen' });
    io.auditFault = () => true;
    const tree = await screen();
    expect(text(tree).split(t('privacyCenter.managersOnly'))).toHaveLength(3);
    expect(retries(tree)).toHaveLength(0);
  });
});
