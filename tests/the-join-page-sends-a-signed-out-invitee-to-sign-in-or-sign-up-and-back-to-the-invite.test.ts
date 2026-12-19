// components/auth/join-invite.tsx — the /join page an invite link opens
// (app/join/page.tsx mounts it). A signed-out visitor gets two ways in, "Sign
// in" and "Create account", each of which must bring them back to THIS invite
// afterwards; an invite that cannot be used says why and offers "Go to
// dashboard". These are links only: nothing is written until the signed-in
// person presses "Accept invitation" (tests/joining-a-family-takes-a-click).
//
// The real JoinInvite, rendered with tests/helpers/module-harness.tsx. Only the
// module boundaries are stood in for: the router and search params, the
// browser Supabase client's auth read, and the two server actions.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({ token: '', push: vi.fn(), refresh: vi.fn() }));
const who = vi.hoisted(() => ({ user: null as { id: string; email: string } | null }));
const actions = vi.hoisted(() => ({ preview: vi.fn(), settle: vi.fn(), rpc: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, refresh: nav.refresh }),
  useSearchParams: () => ({ get: (key: string) => (key === 'token' ? nav.token : null) }),
}));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', () => ({ LoadingBlock: () => null }));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(auth)/actions', () => ({ resolveLandingPathAction: async () => '/home' }));
vi.mock('@/app/join/actions', () => ({ previewInviteAction: actions.preview, settleOtherInvitesAction: actions.settle }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: who.user }, error: null }) },
    rpc: actions.rpc,
  }),
}));

const { JoinInvite } = await import('@/components/auth/join-invite');

const screen = () => render(h.hooks, createElement(JoinInvite));
async function mounted() {
  screen();
  await settle();
  await settle();
  return screen();
}

/** The one link on screen whose accessible name is `name`. */
function link(tree: ReturnType<typeof screen>, name: string): Node {
  const found = allByName(tree, name, 'a');
  expect(found, name).toHaveLength(1);
  return found[0];
}

// A token with characters that must survive two rounds of encoding: once into
// /join?token=…, and again as the value of ?redirect=.
const TOKEN = 'tok a&b=c/d?e';
const BACK_TO_INVITE = `/join?token=${encodeURIComponent(TOKEN)}`;

beforeEach(() => {
  resetHookSlots(h.hooks);
  nav.token = TOKEN;
  nav.push.mockReset();
  nav.refresh.mockReset();
  who.user = null;
  actions.preview.mockReset();
  actions.settle.mockReset();
  actions.rpc.mockReset();
});

describe('a signed-out invitee is sent to sign in or sign up and brought back to the invite', () => {
  it('CONTROL-66BEF504F307 CONTROL-9178B65A9A14 "Sign in" is a named link to the login page that returns to this invite', async () => {
    const tree = await mounted();
    expect(has(tree, 'Sign in or create an account with the email your invite was sent to')).toBe(true);
    // Nothing is previewed or accepted for a visitor who is not signed in.
    expect(actions.preview).not.toHaveBeenCalled();
    expect(actions.rpc).not.toHaveBeenCalled();

    const signIn = link(tree, 'Sign in');
    expect(signIn.props.href).toBe(`/login?redirect=${encodeURIComponent(BACK_TO_INVITE)}`);
    // The login page reads that redirect back out as the original invite path.
    const back = new URL(String(signIn.props.href), 'https://bubaly.invalid').searchParams.get('redirect');
    expect(back).toBe(BACK_TO_INVITE);
    expect(new URL(back!, 'https://bubaly.invalid').searchParams.get('token')).toBe(TOKEN);
    expect(existsSync('app/(auth)/login/page.tsx')).toBe(true);
    expect(text(signIn).trim()).toBe('Sign in');
  });

  it('CONTROL-6B3DFA67B0E9 CONTROL-8FD0D9B86A95 "Create account" is a named link to the signup page that returns to this invite', async () => {
    const tree = await mounted();
    const create = link(tree, 'Create account');
    expect(create.props.href).toBe(`/signup?redirect=${encodeURIComponent(BACK_TO_INVITE)}`);
    const back = new URL(String(create.props.href), 'https://bubaly.invalid').searchParams.get('redirect');
    expect(new URL(back!, 'https://bubaly.invalid').searchParams.get('token')).toBe(TOKEN);
    expect(existsSync('app/(auth)/signup/page.tsx')).toBe(true);
    expect(text(create).trim()).toBe('Create account');
    // The two ways in are different destinations, not one link twice.
    expect(create.props.href).not.toBe(link(tree, 'Sign in').props.href);
  });
});

describe('an invite that cannot be used says why and offers a way to the dashboard', () => {
  it('CONTROL-42F3C6A2F30A CONTROL-DD4A1C5AFFF1 "Go to dashboard" is a named link to the dashboard, under the reason', async () => {
    nav.token = '';
    const tree = await mounted();
    expect(has(tree, 'Invite problem')).toBe(true);
    expect(has(tree, 'This invite link is missing its token.')).toBe(true);
    const dashboard = link(tree, 'Go to dashboard');
    expect(dashboard.props.href).toBe('/dashboard');
    expect(existsSync('app/(app)/dashboard/page.tsx')).toBe(true);
    expect(text(dashboard).trim()).toBe('Go to dashboard');
  });

  it('CONTROL-42F3C6A2F30A the dashboard link is offered under an expired invite too, with its own reason', async () => {
    who.user = { id: 'u-sam', email: 'sam@example.test' };
    actions.preview.mockResolvedValue({ ok: false, reason: 'invalid' });
    const tree = await mounted();
    expect(actions.preview).toHaveBeenCalledWith(TOKEN);
    expect(has(tree, 'This invite is invalid or has expired. Ask whoever invited you to send a new one.')).toBe(true);
    expect(link(tree, 'Go to dashboard').props.href).toBe('/dashboard');
    expect(actions.rpc).not.toHaveBeenCalled();
  });
});

describe('each of these controls is one link, not a button inside a link', () => {
  // A11Y-001: a Link wrapped around a Button put a <button> inside an <a>:
  // invalid HTML, two tab stops for one action, and a button covering its own
  // link. Each control is a single link wearing the button look.
  const one = (tree: ReturnType<typeof screen>, name: string) => {
    const control = link(tree, name);
    expect(nodes(control).filter((node) => node.type === 'button'), name).toHaveLength(0);
    expect(nodes(tree).filter((node) => node.type === 'button'), 'buttons on screen').toHaveLength(0);
    expect(allByName(tree, name), name).toHaveLength(1);
    return String(control.props.className);
  };

  it('CONTROL-9178B65A9A14 CONTROL-8FD0D9B86A95 "Sign in" and "Create account" are single links styled as primary and secondary buttons', async () => {
    const tree = await mounted();
    const signIn = one(tree, 'Sign in');
    expect(signIn).toContain('bg-brand');
    expect(signIn).toContain('w-full');
    const create = one(tree, 'Create account');
    expect(create).toContain('border-border');
    expect(create).toContain('w-full');
  });

  it('CONTROL-DD4A1C5AFFF1 "Go to dashboard" is a single link styled as a secondary button', async () => {
    nav.token = '';
    const tree = await mounted();
    const dashboard = one(tree, 'Go to dashboard');
    expect(dashboard).toContain('border-border');
    expect(dashboard).toContain('mt-6');
  });
});
