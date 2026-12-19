// components/marketplace/save-button.tsx — the ♥ on a marketplace listing. It
// is a toggle with no text of its own: unpressed it is named "Save this
// listing" and writes the member's marketplace_saves row, pressed it is named
// "Remove from saved" and deletes that row again. It shows the new state at
// once, is disabled while the write is in flight, and goes back (with the
// server's sentence in a toast) when the write is refused.
//
// The page is the heart's other source: every save re-renders the page's
// hearts with what the member has saved now, and a heart takes that answer
// over its own. The action flips whatever the server holds, so a heart that is
// behind the server (drawn before the listing was saved in another tab) gets
// the opposite of what it asked for, and asks once more. A call that never
// arrives puts the heart back and says so; a session that has ended is left to
// Next's redirect to sign in.
//
// The REAL SaveButton, rendered with tests/helpers/module-harness.tsx, and the
// REAL toggleSaveAction behind it, writing to an InMemorySupabase. Only module
// boundaries are replaced: the server's database client, its signed-in
// context, next/cache, the two translators (both a real catalogue, en-US
// unless a test picks another), the toast provider and React's hooks (slots).
import { readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Heart } from 'lucide-react';
import { redirect } from 'next/navigation';
import type { LocaleCode } from '@/lib/i18n/locales';
import { createInMemorySupabase, withFaults, type FaultCall, type InMemorySupabase } from './helpers/in-memory-supabase';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

type Actions = typeof import('@/app/(app)/marketplace/actions');
type Answer = Awaited<ReturnType<Actions['toggleSaveAction']>>;

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  /** The member's language, for the heart's translator and the server's. */
  locale: 'en-US' as LocaleCode,
  /** The real actions, behind the spy the heart calls. */
  real: null as unknown as Actions,
  toggle: vi.fn<(listingId: string) => Promise<Answer>>(),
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
// The real catalogue of the member's language, with production's lookup: a key
// the catalogue lacks renders as the key.
vi.mock('@/components/i18n/locale-provider', async () => {
  const { getMessages, translate } = await import('@/lib/i18n/messages');
  return {
    ...(await import('./helpers/module-harness')).localeProviderModule(h),
    useTranslations: () => (key: string, params?: Record<string, string | number>) => translate(getMessages(server.locale), key, params),
  };
});
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The server side of the action.
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => h.db, createServiceClient: () => h.db }));
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({
    user: { id: h.app.userId },
    active: { familyId: h.app.familyId, role: 'teen', member: { id: 'member-1' } },
  }),
}));
vi.mock('next/cache', () => ({ revalidatePath: server.revalidatePath }));
vi.mock('@/lib/i18n/server', async () => {
  const { getMessages, translate } = await import('@/lib/i18n/messages');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(getMessages(server.locale), key, params) };
});
vi.mock('@/app/(app)/marketplace/actions', async (original) => {
  server.real = await original<Actions>();
  return { ...server.real, toggleSaveAction: server.toggle };
});

const { SaveButton } = await import('@/components/marketplace/save-button');

const FAMILY = h.app.familyId;
const OTHER_FAMILY = '0e0e0e0e-0000-4000-8000-000000000002';
const ME = 'member-1';
const SIBLING = 'member-2';
const BIKE = 'b1b1b1b1-0000-4000-8000-000000000001';
const DESK = 'b1b1b1b1-0000-4000-8000-000000000002';
const saveRow = (family: string, member: string, listing: string) => ({ family_id: family, member_id: member, listing_id: listing });

let db: InMemorySupabase;
let faultOn: ((table: string, calls: FaultCall[]) => { code?: string; message: string } | null) | null;

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.toasts = { success: [], error: [] };
  server.locale = 'en-US';
  server.escaped = [];
  server.revalidatePath.mockReset();
  server.toggle.mockReset().mockImplementation(server.real.toggleSaveAction);
});
// Nothing a press starts may reject out of the transition unseen.
afterEach(() => { vi.restoreAllMocks(); expect(server.escaped).toEqual([]); });

type HeartProps = { listingId: string; saved: boolean; className?: string };

/** One listing's heart, mounted once per test: a second call is the same heart re-rendered. */
const heartOf = (props: HeartProps) => render(h.hooks, createElement(SaveButton, props));

/** The listings this member has saved, as the database holds them now. */
const mine = () => db.table('marketplace_saves')
  .filter((row) => row.family_id === FAMILY && row.member_id === ME).map((row) => row.listing_id);
/** Every other save: a sibling's, another household's. */
const everyoneElses = () => structuredClone(db.table('marketplace_saves').filter((row) => row.family_id !== FAMILY || row.member_id !== ME));

/**
 * What a marketplace page hands a listing's heart right now: whether this
 * member has a marketplace_saves row for the listing (`savedIds.has(l.id)`).
 */
const fromPage = (listingId: string): HeartProps => ({ listingId, saved: mine().includes(listingId) });

const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
/** Whether the button's one icon, the heart, is drawn filled. */
function filled(button: Node): boolean {
  const icons = nodes(button.props.children as ReactNode).filter((node) => (node.type as unknown) === Heart);
  expect(icons).toHaveLength(1);
  return String(icons[0].props.className).split(' ').includes('fill-current');
}
const classes = (button: Node) => String(button.props.className).split(' ');

/** A promise the test resolves by hand, to look at the screen mid-flight. */
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

describe('the marketplace heart', () => {
  it('CONTROL-1B40CF2DB6F4 the empty heart is named "Save this listing", and pressing it saves the listing for the member who pressed and then reads "Remove from saved"', async () => {
    // Reachable: five marketplace pages draw one per listing, with these props.
    expect(readFileSync('app/(app)/marketplace/page.tsx', 'utf8')).toContain('<SaveButton listingId={l.id} saved={selfSaved.has(l.id)} />');
    expect(readFileSync('app/(app)/marketplace/alerts/page.tsx', 'utf8')).toContain('<SaveButton listingId={l.id} saved={savedIds.has(l.id)} />');
    expect(readFileSync('app/(app)/marketplace/following/page.tsx', 'utf8')).toContain('<SaveButton listingId={l.id} saved={savedIds.has(l.id)} />');
    expect(readFileSync('app/(app)/marketplace/item/[id]/page.tsx', 'utf8')).toContain('<SaveButton listingId={listing.id} saved={alreadySaved}');
    expect(readFileSync('app/(app)/marketplace/saved/page.tsx', 'utf8')).toContain('<SaveButton listingId={l.id} saved />');
    db.seed('marketplace_saves', [saveRow(FAMILY, ME, DESK), saveRow(FAMILY, SIBLING, BIKE), saveRow(OTHER_FAMILY, 'member-9', BIKE)]);
    const others = everyoneElses();

    const before = fromPage(BIKE);
    expect(before).toEqual({ listingId: BIKE, saved: false });
    const tree = heartOf(before);
    const heart = byName(tree, 'Save this listing', 'button');
    expect(buttons(tree)).toEqual([heart]);
    expect(heart.props.type).toBe('button');
    expect(heart.props['aria-pressed']).toBe(false);
    expect(heart.props.disabled).toBe(false);
    expect(heart.props['aria-busy']).toBe(false);
    expect(filled(heart)).toBe(false);
    // The name is all a screen reader gets: the button has no text.
    expect(text(heart)).toBe('');

    await click(heart);
    expect(server.toggle).toHaveBeenCalledTimes(1);
    expect(server.toggle).toHaveBeenCalledWith(BIKE);
    expect(await server.toggle.mock.results[0].value).toEqual({ ok: true, saved: true });
    // Saved: this member's row for this listing, in their household.
    expect(mine()).toEqual([DESK, BIKE]);
    expect(db.table('marketplace_saves').filter((row) => row.listing_id === BIKE && row.member_id === ME))
      .toEqual([expect.objectContaining({ family_id: FAMILY, member_id: ME, listing_id: BIKE })]);
    expect(everyoneElses()).toEqual(others);
    expect(server.revalidatePath).toHaveBeenCalledWith('/marketplace');
    expect(h.toasts).toEqual({ success: [], error: [] });

    // The screen, before the page's re-render arrives and after it.
    expect(fromPage(BIKE).saved).toBe(true);
    for (const props of [before, fromPage(BIKE)]) {
      const after = heartOf(props);
      const pressed = byName(after, 'Remove from saved', 'button');
      expect(buttons(after)).toEqual([pressed]);
      expect(pressed.props['aria-pressed']).toBe(true);
      expect(pressed.props.disabled).toBe(false);
      expect(pressed.props['aria-busy']).toBe(false);
      expect(filled(pressed)).toBe(true);
    }
  });

  it('CONTROL-1B40CF2DB6F4 the filled heart is named "Remove from saved", and pressing it removes only this member\'s save of this listing and then reads "Save this listing"', async () => {
    db.seed('marketplace_saves', [
      saveRow(FAMILY, ME, BIKE), saveRow(FAMILY, ME, DESK), saveRow(FAMILY, SIBLING, BIKE), saveRow(OTHER_FAMILY, 'member-9', BIKE),
    ]);
    const others = everyoneElses();

    const before = fromPage(BIKE);
    expect(before).toEqual({ listingId: BIKE, saved: true });
    const tree = heartOf(before);
    const heart = byName(tree, 'Remove from saved', 'button');
    expect(buttons(tree)).toEqual([heart]);
    expect(heart.props.type).toBe('button');
    expect(heart.props['aria-pressed']).toBe(true);
    expect(heart.props.disabled).toBe(false);
    expect(filled(heart)).toBe(true);

    await click(heart);
    expect(server.toggle).toHaveBeenCalledTimes(1);
    expect(server.toggle).toHaveBeenCalledWith(BIKE);
    expect(await server.toggle.mock.results[0].value).toEqual({ ok: true, saved: false });
    // Saved: only this member's row for this listing is gone.
    expect(mine()).toEqual([DESK]);
    expect(everyoneElses()).toEqual(others);
    expect(server.revalidatePath).toHaveBeenCalledWith('/marketplace');
    expect(h.toasts).toEqual({ success: [], error: [] });

    expect(fromPage(BIKE).saved).toBe(false);
    for (const props of [before, fromPage(BIKE)]) {
      const after = heartOf(props);
      const empty = byName(after, 'Save this listing', 'button');
      expect(buttons(after)).toEqual([empty]);
      expect(empty.props['aria-pressed']).toBe(false);
      expect(empty.props.disabled).toBe(false);
      expect(filled(empty)).toBe(false);
    }
  });

  it('CONTROL-1B40CF2DB6F4 the heart is disabled and busy while the save is on its way, already shows saved, and a second press starts nothing', async () => {
    const saving = gate();
    server.toggle.mockImplementation(async (listingId) => { await saving.promise; return server.real.toggleSaveAction(listingId); });
    const props = fromPage(DESK);
    await click(byName(heartOf(props), 'Save this listing', 'button'));

    const during = heartOf(props);
    const busy = byName(during, 'Remove from saved', 'button');
    expect(buttons(during)).toEqual([busy]);
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['aria-busy']).toBe(true);
    expect(busy.props['aria-pressed']).toBe(true);
    expect(filled(busy)).toBe(true);
    expect(classes(busy)).toContain('disabled:opacity-60');
    expect(mine()).toEqual([]);

    // A press that lands while the first is in flight starts nothing.
    await click(busy);
    expect(server.toggle).toHaveBeenCalledTimes(1);

    saving.open();
    await settle();
    const after = heartOf(props);
    const done = byName(after, 'Remove from saved', 'button');
    expect(done.props.disabled).toBe(false);
    expect(done.props['aria-busy']).toBe(false);
    expect(filled(done)).toBe(true);
    expect(mine()).toEqual([DESK]);
    expect(server.toggle).toHaveBeenCalledTimes(1);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-1B40CF2DB6F4 a save the database refuses puts the heart back to empty and shows the server\'s reason', async () => {
    // 0462's restrictive insert policy: a listing this household cannot see.
    faultOn = (table, calls) => (table === 'marketplace_saves' && calls.some((call) => call.method === 'insert')
      ? { code: '42501', message: 'new row violates row-level security policy for table "marketplace_saves"' } : null);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const props = fromPage(BIKE);

    await click(byName(heartOf(props), 'Save this listing', 'button'));
    expect(server.toggle).toHaveBeenCalledWith(BIKE);
    const answer = await server.toggle.mock.results[0].value;
    const reason = 'You don\'t have permission to do that. Ask a family admin if you think this is a mistake.';
    expect(answer).toEqual({ ok: false, error: reason });
    expect(h.toasts).toEqual({ success: [], error: [reason] });
    expect(logged).toHaveBeenCalled();
    expect(mine()).toEqual([]);
    expect(server.revalidatePath).not.toHaveBeenCalled();

    const after = heartOf(props);
    const empty = byName(after, 'Save this listing', 'button');
    expect(buttons(after)).toEqual([empty]);
    expect(empty.props['aria-pressed']).toBe(false);
    expect(empty.props.disabled).toBe(false);
    expect(empty.props['aria-busy']).toBe(false);
    expect(filled(empty)).toBe(false);
  });

  it('CONTROL-1B40CF2DB6F4 a removal that fails puts the heart back to filled and shows the server\'s reason', async () => {
    db.seed('marketplace_saves', [saveRow(FAMILY, ME, BIKE)]);
    faultOn = (table, calls) => (table === 'marketplace_saves' && calls.some((call) => call.method === 'delete')
      ? { code: 'XX000', message: 'database unavailable' } : null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const props = fromPage(BIKE);

    await click(byName(heartOf(props), 'Remove from saved', 'button'));
    expect(server.toggle).toHaveBeenCalledWith(BIKE);
    const answer = await server.toggle.mock.results[0].value;
    expect(answer).toEqual({ ok: false, error: 'Could not remove the saved listing.' });
    expect(h.toasts).toEqual({ success: [], error: ['Could not remove the saved listing.'] });
    // Still saved, and the heart says so.
    expect(mine()).toEqual([BIKE]);
    expect(server.revalidatePath).not.toHaveBeenCalled();

    const after = heartOf(props);
    const still = byName(after, 'Remove from saved', 'button');
    expect(buttons(after)).toEqual([still]);
    expect(still.props['aria-pressed']).toBe(true);
    expect(still.props.disabled).toBe(false);
    expect(filled(still)).toBe(true);
  });

  it('CONTROL-1B40CF2DB6F4 after a failed save the heart can be pressed again, and that press saves', async () => {
    let refuse = true;
    faultOn = (table, calls) => (refuse && table === 'marketplace_saves' && calls.some((call) => call.method === 'insert')
      ? { code: 'XX000', message: 'database unavailable' } : null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const props = fromPage(DESK);

    await click(byName(heartOf(props), 'Save this listing', 'button'));
    expect(h.toasts.error).toEqual(['Could not save the listing.']);
    expect(mine()).toEqual([]);

    refuse = false;
    await click(byName(heartOf(props), 'Save this listing', 'button'));
    expect(server.toggle).toHaveBeenCalledTimes(2);
    expect(mine()).toEqual([DESK]);
    expect(h.toasts.error).toEqual(['Could not save the listing.']);
    expect(byName(heartOf(fromPage(DESK)), 'Remove from saved', 'button').props['aria-pressed']).toBe(true);
  });

  it('CONTROL-1B40CF2DB6F4 the listing page\'s own classes are put on the heart, which still looks pressed once saved', async () => {
    const page = readFileSync('app/(app)/marketplace/item/[id]/page.tsx', 'utf8');
    const className = 'inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-muted hover:text-fg';
    expect(page).toContain(`className="${className}" />`);

    const props = { ...fromPage(BIKE), className };
    const empty = byName(heartOf(props), 'Save this listing', 'button');
    expect(classes(empty)).toEqual(expect.arrayContaining(['rounded-lg', 'px-3', 'py-2', 'bg-surface/70']));
    expect(classes(empty)).not.toContain('rounded-full');
    expect(classes(empty)).not.toContain('bg-rose-500/15');
    expect(filled(empty)).toBe(false);

    await click(empty);
    expect(mine()).toEqual([BIKE]);
    const pressed = byName(heartOf({ ...fromPage(BIKE), className }), 'Remove from saved', 'button');
    expect(classes(pressed)).toEqual(expect.arrayContaining(['rounded-lg', 'px-3', 'py-2', 'bg-rose-500/15']));
    expect(classes(pressed)).not.toContain('bg-surface/70');
    expect(filled(pressed)).toBe(true);
  });

  it('CONTROL-1B40CF2DB6F4 a German member hears the heart named in German, and a refusal in German', async () => {
    server.locale = 'de-DE';
    const first = heartOf(fromPage(BIKE));
    const save = byName(first, 'Diese Anzeige speichern', 'button');
    expect(buttons(first)).toEqual([save]);

    await click(save);
    expect(mine()).toEqual([BIKE]);
    const second = heartOf(fromPage(BIKE));
    const remove = byName(second, 'Aus Gespeichertem entfernen', 'button');
    expect(buttons(second)).toEqual([remove]);
    expect(remove.props['aria-pressed']).toBe(true);

    faultOn = (table, calls) => (table === 'marketplace_saves' && calls.some((call) => call.method === 'delete')
      ? { code: 'XX000', message: 'database unavailable' } : null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await click(remove);
    expect(h.toasts).toEqual({ success: [], error: ['Die gespeicherte Anzeige konnte nicht entfernt werden.'] });
    expect(mine()).toEqual([BIKE]);
    expect(byName(heartOf(fromPage(BIKE)), 'Aus Gespeichertem entfernen', 'button').props['aria-pressed']).toBe(true);
  });

  // A press saved (the page has not re-rendered this heart since), and the
  // next press, a removal, fails: the heart goes back to what it showed, which
  // is what the server holds.
  it('CONTROL-1B40CF2DB6F4 a removal that fails straight after a save, before the page has re-rendered, puts the heart back to filled', async () => {
    const props = fromPage(BIKE);
    await click(byName(heartOf(props), 'Save this listing', 'button'));
    expect(mine()).toEqual([BIKE]);

    faultOn = (table, calls) => (table === 'marketplace_saves' && calls.some((call) => call.method === 'delete')
      ? { code: 'XX000', message: 'database unavailable' } : null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await click(byName(heartOf(props), 'Remove from saved', 'button'));
    expect(h.toasts).toEqual({ success: [], error: ['Could not remove the saved listing.'] });
    expect(mine()).toEqual([BIKE]);

    const after = heartOf(props);
    const still = byName(after, 'Remove from saved', 'button');
    expect(buttons(after)).toEqual([still]);
    expect(still.props['aria-pressed']).toBe(true);
    expect(filled(still)).toBe(true);
  });

  // /marketplace/alerts draws a listing once under EACH alert it matches, every
  // one with its own heart, and each save revalidates the page, which
  // re-renders every heart with what the member has saved now. A heart that
  // kept the answer it mounted with went on reading "Save this listing" after
  // the listing was saved from its other heart — and the action flips whatever
  // the server holds, so pressing it REMOVED the save while the heart filled in.
  it('CONTROL-1B40CF2DB6F4 the heart follows the page: once the listing is saved from its other heart on the alerts page it reads "Remove from saved", and pressing it removes the save', async () => {
    const page = readFileSync('app/(app)/marketplace/alerts/page.tsx', 'utf8');
    // One section per alert, and in each a heart per match.
    expect(at(page, '{rows.map((s) => {')).toBeLessThan(at(page, '{matches.slice(0, 12).map((l) => {'));
    expect(at(page, '{matches.slice(0, 12).map((l) => {')).toBeLessThan(at(page, '<SaveButton listingId={l.id} saved={savedIds.has(l.id)} />'));

    const first = heartOf(fromPage(BIKE));
    expect(buttons(first)).toEqual([byName(first, 'Save this listing', 'button')]);

    // Saved from the same listing's heart under the member's other alert: the
    // action runs and the page re-renders this one with what is saved now.
    expect(await server.real.toggleSaveAction(BIKE)).toEqual({ ok: true, saved: true });
    expect(server.revalidatePath).toHaveBeenCalledTimes(1);
    expect(fromPage(BIKE).saved).toBe(true);
    const fresh = heartOf(fromPage(BIKE));
    const remove = byName(fresh, 'Remove from saved', 'button');
    expect(buttons(fresh)).toEqual([remove]);
    expect(remove.props['aria-pressed']).toBe(true);
    expect(remove.props.disabled).toBe(false);
    expect(filled(remove)).toBe(true);

    // And the press does what the name says.
    await click(remove);
    expect(server.toggle).toHaveBeenCalledTimes(1);
    expect(server.toggle).toHaveBeenCalledWith(BIKE);
    expect(await server.toggle.mock.results[0].value).toEqual({ ok: true, saved: false });
    expect(mine()).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });
    const after = heartOf(fromPage(BIKE));
    const empty = byName(after, 'Save this listing', 'button');
    expect(buttons(after)).toEqual([empty]);
    expect(empty.props['aria-pressed']).toBe(false);
    expect(filled(empty)).toBe(false);
  });

  it('CONTROL-1B40CF2DB6F4 the heart follows the page: once the save is removed from the listing\'s other heart it reads "Save this listing", and pressing it saves again', async () => {
    // This heart saves the listing; the page answers; the heart is filled.
    await click(byName(heartOf(fromPage(BIKE)), 'Save this listing', 'button'));
    expect(byName(heartOf(fromPage(BIKE)), 'Remove from saved', 'button').props['aria-pressed']).toBe(true);

    // The member removes it from the listing's OTHER heart.
    expect(await server.real.toggleSaveAction(BIKE)).toEqual({ ok: true, saved: false });
    expect(fromPage(BIKE).saved).toBe(false);
    const stale = heartOf(fromPage(BIKE));
    const save = byName(stale, 'Save this listing', 'button');
    expect(buttons(stale)).toEqual([save]);
    expect(save.props['aria-pressed']).toBe(false);
    expect(filled(save)).toBe(false);

    await click(save);
    expect(server.toggle).toHaveBeenCalledTimes(2);
    expect(await server.toggle.mock.results[1].value).toEqual({ ok: true, saved: true });
    expect(mine()).toEqual([BIKE]);
    expect(h.toasts).toEqual({ success: [], error: [] });
    const after = heartOf(fromPage(BIKE));
    expect(buttons(after)).toEqual([byName(after, 'Remove from saved', 'button')]);
    expect(filled(byName(after, 'Remove from saved', 'button'))).toBe(true);
  });

  // The action is a blind flip that answers with the new state. A heart the
  // page drew BEFORE the listing was saved somewhere else (another tab, the
  // phone) asks for the state the server is already in, so the flip goes the
  // wrong way. The heart used to ignore the answer: it filled in over a save
  // it had just deleted.
  it('CONTROL-1B40CF2DB6F4 "Save this listing" on a heart drawn before the listing was saved in another tab leaves the listing saved and the heart filled', async () => {
    db.seed('marketplace_saves', [saveRow(FAMILY, SIBLING, BIKE)]);
    const others = everyoneElses();
    const drawn = fromPage(BIKE);
    expect(drawn.saved).toBe(false);
    const heart = byName(heartOf(drawn), 'Save this listing', 'button');

    // Another tab saves it. This tab's page is not told.
    expect(await server.real.toggleSaveAction(BIKE)).toEqual({ ok: true, saved: true });
    expect(mine()).toEqual([BIKE]);

    await click(heart);
    expect(server.toggle).toHaveBeenCalledWith(BIKE);
    // What the member asked for is what is stored, and what the heart shows.
    expect(mine()).toEqual([BIKE]);
    expect(everyoneElses()).toEqual(others);
    expect(h.toasts).toEqual({ success: [], error: [] });
    for (const props of [drawn, fromPage(BIKE)]) {
      const after = heartOf(props);
      const pressed = byName(after, 'Remove from saved', 'button');
      expect(buttons(after)).toEqual([pressed]);
      expect(pressed.props['aria-pressed']).toBe(true);
      expect(pressed.props.disabled).toBe(false);
      expect(pressed.props['aria-busy']).toBe(false);
      expect(filled(pressed)).toBe(true);
    }
  });

  it('CONTROL-1B40CF2DB6F4 "Remove from saved" on a heart drawn before the save was removed in another tab leaves the listing unsaved and the heart empty', async () => {
    db.seed('marketplace_saves', [saveRow(FAMILY, ME, BIKE), saveRow(FAMILY, ME, DESK)]);
    const drawn = fromPage(BIKE);
    expect(drawn.saved).toBe(true);
    const heart = byName(heartOf(drawn), 'Remove from saved', 'button');

    expect(await server.real.toggleSaveAction(BIKE)).toEqual({ ok: true, saved: false });
    expect(mine()).toEqual([DESK]);

    await click(heart);
    expect(server.toggle).toHaveBeenCalledWith(BIKE);
    expect(mine()).toEqual([DESK]);
    expect(h.toasts).toEqual({ success: [], error: [] });
    for (const props of [drawn, fromPage(BIKE)]) {
      const after = heartOf(props);
      const empty = byName(after, 'Save this listing', 'button');
      expect(buttons(after)).toEqual([empty]);
      expect(empty.props['aria-pressed']).toBe(false);
      expect(empty.props.disabled).toBe(false);
      expect(filled(empty)).toBe(false);
    }
  });

  it('CONTROL-1B40CF2DB6F4 when the server answers the opposite of what was asked and the second ask fails, the heart shows what the server last said, with its reason', async () => {
    const drawn = fromPage(BIKE);
    const heart = byName(heartOf(drawn), 'Save this listing', 'button');
    // Saved in another tab; and from now on the database refuses new saves.
    expect(await server.real.toggleSaveAction(BIKE)).toEqual({ ok: true, saved: true });
    faultOn = (table, calls) => (table === 'marketplace_saves' && calls.some((call) => call.method === 'insert')
      ? { code: 'XX000', message: 'database unavailable' } : null);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await click(heart);
    // The first ask removed the other tab's save; the second could not put it back.
    expect(server.toggle).toHaveBeenCalledTimes(2);
    expect(await server.toggle.mock.results[0].value).toEqual({ ok: true, saved: false });
    expect(await server.toggle.mock.results[1].value).toEqual({ ok: false, error: 'Could not save the listing.' });
    expect(mine()).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not save the listing.'] });
    for (const props of [drawn, fromPage(BIKE)]) {
      const after = heartOf(props);
      const empty = byName(after, 'Save this listing', 'button');
      expect(buttons(after)).toEqual([empty]);
      expect(empty.props['aria-pressed']).toBe(false);
      expect(empty.props.disabled).toBe(false);
      expect(filled(empty)).toBe(false);
    }
  });

  it('CONTROL-1B40CF2DB6F4 a press that fails after the page has answered shows the page\'s answer: saved meanwhile from the listing\'s other heart, this one ends filled', async () => {
    const held = gate();
    server.toggle.mockImplementation(async (listingId) => { await held.promise; return server.real.toggleSaveAction(listingId); });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // This heart is pressed while the save from the listing's other heart is
    // on its way; that one lands first and the page answers.
    await click(byName(heartOf(fromPage(BIKE)), 'Save this listing', 'button'));
    expect(await server.real.toggleSaveAction(BIKE)).toEqual({ ok: true, saved: true });
    expect(mine()).toEqual([BIKE]);
    const during = heartOf(fromPage(BIKE));
    const busy = byName(during, 'Remove from saved', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['aria-busy']).toBe(true);

    // This heart's own call cannot read the member's saves, and says so.
    faultOn = (table, calls) => (table === 'marketplace_saves' && calls.some((call) => call.method === 'select') && !calls.some((call) => call.method === 'delete')
      ? { code: 'XX000', message: 'database unavailable' } : null);
    held.open();
    await settle();
    expect(server.toggle).toHaveBeenCalledTimes(1);
    expect(h.toasts).toEqual({ success: [], error: ['Could not check the saved listing.'] });
    // Still saved, by the other heart, and this one says so.
    expect(mine()).toEqual([BIKE]);
    const after = heartOf(fromPage(BIKE));
    const pressed = byName(after, 'Remove from saved', 'button');
    expect(buttons(after)).toEqual([pressed]);
    expect(pressed.props['aria-pressed']).toBe(true);
    expect(pressed.props.disabled).toBe(false);
    expect(filled(pressed)).toBe(true);
  });

  // A call that never answers (connection dropped, session gone) rejects. It
  // used to reject out of the transition: the heart kept the state it had
  // flipped to, over nothing saved, and no message said what had failed.
  it('CONTROL-1B40CF2DB6F4 a save that never reaches the server puts the heart back to empty and says so', async () => {
    const dropped = new TypeError('Failed to fetch');
    server.toggle.mockRejectedValue(dropped);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const props = fromPage(BIKE);

    await click(byName(heartOf(props), 'Save this listing', 'button'));
    expect(server.toggle).toHaveBeenCalledTimes(1);
    expect(server.toggle).toHaveBeenCalledWith(BIKE);
    expect(server.escaped).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not save that listing. Check your connection and try again.'] });
    expect(logged).toHaveBeenCalledWith(expect.any(String), dropped);
    expect(mine()).toEqual([]);

    const after = heartOf(props);
    const empty = byName(after, 'Save this listing', 'button');
    expect(buttons(after)).toEqual([empty]);
    expect(empty.props['aria-pressed']).toBe(false);
    expect(empty.props.disabled).toBe(false);
    expect(empty.props['aria-busy']).toBe(false);
    expect(filled(empty)).toBe(false);
  });

  it('CONTROL-1B40CF2DB6F4 a removal that never reaches the server puts the heart back to filled and says so', async () => {
    db.seed('marketplace_saves', [saveRow(FAMILY, ME, BIKE)]);
    const dropped = new TypeError('Failed to fetch');
    server.toggle.mockRejectedValue(dropped);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const props = fromPage(BIKE);

    await click(byName(heartOf(props), 'Remove from saved', 'button'));
    expect(server.toggle).toHaveBeenCalledTimes(1);
    expect(server.escaped).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not remove that listing from your saved items. Check your connection and try again.'] });
    expect(logged).toHaveBeenCalledWith(expect.any(String), dropped);
    expect(mine()).toEqual([BIKE]);

    const after = heartOf(props);
    const still = byName(after, 'Remove from saved', 'button');
    expect(buttons(after)).toEqual([still]);
    expect(still.props['aria-pressed']).toBe(true);
    expect(still.props.disabled).toBe(false);
    expect(still.props['aria-busy']).toBe(false);
    expect(filled(still)).toBe(true);
  });

  // A session that has ended: the action's requireUserContext redirects to
  // sign in, and Next hands the caller that redirect as a rejection it carries
  // out itself. It is not a dropped connection and must not be told as one.
  it('CONTROL-1B40CF2DB6F4 a press after the session has ended is left to the redirect to sign in, with no "check your connection" message', async () => {
    const toSignIn = (() => { try { redirect('/login'); } catch (signal) { return signal; } })();
    expect(toSignIn).toMatchObject({ digest: expect.stringMatching(/^NEXT_REDIRECT;.*\/login/) });
    server.toggle.mockRejectedValue(toSignIn);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    await click(byName(heartOf(fromPage(BIKE)), 'Save this listing', 'button'));
    expect(server.toggle).toHaveBeenCalledTimes(1);
    // It goes on out of the transition, where Next's redirect boundary takes it.
    expect(server.escaped).toEqual([toSignIn]);
    server.escaped = [];
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(logged).not.toHaveBeenCalled();
    expect(mine()).toEqual([]);
  });

  it.each([
    ['de-DE', 'Diese Anzeige konnte nicht gespeichert werden. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.', 'Diese Anzeige konnte nicht aus Ihren gespeicherten Anzeigen entfernt werden. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.'],
    ['es-ES', 'No se ha podido guardar ese anuncio. Comprueba tu conexión e inténtalo de nuevo.', 'No se ha podido quitar ese anuncio de tus guardados. Comprueba tu conexión e inténtalo de nuevo.'],
    ['fr-FR', 'Impossible d’enregistrer cette annonce. Vérifiez votre connexion et réessayez.', 'Impossible de retirer cette annonce de vos éléments enregistrés. Vérifiez votre connexion et réessayez.'],
    ['it-IT', 'Non è stato possibile salvare l’annuncio. Controlla la connessione e riprova.', 'Non è stato possibile rimuovere l’annuncio dai salvati. Controlla la connessione e riprova.'],
    ['nl-NL', 'Deze advertentie kon niet worden opgeslagen. Controleer je verbinding en probeer het opnieuw.', 'Deze advertentie kon niet uit je opgeslagen advertenties worden verwijderd. Controleer je verbinding en probeer het opnieuw.'],
    ['pt-PT', 'Não foi possível guardar esse anúncio. Verifique a ligação e tente novamente.', 'Não foi possível remover esse anúncio dos guardados. Verifique a ligação e tente novamente.'],
  ] as const)('CONTROL-1B40CF2DB6F4 a %s member is told in their own language that the save, and the removal, never reached the server', async (locale, couldNotSave, couldNotRemove) => {
    server.locale = locale;
    server.toggle.mockRejectedValue(new TypeError('Failed to fetch'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const empty = nodes(heartOf(fromPage(BIKE))).filter((node) => node.type === 'button');
    expect(empty).toHaveLength(1);
    expect(empty[0].props['aria-pressed']).toBe(false);
    await click(empty[0]);
    expect(h.toasts).toEqual({ success: [], error: [couldNotSave] });

    resetHookSlots(h.hooks);
    db.seed('marketplace_saves', [saveRow(FAMILY, ME, DESK)]);
    const pressed = nodes(heartOf(fromPage(DESK))).filter((node) => node.type === 'button');
    expect(pressed).toHaveLength(1);
    expect(pressed[0].props['aria-pressed']).toBe(true);
    await click(pressed[0]);
    expect(h.toasts).toEqual({ success: [], error: [couldNotSave, couldNotRemove] });
    expect(mine()).toEqual([DESK]);
  });
});
