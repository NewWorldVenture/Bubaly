// components/modules/announcements-module.tsx — the family announcements board.
// Everyone reads the list (pinned first, newest next) and is marked as having
// read it; a parent posts a new announcement from a dialog, pins or unpins one,
// and removes one after a confirm. Every control is driven here the way a user
// would: click, type, tick, submit; and the outcome is read back from the
// database, the screen and the toasts.
//
// The REAL AnnouncementsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the realtime
// hook, the Supabase client, app context, toast, confirm, the locale provider
// and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { AnnouncementsModule } = await import('@/components/modules/announcements-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };
const base = { family_id: FAMILY, author_id: 'user-1', author_member_id: 'member-1', body: null, is_pinned: false };
const PICNIC = { ...base, id: 'ann-1', title: 'Picnic Saturday', created_at: '2026-10-08T10:00:00Z' };
const DENTIST = { ...base, id: 'ann-2', title: 'Dentist moved', created_at: '2026-10-09T10:00:00Z' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(AnnouncementsModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const byTitle = (tree: ReactNode, title: string) => nodes(tree).filter((node) => node.type === 'button' && node.props.title === title);

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}

/** The checkbox the "Pin to top" label wraps: clicking the words ticks the box. */
function pinToTop(tree: ReactNode): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && text(node).trim() === t('announcements.pinToTop'));
  if (!wrapper) throw new Error('no Pin to top label');
  const box = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input');
  if (!box) throw new Error('the Pin to top label wraps no input');
  return box;
}

const rows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li');
const rowTitles = (tree: ReactNode) => rows(tree).map((li) => text(nodes(li).find((node) => node.type === 'p')));
function rowOf(tree: ReactNode, title: string): Node {
  const row = rows(tree).find((li) => rowTitles(li)[0] === title || text(nodes(li).find((node) => node.type === 'p')) === title);
  if (!row) throw new Error(`no row for ${title}`);
  return row;
}

async function openComposer(): Promise<ReactNode> {
  await click(byName(screen(), /New$/, 'button'));
  return screen();
}

/** Press the form's own submit button, as Enter or a click on Post does. */
async function pressPost(tree: ReactNode): Promise<void> {
  const f = form(tree);
  const post = nodes(f.props.children as ReactNode).find((node) => node.type === 'button' && node.props.type === 'submit');
  if (!post) throw new Error('the form has no submit button');
  await (f.props.onSubmit as (event: unknown) => unknown)({ preventDefault() {}, currentTarget: {} });
  await settle();
}

describe('the announcements board', () => {
  it('CONTROL-54EE0FB83BBA the New button opens the compose dialog for a parent and is not offered to a child', async () => {
    db.seed('family_announcements', [PICNIC]);
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    const newButton = byName(tree, /New$/, 'button');
    expect(newButton.props.type).toBe('button');

    await click(newButton);
    const open = screen();
    expect(dialogs(open).map((d) => d.props['aria-label'])).toEqual([t('announcements.newAnnouncement')]);
    expect(field(open, t('announcements.title')).props.value).toBe('');

    resetHookSlots(h.hooks);
    Object.assign(h.app, { role: 'child' });
    h.app.selfMember = BEN;
    const child = screen();
    expect(has(child, 'Picnic Saturday')).toBe(true);
    expect(allByName(child, /New$/, 'button')).toHaveLength(0);
    expect(byTitle(child, t('dialogTitle.pin'))).toHaveLength(0);
    expect(byTitle(child, t('announcements.delete'))).toHaveLength(0);
  });

  it('CONTROL-848200E2315A a failed read shows the error with a retry that re-reads announcements and read receipts', async () => {
    db.seed('family_announcements', [PICNIC]);
    h.readErrors = { announcement_reads: 'network down' };
    const broken = screen();
    const alert = nodes(broken).find((node) => node.props.role === 'alert');
    expect(text(alert)).toContain(t('announcementsModule.couldNotLoadAnnouncementsRefresh'));
    expect(has(broken, 'Picnic Saturday')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    // The retry re-reads both lists (the board then re-reads the receipts it marks).
    expect(h.refreshes.slice(0, 2)).toEqual(['family_announcements', 'announcement_reads']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, 'Picnic Saturday')).toBe(true);
  });

  it('CONTROL-D0EFA36AB737 the pin button pins an unpinned announcement and unpins a pinned one, and reports a failed or refused change', async () => {
    db.seed('family_announcements', [PICNIC, { ...DENTIST, is_pinned: true }]);
    const tree = screen();
    // One per row, named by what it does to that row.
    const [pin] = byTitle(tree, t('dialogTitle.pin'));
    const [unpin] = byTitle(tree, t('dialogTitle.unpin'));
    expect(pin).toBeTruthy();
    expect(unpin).toBeTruthy();

    await click(pin);
    expect(db.table('family_announcements').find((r) => r.id === 'ann-1')?.is_pinned).toBe(true);
    // The screen shows it: Picnic now offers Unpin (family_announcements has no realtime event to do this).
    expect(byTitle(rowOf(screen(), 'Picnic Saturday'), t('dialogTitle.unpin'))).toHaveLength(1);
    await click(byTitle(rowOf(screen(), 'Dentist moved'), t('dialogTitle.unpin'))[0]);
    expect(db.table('family_announcements').find((r) => r.id === 'ann-2')?.is_pinned).toBe(false);
    // Pinned first: Picnic now leads, and Dentist offers Pin again.
    expect(rowTitles(screen())).toEqual(['Picnic Saturday', 'Dentist moved']);
    expect(byTitle(rowOf(screen(), 'Dentist moved'), t('dialogTitle.pin'))).toHaveLength(1);
    expect(h.toasts.error).toEqual([]);

    faultOn = (table, calls) => (table === 'family_announcements' && calls.some((c) => c.method === 'update') ? fail : null);
    await click(byTitle(screen(), t('dialogTitle.pin'))[0]);
    expect(h.toasts.error).toEqual([failed]);
    faultOn = null;

    db.replace('family_announcements', []);
    await click(byTitle(screen(), t('dialogTitle.pin'))[0]);
    expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
  });

  it('CONTROL-F1747A905880 the delete button asks first, keeps the announcement on a decline and removes it on a confirm', async () => {
    db.seed('family_announcements', [PICNIC, DENTIST]);
    const label = t('announcements.delete');

    h.confirmAnswer = false;
    const picnicDelete = () => {
      const rows = nodes(screen()).filter((node) => node.type === 'li');
      const row = rows.find((li) => text(li).includes('Picnic Saturday'));
      if (!row) throw new Error('no Picnic row');
      return byTitle(row, label)[0];
    };
    await click(picnicDelete());
    expect(db.table('family_announcements')).toHaveLength(2);
    expect(writes('family_announcements')).toHaveLength(0);

    h.confirmAnswer = true;
    await click(picnicDelete());
    expect(db.table('family_announcements').map((r) => r.id)).toEqual(['ann-2']);
    expect(h.toasts.success).toEqual([t('announcementsModule.announcementRemoved')]);
    // Gone from the screen too, not only from the database.
    expect(rowTitles(screen())).toEqual(['Dentist moved']);

    faultOn = (table, calls) => (table === 'family_announcements' && calls.some((c) => c.method === 'delete') ? fail : null);
    await click(byTitle(screen(), label)[0]);
    expect(h.toasts.error).toEqual([failed]);
    expect(db.table('family_announcements')).toHaveLength(1);
  });

  it('opening the board marks what the viewer sees as read and counts that read on screen', async () => {
    db.seed('family_announcements', [PICNIC]);
    db.seed('announcement_reads', [{ id: 'read-ben', family_id: FAMILY, announcement_id: 'ann-1', member_id: 'member-2' }]);
    screen();
    await settle();
    expect(db.table('announcement_reads').map((r) => r.member_id).sort()).toEqual(['member-1', 'member-2']);
    const tree = screen();
    expect(text(rowOf(tree, 'Picnic Saturday'))).toContain('2/2 read');
    // Once read, it is not written again.
    const upserts = h.calls.filter((call) => call.table === 'announcement_reads' && call.calls.includes('upsert')).length;
    screen();
    await settle();
    expect(h.calls.filter((call) => call.table === 'announcement_reads' && call.calls.includes('upsert'))).toHaveLength(upserts);
  });

  describe('the compose dialog', () => {
    it('CONTROL-931FBE8E7D9B the dialog closes from its own close control without posting', async () => {
      const open = await openComposer();
      const [dialog] = dialogs(open);
      expect(dialog.props['aria-label']).toBe(t('announcements.newAnnouncement'));
      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('family_announcements')).toHaveLength(0);
    });

    it('CONTROL-8CAA72E13206 submitting the form posts the announcement for the family, toasts, and closes and clears the dialog', async () => {
      let open: ReactNode = await openComposer();
      change(field(open, t('announcements.title')), '  School closed Monday  ');
      open = screen();
      change(field(open, t('announcements.details')), '  Snow day.  ');
      open = screen();
      (pinToTop(open).props.onChange as (e: unknown) => void)({ target: { checked: true } });
      await pressPost(screen());

      expect(db.table('family_announcements')).toEqual([expect.objectContaining({
        family_id: FAMILY, author_id: 'user-1', author_member_id: 'member-1',
        title: 'School closed Monday', body: 'Snow day.', is_pinned: true,
      })]);
      expect(h.toasts.success).toEqual([t('announcementsModule.announcementPosted')]);
      expect(dialogs(screen())).toHaveLength(0);
      // The posted announcement is on the board.
      expect(rowTitles(screen())).toEqual(['School closed Monday']);

      // Reopened, the draft is gone.
      const again = await openComposer();
      expect(field(again, t('announcements.title')).props.value).toBe('');
      expect(field(again, t('announcements.details')).props.value).toBe('');
      expect(pinToTop(again).props.checked).toBe(false);

      // A failed post keeps the dialog and the draft, and says why.
      change(field(again, t('announcements.title')), 'Second try');
      faultOn = (table, calls) => (table === 'family_announcements' && calls.some((c) => c.method === 'insert') ? fail : null);
      await pressPost(screen());
      expect(h.toasts.error).toEqual([failed]);
      const kept = screen();
      expect(dialogs(kept)).toHaveLength(1);
      expect(field(kept, t('announcements.title')).props.value).toBe('Second try');
      expect(db.table('family_announcements')).toHaveLength(1);
    });

    it('CONTROL-31F8357AE2B1 the Title field is required, and a blank or spaces-only title posts nothing', async () => {
      const open = await openComposer();
      const title = field(open, t('announcements.title'));
      expect(title.type).toBe('input');
      expect(title.props.required).toBe(true);
      expect(title.props.placeholder).toBe(t('announcements.eGEarlyDismissalFriday'));

      change(title, '   ');
      await pressPost(screen());
      expect(writes('family_announcements')).toHaveLength(0);
      expect(dialogs(screen())).toHaveLength(1);

      change(field(screen(), t('announcements.title')), 'Bake sale');
      expect(field(screen(), t('announcements.title')).props.value).toBe('Bake sale');
      await pressPost(screen());
      expect(db.table('family_announcements').map((r) => r.title)).toEqual(['Bake sale']);
      // No details typed: stored as null, not an empty string.
      expect(db.table('family_announcements')[0].body).toBeNull();
    });

    it('CONTROL-185CD584BDA6 the Details field carries a multi-line body into the post', async () => {
      const open = await openComposer();
      const details = field(open, t('announcements.details'));
      expect(details.type).toBe('textarea');
      expect(details.props.required).toBeUndefined();
      change(field(open, t('announcements.title')), 'Trip');
      change(details, 'Bring boots.\nLeave at 8.');
      expect(field(screen(), t('announcements.details')).props.value).toBe('Bring boots.\nLeave at 8.');
      await pressPost(screen());
      expect(db.table('family_announcements')[0]).toMatchObject({ title: 'Trip', body: 'Bring boots.\nLeave at 8.', is_pinned: false });
    });

    it('CONTROL-6ED4C042A613 CONTROL-2791357196C6 the Pin to top label wraps the checkbox that posts the announcement pinned', async () => {
      const open = await openComposer();
      const box = pinToTop(open);
      expect(box.props.type).toBe('checkbox');
      expect(box.props.checked).toBe(false);
      (box.props.onChange as (e: unknown) => void)({ target: { checked: true } });
      expect(pinToTop(screen()).props.checked).toBe(true);
      change(field(screen(), t('announcements.title')), 'Fire drill');
      await pressPost(screen());
      expect(db.table('family_announcements')[0]).toMatchObject({ title: 'Fire drill', is_pinned: true });
    });

    it('CONTROL-1D2B225883B4 Cancel is a plain button that closes the dialog without posting', async () => {
      const open = await openComposer();
      change(field(open, t('announcements.title')), 'Draft');
      const cancel = byName(screen(), t('announcements.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('family_announcements')).toHaveLength(0);
    });

    it('CONTROL-D2509007358F Post is the form\'s submit button, shows a pending state while posting, and is released after', async () => {
      const open = await openComposer();
      change(field(open, t('announcements.title')), 'Movie night');
      const f = form(screen());
      const post = nodes(f.props.children as ReactNode).find((node) => node.type === 'button' && text(node).includes(t('announcements.post')));
      expect(post?.props.type).toBe('submit');
      expect(post?.props.disabled).toBe(false);

      const running = (f.props.onSubmit as (event: unknown) => Promise<unknown>)({ preventDefault() {}, currentTarget: {} });
      const busy = nodes(form(screen()).props.children as ReactNode).find((node) => node.type === 'button' && node.props.type === 'submit');
      expect(busy?.props.disabled).toBe(true);
      expect(busy?.props['data-loading']).toBe(true);
      await running;
      await settle();

      expect(db.table('family_announcements').map((r) => r.title)).toEqual(['Movie night']);
      const reopened = await openComposer();
      const released = nodes(form(reopened).props.children as ReactNode).find((node) => node.type === 'button' && node.props.type === 'submit');
      expect(released?.props.disabled).toBe(false);
    });
  });
});
