// components/appstore/install-button.tsx — the one control on every card of
// the Family App Store (/dashboard/app-store). It is a toggle: "Install" writes
// the household's family_app_installs row, "Installed" removes it again. It
// shows the new state at once, is disabled while the write is in flight, and
// goes back (with the server's sentence in a toast) when the write is refused.
// An app that cannot be installed and is not installed gets a label instead.
//
// The REAL InstallButton, rendered with tests/helpers/module-harness.tsx, and
// the REAL installAppAction / uninstallAppAction behind it, writing to an
// InMemorySupabase. Only module boundaries are replaced: the server's database
// client, its signed-in context, next/cache, the two translators (both the real
// en-US catalogue), the toast provider and React's hooks (slots).
import { readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Check, Loader2, Plus } from 'lucide-react';
import { createInMemorySupabase, withFaults, type FaultCall, type InMemorySupabase } from './helpers/in-memory-supabase';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: true } | { ok: false; error: string };
type Actions = typeof import('@/app/(app)/dashboard/app-store/actions');

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  /** The signed-in member's role, as requireUserContext reports it. */
  role: 'parent',
  /** The real actions, behind the spies the button calls. */
  real: null as unknown as Actions,
  install: vi.fn<(appId: string) => Promise<Result>>(),
  uninstall: vi.fn<(appId: string) => Promise<Result>>(),
  revalidatePath: vi.fn<(path: string) => void>(),
  /** Anything an action let reject out of the transition (React hands it to the error boundary). */
  escaped: [] as unknown[],
}));

// `useTransition` as React runs an async action: pending until the action's
// promise settles. The shared harness's version is never pending, and this
// button is disabled on `pending`.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [running, setRunning] = react.useState(0);
      return [running > 0, (action: () => unknown) => {
        setRunning((n) => n + 1);
        void Promise.resolve().then(action)
          .catch((error: unknown) => { server.escaped.push(error); })
          .finally(() => setRunning((n) => n - 1));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The server side of the two actions.
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => h.db }));
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({
    user: { id: h.app.userId },
    active: { familyId: h.app.familyId, role: server.role, member: { id: 'member-1' } },
  }),
}));
vi.mock('next/cache', () => ({ revalidatePath: server.revalidatePath }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES, translate } = await import('@/lib/i18n/messages');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params) };
});
vi.mock('@/app/(app)/dashboard/app-store/actions', async (original) => {
  server.real = await original<Actions>();
  return { ...server.real, installAppAction: server.install, uninstallAppAction: server.uninstall };
});

const { InstallButton } = await import('@/components/appstore/install-button');

const FAMILY = h.app.familyId;
const OTHER_FAMILY = '0e0e0e0e-0000-4000-8000-000000000002';
const NOTES = 'a0a0a0a0-0000-4000-8000-000000000001';
const BUDGET = 'a0a0a0a0-0000-4000-8000-000000000002';
const SOON = 'a0a0a0a0-0000-4000-8000-000000000003';
const APPS = [
  { id: NOTES, slug: 'notes', name: 'Family Notes', status: 'published' },
  { id: BUDGET, slug: 'budget', name: 'Budget Coach', status: 'beta' },
  { id: SOON, slug: 'soon', name: 'Trip Planner', status: 'coming_soon' },
];
const installRow = (family: string, app: string) => ({ family_id: family, app_id: app, installed_by: 'member-0', enabled: true, created_by: 'user-0' });

let db: InMemorySupabase;
let faultOn: ((table: string, calls: FaultCall[]) => { code?: string; message: string } | null) | null;

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  db.seed('family_apps', structuredClone(APPS));
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.toasts = { success: [], error: [] };
  server.role = 'parent';
  server.escaped = [];
  server.revalidatePath.mockReset();
  server.install.mockReset().mockImplementation(server.real.installAppAction);
  server.uninstall.mockReset().mockImplementation(server.real.uninstallAppAction);
});
// Nothing a press starts may reject out of the transition unseen.
afterEach(() => { expect(server.escaped).toEqual([]); });

type CardProps = { appId: string; installed: boolean; available?: boolean };

/** One card's button, mounted once per test: a second call is the same card re-rendered. */
const card = (props: CardProps) => render(h.hooks, createElement(InstallButton, props));

/**
 * What app/(app)/dashboard/app-store/page.tsx hands a card right now: whether
 * the household has an install row for the app, and whether the app's status
 * lets it be installed.
 */
function fromPage(appId: string): CardProps {
  const app = db.table('family_apps').find((row) => row.id === appId);
  if (!app) throw new Error(`no app ${appId} in the catalogue`);
  const installed = db.table('family_app_installs').some((row) => row.family_id === FAMILY && row.app_id === appId);
  return { appId, installed, available: app.status !== 'coming_soon' };
}

const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const ICONS: unknown[] = [Check, Loader2, Plus];
const icons = (button: Node) => nodes(button.props.children as ReactNode).map((node) => node.type as unknown).filter((type) => ICONS.includes(type));
const installed = (family: string) => db.table('family_app_installs').filter((row) => row.family_id === family).map((row) => row.app_id);

/** A promise the test resolves by hand, to look at the screen mid-flight. */
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

describe('the app store install button', () => {
  it('CONTROL-212E96896D37 the Install button installs this app for the household and then reads Installed', async () => {
    // Reachable: the page draws one of these on every app card, with these props.
    expect(readFileSync('app/(app)/dashboard/app-store/page.tsx', 'utf8'))
      .toContain("<InstallButton appId={app.id} installed={installed} available={app.status !== 'coming_soon'} />");
    db.seed('family_app_installs', [installRow(OTHER_FAMILY, BUDGET)]);

    const before = fromPage(NOTES);
    expect(before).toEqual({ appId: NOTES, installed: false, available: true });
    const tree = card(before);
    const install = byName(tree, 'Install', 'button');
    expect(buttons(tree)).toEqual([install]);
    expect(install.props.type).toBe('button');
    expect(install.props.disabled).toBe(false);
    expect(install.props['aria-busy']).toBe(false);
    expect(install.props['aria-pressed']).toBe(false);
    expect(icons(install)).toEqual([Plus]);

    await click(install);
    expect(server.install).toHaveBeenCalledTimes(1);
    expect(server.install).toHaveBeenCalledWith(NOTES);
    expect(server.uninstall).not.toHaveBeenCalled();
    // Saved: this household's row for this app, by the member who pressed.
    expect(db.table('family_app_installs').filter((row) => row.family_id === FAMILY)).toEqual([
      expect.objectContaining({ family_id: FAMILY, app_id: NOTES, installed_by: 'member-1', enabled: true, created_by: 'user-1' }),
    ]);
    expect(installed(OTHER_FAMILY)).toEqual([BUDGET]);
    expect(server.revalidatePath).toHaveBeenCalledWith('/dashboard/app-store');
    expect(h.toasts).toEqual({ success: ['Installed'], error: [] });

    // The screen, before the page's re-render arrives and after it.
    for (const props of [before, fromPage(NOTES)]) {
      const after = card(props);
      const done = byName(after, 'Installed', 'button');
      expect(buttons(after)).toEqual([done]);
      expect(done.props['aria-pressed']).toBe(true);
      expect(done.props.disabled).toBe(false);
      expect(done.props['aria-busy']).toBe(false);
      expect(icons(done)).toEqual([Check]);
    }
    expect(fromPage(NOTES).installed).toBe(true);
  });

  it('CONTROL-212E96896D37 the Installed button removes the app from this household only and then reads Install', async () => {
    db.seed('family_app_installs', [installRow(FAMILY, NOTES), installRow(FAMILY, BUDGET), installRow(OTHER_FAMILY, NOTES)]);

    const before = fromPage(NOTES);
    expect(before).toEqual({ appId: NOTES, installed: true, available: true });
    const tree = card(before);
    const remove = byName(tree, 'Installed', 'button');
    expect(buttons(tree)).toEqual([remove]);
    expect(remove.props.type).toBe('button');
    expect(remove.props.disabled).toBe(false);
    expect(remove.props['aria-pressed']).toBe(true);
    expect(icons(remove)).toEqual([Check]);

    await click(remove);
    expect(server.uninstall).toHaveBeenCalledTimes(1);
    expect(server.uninstall).toHaveBeenCalledWith(NOTES);
    expect(server.install).not.toHaveBeenCalled();
    // Saved: only this household's row for this app is gone.
    expect(installed(FAMILY)).toEqual([BUDGET]);
    expect(installed(OTHER_FAMILY)).toEqual([NOTES]);
    expect(server.revalidatePath).toHaveBeenCalledWith('/dashboard/app-store');
    expect(h.toasts).toEqual({ success: ['Removed'], error: [] });

    for (const props of [before, fromPage(NOTES)]) {
      const after = card(props);
      const again = byName(after, 'Install', 'button');
      expect(buttons(after)).toEqual([again]);
      expect(again.props['aria-pressed']).toBe(false);
      expect(again.props.disabled).toBe(false);
      expect(icons(again)).toEqual([Plus]);
    }
    expect(fromPage(NOTES).installed).toBe(false);
  });

  it('CONTROL-212E96896D37 the button is disabled and busy while the install is being saved, already reads Installed, and a second press does nothing', async () => {
    const saving = gate();
    server.install.mockImplementation(async (appId) => { await saving.promise; return server.real.installAppAction(appId); });
    const props = fromPage(BUDGET);
    await click(byName(card(props), 'Install', 'button'));

    const during = card(props);
    const busy = byName(during, 'Installed', 'button');
    expect(buttons(during)).toEqual([busy]);
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['aria-busy']).toBe(true);
    expect(busy.props['aria-pressed']).toBe(true);
    expect(icons(busy)).toEqual([Loader2]);
    expect(installed(FAMILY)).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });

    // A press that lands while the first is in flight starts nothing.
    await click(busy);
    expect(server.install).toHaveBeenCalledTimes(1);
    expect(server.uninstall).not.toHaveBeenCalled();

    saving.open();
    await settle();
    const after = card(props);
    const done = byName(after, 'Installed', 'button');
    expect(done.props.disabled).toBe(false);
    expect(done.props['aria-busy']).toBe(false);
    expect(icons(done)).toEqual([Check]);
    expect(installed(FAMILY)).toEqual([BUDGET]);
    expect(server.install).toHaveBeenCalledTimes(1);
    expect(h.toasts).toEqual({ success: ['Installed'], error: [] });
  });

  it('CONTROL-212E96896D37 a refused install puts the button back to Install and shows the server\'s reason', async () => {
    // The page offered the app, and it went back to coming-soon before the press.
    const props = fromPage(NOTES);
    db.table('family_apps').find((row) => row.id === NOTES)!.status = 'coming_soon';

    await click(byName(card(props), 'Install', 'button'));
    expect(server.install).toHaveBeenCalledWith(NOTES);
    expect(h.toasts).toEqual({ success: [], error: ['That app isn\'t available to install yet.'] });
    expect(installed(FAMILY)).toEqual([]);
    expect(server.revalidatePath).not.toHaveBeenCalled();

    const after = card(props);
    const again = byName(after, 'Install', 'button');
    expect(buttons(after)).toEqual([again]);
    expect(again.props['aria-pressed']).toBe(false);
    expect(again.props.disabled).toBe(false);
    expect(again.props['aria-busy']).toBe(false);
    expect(icons(again)).toEqual([Plus]);
  });

  it('CONTROL-212E96896D37 a refused removal puts the button back to Installed and shows the server\'s reason', async () => {
    db.seed('family_app_installs', [installRow(FAMILY, NOTES)]);
    faultOn = (table, calls) => (table === 'family_app_installs' && calls.some((call) => call.method === 'delete')
      ? { code: 'XX000', message: 'database unavailable' } : null);
    const props = fromPage(NOTES);

    await click(byName(card(props), 'Installed', 'button'));
    expect(server.uninstall).toHaveBeenCalledWith(NOTES);
    const answer = await (server.uninstall.mock.results[0].value as Promise<Result>);
    expect(answer).toEqual({ ok: false, error: 'Something went wrong. Please try again.' });
    expect(h.toasts).toEqual({ success: [], error: ['Something went wrong. Please try again.'] });
    // Still installed, and the card says so.
    expect(installed(FAMILY)).toEqual([NOTES]);
    expect(server.revalidatePath).not.toHaveBeenCalled();

    const after = card(props);
    const still = byName(after, 'Installed', 'button');
    expect(buttons(after)).toEqual([still]);
    expect(still.props['aria-pressed']).toBe(true);
    expect(still.props.disabled).toBe(false);
    expect(icons(still)).toEqual([Check]);
  });

  it('CONTROL-212E96896D37 an app that cannot be installed and is not installed shows Unavailable and nothing to press', () => {
    const props = fromPage(SOON);
    expect(props).toEqual({ appId: SOON, installed: false, available: false });
    const tree = card(props);
    expect(buttons(tree)).toEqual([]);
    expect(nodes(tree).filter((node) => typeof node.props.onClick === 'function')).toEqual([]);
    expect(text(tree)).toBe('Unavailable');
  });

  it('CONTROL-212E96896D37 an installed app that is no longer available keeps its button, and removing it leaves Unavailable', async () => {
    db.seed('family_app_installs', [installRow(FAMILY, SOON)]);
    const before = fromPage(SOON);
    expect(before).toEqual({ appId: SOON, installed: true, available: false });
    const tree = card(before);
    const remove = byName(tree, 'Installed', 'button');
    expect(buttons(tree)).toEqual([remove]);
    expect(text(tree)).not.toContain('Unavailable');

    await click(remove);
    expect(server.uninstall).toHaveBeenCalledWith(SOON);
    expect(installed(FAMILY)).toEqual([]);
    expect(h.toasts).toEqual({ success: ['Removed'], error: [] });

    for (const props of [before, fromPage(SOON)]) {
      const after = card(props);
      expect(buttons(after)).toEqual([]);
      expect(text(after)).toBe('Unavailable');
    }
  });
});
