// components/marketplace/save-button.tsx — the ♥ on a marketplace listing. It
// is a toggle with no text of its own: unpressed it is named "Save this
// listing" and writes the member's marketplace_saves row, pressed it is named
// "Remove from saved" and deletes that row again. It shows the new state at
// once, is disabled while the write is in flight, and goes back (with the
// server's sentence in a toast) when the write is refused.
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
import type { LocaleCode } from '@/lib/i18n/locales';
import { createInMemorySupabase, withFaults, type FaultCall, type InMemorySupabase } from './helpers/in-memory-supabase';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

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
});
