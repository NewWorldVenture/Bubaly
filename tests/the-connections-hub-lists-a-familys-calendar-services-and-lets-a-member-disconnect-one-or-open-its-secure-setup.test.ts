// components/modules/connections-module.tsx — the Connections hub at
// /dashboard/connections (app/(app)/dashboard/connections/page.tsx). It lists
// the connectable calendar services merged with the family's saved
// family_connections rows. A connected service offers "Disconnect" (asks
// first, then deletes the family's row for that provider); one that is not
// connected offers "Open secure setup", which routes to its OAuth page. A
// failed read shows an error with a retry.
//
// The REAL ConnectionsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, the router, app context, toast, confirm,
// the locale provider and the UI primitives (plain host elements).
import { createElement } from 'react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, click, has, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({ pushed: [] as string[] }));
const asked = vi.hoisted(() => ({ questions: [] as { title: string; body?: string }[] }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness confirm, recording the question the user is asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: { title: string; body?: string }) => { asked.questions.push(question); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: (href: string) => { nav.pushed.push(href); }, refresh: () => {}, replace: () => {} }) }));
// As tests/contacts-current-read-state.test.ts does: the shared ErrorState with
// its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { ConnectionsModule } = await import('@/components/modules/connections-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };

const FAMILY_ID = h.app.familyId;
const OTHER_FAMILY = '0f0f0f0f-0000-4000-8000-000000000099';
const GOOGLE_ROW = {
  id: 'conn-google', family_id: FAMILY_ID, provider: 'google_calendar', category: 'calendar', status: 'connected',
  account_label: 'ada@example.com', external_account_id: 'g-1', last_synced_at: null,
};
const OUTLOOK_ROW = {
  id: 'conn-outlook', family_id: FAMILY_ID, provider: 'outlook_calendar', category: 'calendar', status: 'syncing',
  account_label: 'ada@work.example', external_account_id: 'm-1', last_synced_at: null,
};
const OTHER_GOOGLE = { ...GOOGLE_ROW, id: 'conn-other', family_id: OTHER_FAMILY, account_label: 'other@example.com' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  db.seed('family_connections', [GOOGLE_ROW, OUTLOOK_ROW, OTHER_GOOGLE]);
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  nav.pushed = [];
  asked.questions = [];
});
afterEach(() => { vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(ConnectionsModule));
/** The list item that holds a provider's name. */
const card = (tree: ReturnType<typeof screen>, name: string) => {
  const item = nodes(tree).find((node) => node.type === 'li' && text(node).includes(name));
  if (!item) throw new Error(`no card for ${name}`);
  return item;
};
const familyRows = () => db.table('family_connections').filter((row) => row.family_id === FAMILY_ID);

describe('the Connections hub', () => {
  it('shows each calendar service with its status, account and the control its state allows', () => {
    const tree = screen();
    expect(has(tree, t('connections.connections'))).toBe(true);
    expect(text(tree)).toContain('2 services connected across 1 categories.');
    const google = card(tree, 'Google Calendar');
    expect(text(google)).toContain('Connected');
    expect(text(google)).toContain('Account: ada@example.com');
    expect(allByName(google, 'Disconnect', 'button')).toHaveLength(1);
    const apple = card(tree, 'Apple Calendar');
    expect(text(apple)).toContain('Not connected');
    expect(allByName(apple, 'Open secure setup', 'button')).toHaveLength(1);
    expect(allByName(apple, 'Disconnect', 'button')).toHaveLength(0);
    // The other family's Google row never reaches this screen.
    expect(has(tree, 'other@example.com')).toBe(false);
  });

  it('CONTROL-30DC91A16CF2 a failed read shows the could-not-load error, and Try again re-reads and shows the services', async () => {
    h.readErrors.family_connections = 'database unavailable';
    let tree = screen();
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(text(alert)).toContain(t('connectionsModule.couldNotLoadYourConnections'));
    expect(has(tree, 'Google Calendar')).toBe(false);

    const retry = byName(alert, 'Try again', 'button');
    await click(retry);
    expect(h.refreshes).toEqual(['family_connections']);
    tree = screen();
    expect(nodes(tree).some((node) => node.props.role === 'alert')).toBe(false);
    expect(text(card(tree, 'Google Calendar'))).toContain('Account: ada@example.com');
  });

  it('CONTROL-30DC91A16CF2 a retry that fails again keeps the error on screen', async () => {
    h.readErrors.family_connections = 'database unavailable';
    faultOn = (table, calls) => (table === 'family_connections' && calls.some((c) => c.method === 'select') ? fail : null);
    const tree = screen();
    await click(byName(tree, 'Try again', 'button'));
    expect(h.refreshes).toEqual(['family_connections']);
    expect(text(screen())).toContain(t('connectionsModule.couldNotLoadYourConnections'));
  });

  it('CONTROL-D85CAAC0666C Disconnect asks first, then deletes only this family\'s row for that provider and says so', async () => {
    const tree = screen();
    const disconnect = byName(card(tree, 'Google Calendar'), 'Disconnect', 'button');
    await click(disconnect);
    expect(asked.questions).toEqual([{ title: 'Disconnect Google Calendar?', body: t('connections.disconnectBody') }]);
    expect(familyRows().map((row) => row.provider)).toEqual(['outlook_calendar']);
    // The same provider in another family is untouched.
    expect(db.table('family_connections').some((row) => row.id === 'conn-other')).toBe(true);
    expect(h.toasts.success).toEqual(['Google Calendar disconnected']);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-D85CAAC0666C after Disconnect the card shows the service as not connected, with Open secure setup in place of Disconnect', async () => {
    const tree = screen();
    await click(byName(card(tree, 'Google Calendar'), 'Disconnect', 'button'));
    expect(h.toasts.success).toEqual(['Google Calendar disconnected']);
    const after = screen();
    const google = card(after, 'Google Calendar');
    expect(text(google)).toContain('Not connected');
    expect(text(google)).not.toContain('ada@example.com');
    expect(allByName(google, 'Disconnect', 'button')).toHaveLength(0);
    expect(allByName(google, 'Open secure setup', 'button')).toHaveLength(1);
    expect(text(after)).toContain('1 service connected across 1 categories.');
    // Outlook, still connected, keeps its Disconnect.
    expect(allByName(card(after, 'Outlook Calendar'), 'Disconnect', 'button')).toHaveLength(1);
  });

  it('CONTROL-D85CAAC0666C Disconnect on the syncing Outlook card removes Outlook, not Google', async () => {
    const tree = screen();
    expect(text(card(tree, 'Outlook Calendar'))).toContain('Syncing…');
    await click(byName(card(tree, 'Outlook Calendar'), 'Disconnect', 'button'));
    expect(asked.questions.map((q) => q.title)).toEqual(['Disconnect Outlook Calendar?']);
    expect(familyRows().map((row) => row.provider)).toEqual(['google_calendar']);
    expect(h.toasts.success).toEqual(['Outlook Calendar disconnected']);
  });

  it('CONTROL-D85CAAC0666C Disconnect answered No writes nothing', async () => {
    h.confirmAnswer = false;
    const tree = screen();
    await click(byName(card(tree, 'Google Calendar'), 'Disconnect', 'button'));
    expect(asked.questions).toHaveLength(1);
    expect(h.calls.some((call) => call.table === 'family_connections' && call.calls.includes('delete'))).toBe(false);
    expect(familyRows()).toHaveLength(2);
    expect(h.toasts.success).toEqual([]);
    expect(text(card(screen(), 'Google Calendar'))).toContain('Connected');
  });

  it('CONTROL-D85CAAC0666C a failed Disconnect shows the database error and keeps the connection', async () => {
    faultOn = (table, calls) => (table === 'family_connections' && calls.some((c) => c.method === 'delete') ? fail : null);
    const tree = screen();
    await click(byName(card(tree, 'Google Calendar'), 'Disconnect', 'button'));
    expect(h.toasts.error).toEqual([describeDbError(fail)]);
    expect(h.toasts.success).toEqual([]);
    expect(familyRows()).toHaveLength(2);
    expect(text(card(screen(), 'Google Calendar'))).toContain('Connected');
  });

  it('CONTROL-D85CAAC0666C a Disconnect that removes no row says the change was not saved, not that it was disconnected', async () => {
    const tree = screen();
    // The row went away (or RLS hides it from the delete) after the screen read it.
    db.table('family_connections').splice(db.table('family_connections').findIndex((row) => row.id === 'conn-google'), 1);
    await click(byName(card(tree, 'Google Calendar'), 'Disconnect', 'button'));
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-DB04DD9CB130 Open secure setup routes to the provider\'s own secure setup page', async () => {
    const tree = screen();
    const setup = byName(card(tree, 'Apple Calendar'), 'Open secure setup', 'button');
    await click(setup);
    expect(nav.pushed).toEqual(['/dashboard/sync/accounts/apple']);
    expect(h.calls.some((call) => call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'))).toBe(false);
  });

  it('CONTROL-DB04DD9CB130 with nothing connected, each service\'s Open secure setup goes to its own provider', async () => {
    db.table('family_connections').splice(0);
    const tree = screen();
    expect(has(tree, t('connections.nothingConnectedYetLinkASupported'))).toBe(true);
    const setups = allByName(tree, 'Open secure setup', 'button');
    expect(setups).toHaveLength(3);
    await click(byName(card(tree, 'Google Calendar'), 'Open secure setup', 'button'));
    await click(byName(card(tree, 'Outlook Calendar'), 'Open secure setup', 'button'));
    expect(nav.pushed).toEqual(['/dashboard/sync/accounts/google', '/dashboard/sync/accounts/microsoft']);
  });
});
