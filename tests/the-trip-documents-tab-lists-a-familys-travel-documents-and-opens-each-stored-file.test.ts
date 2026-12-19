// components/vacations/trip-documents.tsx — the trip's Documents tab. It lists
// the family's travel documents (passports, visas, tickets) through the shared
// TripCrudSection, names each one's kind, owner, number and expiry, flags one
// that expires within six months, and offers an "Open file" link to the file
// the family stored for it.
//
// The REAL TripDocuments (and the real TripCrudSection under it), rendered
// with tests/helpers/module-harness.tsx against an InMemorySupabase. Only
// module boundaries are replaced: the realtime hook, the Supabase client, app
// context, toast, the locale provider and the UI primitives.
import type { ReactNode } from 'react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => ({ ...(await import('./helpers/module-harness')).ui, LoadingBlock: () => null }));

const { TripDocuments } = await import('@/components/vacations/trip-documents');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const TABLE = 'vacation_documents';
const OPEN_FILE = t('tripDocuments.openFile');

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };

const doc = (over: Record<string, unknown>) => ({
  family_id: FAMILY, vacation_id: 'trip-1', kind: 'other', member_id: null, number: null, file_url: null,
  issued_on: null, expires_on: null, notes: null, created_by: 'user-1', ...over,
});

let db: ReturnType<typeof createInMemorySupabase>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-26T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'America/New_York';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const draw = (): ReactNode => render(h.hooks, createElement(TripDocuments, { vacationId: 'trip-1' }));
const items = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'li');
const openFileLinks = (tree: ReactNode): Node[] => allByName(tree, OPEN_FILE, 'a');

describe('the trip documents tab', () => {
  it('opens a document\'s stored file from its Open file link, in a new tab with no opener', () => {
    db.seed(TABLE, [
      doc({ id: 'doc-visa', title: 'Visa for Ben', kind: 'visa', member_id: 'member-2' }),
      doc({
        id: 'doc-passport', title: 'Ada passport', kind: 'passport', member_id: 'member-1', number: 'X1234567',
        file_url: 'https://files.example.com/ada-passport.pdf', expires_on: '2027-01-15',
      }),
    ]);

    const tree = draw();
    expect(has(tree, t('tripDocuments.travelDocuments'))).toBe(true);
    const [first, second] = items(tree);
    // Listed by title: Ada's passport, then Ben's visa.
    expect(text(first)).toContain('Ada passport');
    expect(text(second)).toContain('Visa for Ben');

    // The passport's file is one link away, named for what it does.
    const links = openFileLinks(tree);
    expect(links).toHaveLength(1);
    const [link] = links;
    expect(nodes(first)).toContain(link);
    expect(text(link)).toBe(OPEN_FILE);
    expect(link.props.href).toBe('https://files.example.com/ada-passport.pdf');
    expect(link.props.target).toBe('_blank');
    expect(String(link.props.rel).split(' ')).toEqual(expect.arrayContaining(['noopener', 'noreferrer']));

    // The row around it names the document; the visa with no file offers no link.
    expect(text(first)).toContain('Passport · Ada · #X1234567 · Expires');
    expect(text(first)).toContain(t('tripDocuments.expiring'));
    expect(nodes(second).some((n) => n.type === 'a')).toBe(false);
    expect(text(second)).toContain('Visa · Ben');
    expect(text(second)).not.toContain(t('tripDocuments.expiring'));
  });

  it('shows a stored file link that is not a web address as plain text, not as a dead Open file link', () => {
    db.seed(TABLE, [
      doc({ id: 'doc-ticket', title: 'Ferry ticket', kind: 'ticket', file_url: 'drive.example.com/ferry.pdf' }),
      doc({ id: 'doc-insurance', title: 'Insurance card', kind: 'insurance', file_url: 'javascript:alert(1)' }),
    ]);

    const tree = draw();
    const [ticket, insurance] = items(tree);
    expect(text(ticket)).toContain('Ferry ticket');
    expect(text(insurance)).toContain('Insurance card');
    // No anchor at all: an <a> without an href is a link that opens nothing.
    expect(openFileLinks(tree)).toHaveLength(0);
    expect(nodes(tree).filter((n) => n.type === 'a')).toHaveLength(0);
    // What the family typed is still on screen, inert.
    expect(text(ticket)).toContain('drive.example.com/ferry.pdf');
    expect(text(insurance)).toContain('javascript:alert(1)');
  });

  it('shows the empty state and no Open file link when the trip has no documents', () => {
    const tree = draw();
    expect(has(tree, t('tripDocuments.noDocumentsYet'))).toBe(true);
    expect(openFileLinks(tree)).toHaveLength(0);
  });
});
