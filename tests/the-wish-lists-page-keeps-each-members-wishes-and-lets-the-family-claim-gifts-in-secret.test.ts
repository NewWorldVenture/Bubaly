// The Wish Lists page (components/modules/wishlists-module.tsx), control by
// control: the member tabs, adding, editing and removing a wish on your own
// list, the link out to the shop, and claiming, releasing and marking bought a
// gift on someone else's list.
//
// The REAL WishlistsModule is rendered through tests/helpers/module-harness.tsx
// against the in-memory database. `wishlist_items` is not in the realtime
// publication (lib/realtime/published-tables.ts), so the screen changes only
// when the component re-reads, which is what the harness models.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { REALTIME_TABLES } from '@/lib/realtime/published-tables';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => [] as { title?: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The app's own confirm dialog: records what it was asked, answers h.confirmAnswer.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: { title?: string; body?: string }) => { asked.push(question); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// Its own server action and panel; covered by tests/wishlists-actions-boundary.test.ts.
vi.mock('@/components/wishlists/before-you-buy', () => ({ BeforeYouBuy: () => null }));

const { WishlistsModule } = await import('@/components/modules/wishlists-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
const ADA = 'member-ada';
const BO = 'member-bo';
const CY = 'member-cy';
const member = (id: string, display_name: string, role: string) => ({ id, family_id: FAMILY, display_name, role, is_active: true, color: null, birthday: null });
const MEMBERS = [member(ADA, 'Ada', 'parent'), member(BO, 'Bo', 'child'), member(CY, 'Cy', 'child')];

let db: InMemorySupabase;
const wishOf = (id: string, member_id: string, title: string, over: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, member_id, title, priority: 'medium', url: null, price: null, notes: null, created_by: 'user-other',
  claimed_by: null, claimed_at: null, is_purchased: false, ...over,
});
const wish = (id: string) => db.table('wishlist_items').find((row) => row.id === id);
const wishTitled = (title: string) => db.table('wishlist_items').find((row) => row.title === title);

beforeEach(() => {
  resetHookSlots(h.hooks);
  // The column defaults of 00431_wishlists.sql, which an insert from the form relies on.
  db = createInMemorySupabase({ defaults: { wishlist_items: { is_purchased: false, claimed_by: null, claimed_at: null } } });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  asked.length = 0;
  h.app = { ...h.app, familyId: FAMILY, userId: 'user-ada', members: MEMBERS, selfMember: MEMBERS[0], family: { id: FAMILY, name: 'Fixture', timezone: 'UTC' } };
  db.seed('wishlist_items', [
    // Ada's own list. Bo has claimed and bought the kite, which Ada must not learn.
    wishOf('w-kite', ADA, 'Kite', { priority: 'high', url: 'https://shop.example/kite', price: 24.5, notes: 'The red one', claimed_by: BO, claimed_at: '2026-10-01T10:00:00Z', is_purchased: true }),
    wishOf('w-mug', ADA, 'Mug', { priority: 'low', url: 'javascript:alert(1)' }),
    // Bo's list, as Ada the giver sees it.
    wishOf('w-drum', BO, 'Drum'),
    wishOf('w-atlas', BO, 'Atlas', { claimed_by: ADA, claimed_at: '2026-10-02T10:00:00Z' }),
    wishOf('w-boots', BO, 'Boots', { claimed_by: CY, claimed_at: '2026-10-03T10:00:00Z' }),
    // Cy has no wishes.
  ]);
});
afterEach(async () => { await settle(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(WishlistsModule));
const tab = (tree: ReactNode, name: string): Node => {
  const found = nodes(tree).filter((node) => node.type === 'button' && nodes(node).some((child) => child.type === 'span' && text(child) === name));
  expect(found).toHaveLength(1);
  return found[0];
};
/** A tab's words, without the avatar (whose stub repeats the name). */
const tabLabel = (tree: ReactNode, name: string) => text(tab(tree, name)).slice(name.length);
async function openList(name: string): Promise<ReactNode> {
  await click(tab(screen(), name));
  return screen();
}
const cards = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).startsWith('rounded-2xl border p-4 flex flex-col'));
const titleOf = (cardNode: Node) => text(nodes(cardNode).find((child) => child.props.className === 'mt-2 font-semibold text-fg'));
const titles = (tree: ReactNode) => cards(tree).map(titleOf);
function card(tree: ReactNode, title: string): Node {
  const found = cards(tree).filter((node) => titleOf(node) === title);
  expect(found).toHaveLength(1);
  return found[0];
}
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
function dialog(tree: ReactNode, title: string): Node {
  const open = dialogs(tree);
  expect(open.map((node) => node.props['aria-label'])).toEqual([title]);
  return open[0];
}
/** A form field by its visible label: the control inside the <label> that starts with that text. */
function field(tree: ReactNode, label: string, tag: 'input' | 'select' | 'textarea'): Node {
  const labels = nodes(form(tree)).filter((node) => node.type === 'label' && (node.props.children as ReactNode[])[0] === label);
  expect(labels).toHaveLength(1);
  const controls = nodes(labels[0]).filter((node) => node.type === tag);
  expect(controls).toHaveLength(1);
  return controls[0];
}
const LABEL = {
  title: t('wishlists.whatDoYouWishFor'), link: t('wishlists.link'), price: t('wishlists.approxPrice'),
  priority: t('wishlists.priority'), notes: t('wishlists.notes'),
};
/** Open the add dialog from the header button. */
async function openAdd(): Promise<ReactNode> {
  await click(byName(nodes(screen()).find((node) => node.type === 'header'), t('wishlists.addAWish'), 'button'));
  return screen();
}
const submitButton = (tree: ReactNode): Node => {
  const found = nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
};
const writes = () => h.calls.filter((call) => call.calls.some((name) => name === 'insert' || name === 'update' || name === 'delete'));

describe('the page', () => {
  it('reads this table without a realtime channel, so the screen is only as fresh as its last read', () => {
    expect(REALTIME_TABLES.has('wishlist_items')).toBe(false);
  });

  it('opens on my own list, in priority order, without telling me which of my wishes is claimed or bought', () => {
    const tree = screen();
    expect(titles(tree)).toEqual(['Kite', 'Mug']);
    expect(text(tree)).toContain(t('wishlists.thisIsYourListYouCan'));
    const kite = text(card(tree, 'Kite'));
    expect(kite).toContain('Really want');
    expect(kite).toContain('The red one');
    expect(kite).toContain('24.5');
    expect(kite).not.toContain('Purchased');
    expect(kite).not.toContain('Claimed');
    expect(allByName(tree, t('wishlists.claimGift'))).toHaveLength(0);
    expect(allByName(tree, 'Mark bought')).toHaveLength(0);
  });
});

describe('the Add a wish button in the header', () => {
  it('opens a blank Add a wish dialog on my own list', async () => {
    expect(dialogs(screen())).toHaveLength(0);
    const tree = await openAdd();
    dialog(tree, t('dialogTitle.addAWish'));
    expect(field(tree, LABEL.title, 'input').props.value).toBe('');
    expect(field(tree, LABEL.link, 'input').props.value).toBe('');
    expect(field(tree, LABEL.price, 'input').props.value).toBe('');
    expect(field(tree, LABEL.priority, 'select').props.value).toBe('medium');
    expect(field(tree, LABEL.notes, 'textarea').props.value).toBe('');
  });

  it('is not offered on someone else\'s list', async () => {
    expect(allByName(screen(), t('wishlists.addAWish'), 'button')).toHaveLength(1);
    expect(allByName(await openList('Bo'), t('wishlists.addAWish'), 'button')).toHaveLength(0);
  });
});

describe('a member tab', () => {
  it('shows that member\'s list, marks mine "(you)" and counts each member\'s wishes', async () => {
    const mine = screen();
    expect(tabLabel(mine, 'Ada')).toBe('Ada (you)· 2');
    expect(tabLabel(mine, 'Bo')).toBe('Bo· 3');
    expect(tabLabel(mine, 'Cy')).toBe('Cy');
    expect(String(tab(mine, 'Ada').props.className)).toContain('bg-brand text-white');
    expect(String(tab(mine, 'Bo').props.className)).not.toContain('bg-brand text-white');

    const bos = await openList('Bo');
    expect(titles(bos)).toEqual(['Atlas', 'Boots', 'Drum']);
    expect(String(tab(bos, 'Bo').props.className)).toContain('bg-brand text-white');
    expect(String(tab(bos, 'Ada').props.className)).not.toContain('bg-brand text-white');
    expect(text(bos)).not.toContain(t('wishlists.thisIsYourListYouCan'));

    const cys = await openList('Cy');
    expect(titles(cys)).toEqual([]);
    expect(text(cys)).toContain(t('wishlists.memberNoWishes', { name: 'Cy' }));

    expect(titles(await openList('Ada'))).toEqual(['Kite', 'Mug']);
  });

  it('shows a giver who has claimed what on someone else\'s list', async () => {
    const bos = await openList('Bo');
    expect(text(card(bos, 'Drum'))).toContain('Unclaimed');
    expect(text(card(bos, 'Atlas'))).toContain('You\'re getting this');
    expect(text(card(bos, 'Boots'))).toContain('Claimed');
    // Cy's claim is Cy's to release.
    expect(nodes(card(bos, 'Boots')).filter((node) => node.type === 'button')).toHaveLength(0);
  });
});

describe('the Add a wish button on an empty list', () => {
  it('opens the Add a wish dialog from my empty list', async () => {
    db.table('wishlist_items').splice(0);
    db.seed('wishlist_items', [wishOf('w-drum', BO, 'Drum')]);
    const tree = screen();
    expect(text(tree)).toContain(t('wishlists.yourListEmpty'));
    const buttons = allByName(tree, t('wishlists.addAWish'), 'button');
    // The header's, then the empty state's.
    expect(buttons).toHaveLength(2);
    const header = nodes(tree).find((node) => node.type === 'header');
    expect(nodes(header)).not.toContain(buttons[1]);

    await click(buttons[1]);
    const open = screen();
    dialog(open, t('dialogTitle.addAWish'));
    expect(field(open, LABEL.title, 'input').props.value).toBe('');
  });
});

describe('the pencil on one of my wishes', () => {
  it('is named Edit and opens the Edit wish dialog filled with that wish, not its neighbour', async () => {
    const tree = screen();
    const pencil = byName(card(tree, 'Kite'), t('wishlists.edit'), 'button');
    expect(pencil.props['aria-label']).toBe('Edit');
    await click(pencil);
    const kite = screen();
    dialog(kite, t('dialogTitle.editWish'));
    expect(field(kite, LABEL.title, 'input').props.value).toBe('Kite');
    expect(field(kite, LABEL.link, 'input').props.value).toBe('https://shop.example/kite');
    expect(field(kite, LABEL.price, 'input').props.value).toBe('24.5');
    expect(field(kite, LABEL.priority, 'select').props.value).toBe('high');
    expect(field(kite, LABEL.notes, 'textarea').props.value).toBe('The red one');
    expect(text(submitButton(kite))).toBe('Save changes');

    await click(byName(card(kite, 'Mug'), t('wishlists.edit'), 'button'));
    const mug = screen();
    expect(field(mug, LABEL.title, 'input').props.value).toBe('Mug');
    expect(field(mug, LABEL.priority, 'select').props.value).toBe('low');
    expect(field(mug, LABEL.price, 'input').props.value).toBe('');
  });

  it('saves the edit to that wish only, keeps its claim, and shows the new details on the card', async () => {
    await click(byName(card(screen(), 'Mug'), t('wishlists.edit'), 'button'));
    change(field(screen(), LABEL.title, 'input'), 'Enamel mug');
    change(field(screen(), LABEL.price, 'input'), '12');
    await submit(form(screen()));

    expect(wish('w-mug')).toMatchObject({ title: 'Enamel mug', price: 12, member_id: ADA, priority: 'low' });
    expect(wish('w-kite')).toMatchObject({ title: 'Kite', price: 24.5, claimed_by: BO, is_purchased: true });
    expect(db.table('wishlist_items')).toHaveLength(5);
    expect(h.toasts).toEqual({ success: ['Wish updated'], error: [] });
    const after = screen();
    expect(dialogs(after)).toHaveLength(0);
    expect(titles(after)).toEqual(['Kite', 'Enamel mug']);
    expect(text(card(after, 'Enamel mug'))).toContain('12');
  });

  it('is not offered on someone else\'s wishes', async () => {
    const bos = await openList('Bo');
    expect(allByName(bos, t('wishlists.edit'))).toHaveLength(0);
    expect(allByName(bos, t('wishlists.remove'))).toHaveLength(0);
  });
});

describe('the bin on one of my wishes', () => {
  it('is named Remove and asks first, naming the wish; answering no removes nothing', async () => {
    h.confirmAnswer = false;
    const bin = byName(card(screen(), 'Mug'), t('wishlists.remove'), 'button');
    expect(bin.props['aria-label']).toBe('Remove');
    await click(bin);

    expect(asked).toEqual([{ title: 'Remove “Mug”?', body: 'This can’t be undone.' }]);
    expect(writes()).toEqual([]);
    expect(db.table('wishlist_items')).toHaveLength(5);
    expect(titles(screen())).toEqual(['Kite', 'Mug']);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('removes that wish and no other once confirmed, and the card leaves the screen', async () => {
    await click(byName(card(screen(), 'Mug'), t('wishlists.remove'), 'button'));

    expect(asked).toHaveLength(1);
    expect(wish('w-mug')).toBeUndefined();
    expect(db.table('wishlist_items').map((row) => row.id)).toEqual(['w-kite', 'w-drum', 'w-atlas', 'w-boots']);
    expect(titles(screen())).toEqual(['Kite']);
    expect(tabLabel(screen(), 'Ada')).toBe('Ada (you)· 1');
    expect(h.toasts).toEqual({ success: [t('wishlistsModule.removed')], error: [] });
  });

  it('says so and keeps the card when the database refuses', async () => {
    h.fault = (_table, calls) => (calls.includes('delete') ? { message: 'permission denied for table wishlist_items', code: '42501' } : null);
    await click(byName(card(screen(), 'Mug'), t('wishlists.remove'), 'button'));

    expect(wish('w-mug')).toBeDefined();
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toHaveLength(1);
    expect(titles(screen())).toEqual(['Kite', 'Mug']);
  });

  it('does not say Removed when no row was removed', async () => {
    const tree = screen();
    // Gone underneath the screen, as a row the policy hides would be: zero rows come back, with no error.
    db.table('wishlist_items').splice(db.table('wishlist_items').findIndex((row) => row.id === 'w-mug'), 1);
    await click(byName(card(tree, 'Mug'), t('wishlists.remove'), 'button'));

    expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
  });
});

describe('the View link on a wish', () => {
  it('opens the wish\'s shop page in a new tab, without handing the shop the opener', () => {
    const link = byName(card(screen(), 'Kite'), t('wishlists.view'), 'a');
    expect(link.props.href).toBe('https://shop.example/kite');
    expect(link.props.target).toBe('_blank');
    expect(link.props.rel).toBe('noopener noreferrer');
  });

  it('is inert for a stored link that is not a web address', () => {
    const link = byName(card(screen(), 'Mug'), t('wishlists.view'), 'a');
    expect(link.props.href).toBeUndefined();
  });

  it('is not shown on a wish with no link', async () => {
    expect(allByName(card(await openList('Bo'), 'Drum'), t('wishlists.view'), 'a')).toHaveLength(0);
  });
});

describe('Mark bought on a gift I have claimed', () => {
  it('is offered only on the gift I claimed, and records it as bought on that wish alone', async () => {
    const bos = await openList('Bo');
    expect(allByName(bos, 'Mark bought', 'button')).toHaveLength(1);
    await click(byName(card(bos, 'Atlas'), 'Mark bought', 'button'));

    expect(wish('w-atlas')).toMatchObject({ is_purchased: true, claimed_by: ADA });
    expect(wish('w-drum')).toMatchObject({ is_purchased: false });
    expect(wish('w-boots')).toMatchObject({ is_purchased: false, claimed_by: CY });
    expect(h.toasts.error).toEqual([]);
  });

  it('says so when the database refuses, and the gift stays not bought', async () => {
    h.fault = (_table, calls) => (calls.includes('update') ? { message: 'permission denied for table wishlist_items', code: '42501' } : null);
    await click(byName(card(await openList('Bo'), 'Atlas'), 'Mark bought', 'button'));

    expect(wish('w-atlas')).toMatchObject({ is_purchased: false });
    expect(h.toasts.error).toHaveLength(1);
  });

  it('says the change was not saved when no row was written', async () => {
    const bos = await openList('Bo');
    db.table('wishlist_items').splice(db.table('wishlist_items').findIndex((row) => row.id === 'w-atlas'), 1);
    await click(byName(card(bos, 'Atlas'), 'Mark bought', 'button'));

    expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
  });
});

describe('what the screen shows after a gift is marked bought', () => {
  it('reads Purchased with a Bought toggle straight away, and pressing Bought un-marks it', async () => {
    await click(byName(card(await openList('Bo'), 'Atlas'), 'Mark bought', 'button'));
    const bought = card(screen(), 'Atlas');
    expect(text(bought)).toContain('Purchased');
    expect(allByName(bought, 'Mark bought', 'button')).toHaveLength(0);

    await click(byName(bought, 'Bought', 'button'));
    expect(wish('w-atlas')).toMatchObject({ is_purchased: false, claimed_by: ADA });
    const unmarked = card(screen(), 'Atlas');
    expect(text(unmarked)).toContain('You\'re getting this');
    expect(allByName(unmarked, 'Mark bought', 'button')).toHaveLength(1);
    expect(h.toasts.error).toEqual([]);
  });

  it('keeps calling my claim Claimed, never offering me Claim gift on a gift I already hold', async () => {
    await click(byName(card(await openList('Bo'), 'Atlas'), 'Mark bought', 'button'));
    const bought = card(screen(), 'Atlas');
    expect(allByName(bought, t('wishlists.claimGift'), 'button')).toHaveLength(0);
    expect(allByName(bought, t('wishlists.claimed'), 'button')).toHaveLength(1);
  });

  it('shows the same Bought and Claimed controls when the page is opened on a gift I bought earlier', async () => {
    db.seed('wishlist_items', [wishOf('w-globe', BO, 'Globe', { claimed_by: ADA, claimed_at: '2026-10-04T10:00:00Z', is_purchased: true })]);
    const globe = card(await openList('Bo'), 'Globe');
    expect(text(globe)).toContain('Purchased');
    expect(allByName(globe, 'Bought', 'button')).toHaveLength(1);
    expect(allByName(globe, t('wishlists.claimed'), 'button')).toHaveLength(1);
    expect(allByName(globe, t('wishlists.claimGift'), 'button')).toHaveLength(0);
  });

  it('still offers nothing on a gift someone else bought', async () => {
    db.seed('wishlist_items', [wishOf('w-globe', BO, 'Globe', { claimed_by: CY, claimed_at: '2026-10-04T10:00:00Z', is_purchased: true })]);
    const globe = card(await openList('Bo'), 'Globe');
    expect(text(globe)).toContain('Purchased');
    expect(nodes(globe).filter((node) => node.type === 'button')).toHaveLength(0);
  });
});

describe('what the screen shows after a claim or a release', () => {
  it('a claimed wish reads "You\'re getting this" straight away, and its button, now Claimed, releases it', async () => {
    await click(byName(card(await openList('Bo'), 'Drum'), t('wishlists.claimGift'), 'button'));
    const claimed = card(screen(), 'Drum');
    expect(text(claimed)).toContain('You\'re getting this');
    expect(text(claimed)).not.toContain('Unclaimed');
    expect(allByName(claimed, t('wishlists.claimGift'), 'button')).toHaveLength(0);
    expect(allByName(claimed, 'Mark bought', 'button')).toHaveLength(1);

    await click(byName(claimed, t('wishlists.claimed'), 'button'));
    expect(wish('w-drum')).toMatchObject({ claimed_by: null, claimed_at: null });
    expect(h.toasts).toEqual({ success: ['You claimed this gift 🎁', 'Released'], error: [] });
  });

  it('a released wish reads Unclaimed straight away and can be claimed again', async () => {
    await click(byName(card(await openList('Bo'), 'Atlas'), t('wishlists.claimed'), 'button'));
    const released = card(screen(), 'Atlas');
    expect(text(released)).toContain('Unclaimed');
    expect(text(released)).not.toContain('You\'re getting this');
    expect(allByName(released, 'Mark bought', 'button')).toHaveLength(0);
    expect(allByName(released, t('wishlists.claimGift'), 'button')).toHaveLength(1);
  });

  it('releasing a gift I had bought puts it back as not bought, on screen and in the row', async () => {
    await click(byName(card(await openList('Bo'), 'Atlas'), 'Mark bought', 'button'));
    await click(byName(card(screen(), 'Atlas'), t('wishlists.claimed'), 'button'));

    expect(wish('w-atlas')).toMatchObject({ claimed_by: null, claimed_at: null, is_purchased: false });
    const released = card(screen(), 'Atlas');
    expect(text(released)).toContain('Unclaimed');
    expect(text(released)).not.toContain('Purchased');
  });
});

describe('the claim button on someone else\'s wish', () => {
  it('Claim gift claims an unclaimed wish for me, stamped now, and says so', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-18T09:30:00.000Z'));
    try {
      const bos = await openList('Bo');
      expect(allByName(bos, t('wishlists.claimGift'), 'button')).toHaveLength(1);
      await click(byName(card(bos, 'Drum'), t('wishlists.claimGift'), 'button'));
    } finally { vi.useRealTimers(); }

    expect(wish('w-drum')).toMatchObject({ claimed_by: ADA, claimed_at: '2026-12-18T09:30:00.000Z', is_purchased: false });
    expect(wish('w-boots')).toMatchObject({ claimed_by: CY });
    expect(h.toasts).toEqual({ success: ['You claimed this gift 🎁'], error: [] });
  });

  it('Claimed, on the gift I hold, releases my claim and says so', async () => {
    const bos = await openList('Bo');
    await click(byName(card(bos, 'Atlas'), t('wishlists.claimed'), 'button'));

    expect(wish('w-atlas')).toMatchObject({ claimed_by: null, claimed_at: null, is_purchased: false });
    expect(wish('w-boots')).toMatchObject({ claimed_by: CY });
    expect(h.toasts).toEqual({ success: ['Released'], error: [] });
  });

  it('says so when the database refuses the claim, and the wish stays unclaimed', async () => {
    h.fault = (_table, calls) => (calls.includes('update') ? { message: 'this gift is claimed by someone else', code: '42501' } : null);
    await click(byName(card(await openList('Bo'), 'Drum'), t('wishlists.claimGift'), 'button'));

    expect(wish('w-drum')).toMatchObject({ claimed_by: null });
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toHaveLength(1);
  });

  it('says the change was not saved when the claim wrote no row', async () => {
    const bos = await openList('Bo');
    db.table('wishlist_items').splice(db.table('wishlist_items').findIndex((row) => row.id === 'w-drum'), 1);
    await click(byName(card(bos, 'Drum'), t('wishlists.claimGift'), 'button'));

    expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
  });
});

describe('the add and edit dialog', () => {
  it('closes through the dialog\'s own close, writing nothing', async () => {
    const open = await openAdd();
    change(field(open, LABEL.title, 'input'), 'Telescope');
    const close = dialog(screen(), t('dialogTitle.addAWish')).props.onClose as () => void;
    close();

    expect(dialogs(screen())).toHaveLength(0);
    expect(writes()).toEqual([]);
    expect(db.table('wishlist_items')).toHaveLength(5);
  });

  it('is titled Edit wish when it was opened from a wish', async () => {
    await click(byName(card(screen(), 'Kite'), t('wishlists.edit'), 'button'));
    const close = dialog(screen(), 'Edit wish').props.onClose as () => void;
    close();
    expect(dialogs(screen())).toHaveLength(0);
  });
});

describe('the wish form', () => {
  it('adds the wish to my own list with every field as typed, closes, and the new card is on screen', async () => {
    await openAdd();
    change(field(screen(), LABEL.title, 'input'), 'Telescope');
    change(field(screen(), LABEL.link, 'input'), 'https://shop.example/telescope');
    change(field(screen(), LABEL.price, 'input'), '89.95');
    change(field(screen(), LABEL.priority, 'select'), 'high');
    change(field(screen(), LABEL.notes, 'textarea'), 'A refractor');
    const filled = screen();
    expect(nodes(form(filled))).toContain(submitButton(filled));
    await submit(form(filled));

    expect(db.table('wishlist_items')).toHaveLength(6);
    expect(wishTitled('Telescope')).toMatchObject({
      family_id: FAMILY, member_id: ADA, created_by: 'user-ada',
      title: 'Telescope', url: 'https://shop.example/telescope', price: 89.95, priority: 'high', notes: 'A refractor',
    });
    expect(h.toasts).toEqual({ success: ['Added to your wish list'], error: [] });
    const after = screen();
    expect(dialogs(after)).toHaveLength(0);
    expect(titles(after)).toEqual(['Kite', 'Telescope', 'Mug']);
    const added = card(after, 'Telescope');
    expect(text(added)).toContain('Really want');
    expect(text(added)).toContain('A refractor');
    expect(text(added)).toContain('89.95');
    expect(byName(added, t('wishlists.view'), 'a').props.href).toBe('https://shop.example/telescope');
    expect(tabLabel(after, 'Ada')).toBe('Ada (you)· 3');
  });

  it('refuses a wish with no title, says what is missing, and stays open', async () => {
    await openAdd();
    change(field(screen(), LABEL.title, 'input'), '   ');
    change(field(screen(), LABEL.notes, 'textarea'), 'No name for it yet');
    await submit(form(screen()));

    expect(writes()).toEqual([]);
    expect(db.table('wishlist_items')).toHaveLength(5);
    expect(h.toasts).toEqual({ success: [], error: [t('wishlistsModule.whatDoYouWishFor')] });
    dialog(screen(), t('dialogTitle.addAWish'));
  });

  it('says the change was not saved, and stays open, when the edit wrote no row', async () => {
    await click(byName(card(screen(), 'Mug'), t('wishlists.edit'), 'button'));
    change(field(screen(), LABEL.title, 'input'), 'Enamel mug');
    db.table('wishlist_items').splice(db.table('wishlist_items').findIndex((row) => row.id === 'w-mug'), 1);
    await submit(form(screen()));

    expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
    dialog(screen(), t('dialogTitle.editWish'));
  });
});

describe('the "What do you wish for?" field', () => {
  it('is a text box under that label; what is typed shows in it and is saved trimmed as the wish\'s title', async () => {
    const open = await openAdd();
    const box = field(open, LABEL.title, 'input');
    expect(box.props.type).toBeUndefined();
    expect(box.props.placeholder).toBe(t('wishlists.eGLegoBotanicalsSet'));
    change(box, '  Roller skates ');
    expect(field(screen(), LABEL.title, 'input').props.value).toBe('  Roller skates ');
    await submit(form(screen()));

    expect(wishTitled('Roller skates')).toMatchObject({ member_id: ADA, url: null, price: null, priority: 'medium', notes: null });
    expect(titles(screen())).toEqual(['Kite', 'Roller skates', 'Mug']);
  });
});

describe('the Link field', () => {
  it('is a URL box under that label; the address typed is saved trimmed as the wish\'s link and opens from the card', async () => {
    const open = await openAdd();
    change(field(open, LABEL.title, 'input'), 'Roller skates');
    const box = field(screen(), LABEL.link, 'input');
    expect(box.props.type).toBe('url');
    change(box, ' https://shop.example/skates ');
    expect(field(screen(), LABEL.link, 'input').props.value).toBe(' https://shop.example/skates ');
    await submit(form(screen()));

    expect(wishTitled('Roller skates')).toMatchObject({ url: 'https://shop.example/skates' });
    expect(byName(card(screen(), 'Roller skates'), t('wishlists.view'), 'a').props.href).toBe('https://shop.example/skates');
  });

  it('clears the wish\'s link when it is emptied on an edit', async () => {
    await click(byName(card(screen(), 'Kite'), t('wishlists.edit'), 'button'));
    change(field(screen(), LABEL.link, 'input'), '');
    await submit(form(screen()));

    expect(wish('w-kite')).toMatchObject({ url: null, title: 'Kite' });
    expect(allByName(card(screen(), 'Kite'), t('wishlists.view'), 'a')).toHaveLength(0);
  });
});

describe('the Approx. price field', () => {
  it('is a number box in cents steps from zero; the amount typed is saved as a number and shown on the card', async () => {
    const open = await openAdd();
    change(field(open, LABEL.title, 'input'), 'Roller skates');
    const box = field(screen(), LABEL.price, 'input');
    expect(box.props).toMatchObject({ type: 'number', inputMode: 'decimal', min: 0, step: '0.01' });
    change(box, '45.5');
    expect(field(screen(), LABEL.price, 'input').props.value).toBe('45.5');
    await submit(form(screen()));

    expect(wishTitled('Roller skates')).toMatchObject({ price: 45.5 });
    expect(text(card(screen(), 'Roller skates'))).toContain('45.5');
  });

  it('clears the wish\'s price when it is emptied on an edit', async () => {
    await click(byName(card(screen(), 'Kite'), t('wishlists.edit'), 'button'));
    change(field(screen(), LABEL.price, 'input'), '');
    await submit(form(screen()));

    expect(wish('w-kite')).toMatchObject({ price: null, title: 'Kite' });
    expect(text(card(screen(), 'Kite'))).not.toContain('24.5');
  });
});

describe('the Priority picker', () => {
  it('offers the three priorities under that label; the one picked is saved and badges the card', async () => {
    const open = await openAdd();
    change(field(open, LABEL.title, 'input'), 'Roller skates');
    const picker = field(screen(), LABEL.priority, 'select');
    expect(nodes(picker).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]))
      .toEqual([['low', 'Nice to have'], ['medium', 'Would love'], ['high', 'Really want']]);
    change(picker, 'low');
    expect(field(screen(), LABEL.priority, 'select').props.value).toBe('low');
    await submit(form(screen()));

    expect(wishTitled('Roller skates')).toMatchObject({ priority: 'low' });
    const after = screen();
    expect(text(card(after, 'Roller skates'))).toContain('Nice to have');
    // Low priority sorts after the high-priority kite and, by title, after the mug.
    expect(titles(after)).toEqual(['Kite', 'Mug', 'Roller skates']);
  });
});

describe('the Notes box', () => {
  it('is a text area under that label; what is typed is saved trimmed as the wish\'s notes and shown on the card', async () => {
    const open = await openAdd();
    change(field(open, LABEL.title, 'input'), 'Roller skates');
    const box = field(screen(), LABEL.notes, 'textarea');
    expect(box.props.placeholder).toBe(t('wishlists.sizeColorAnyDetails'));
    change(box, ' Size 38, teal\n');
    expect(field(screen(), LABEL.notes, 'textarea').props.value).toBe(' Size 38, teal\n');
    await submit(form(screen()));

    expect(wishTitled('Roller skates')).toMatchObject({ notes: 'Size 38, teal' });
    expect(text(card(screen(), 'Roller skates'))).toContain('Size 38, teal');
  });
});

describe('the Cancel button in the dialog', () => {
  it('is a plain button that closes the dialog without saving, and the next Add starts blank', async () => {
    const open = await openAdd();
    change(field(open, LABEL.title, 'input'), 'Telescope');
    const cancel = byName(form(screen()), t('wishlists.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);

    expect(dialogs(screen())).toHaveLength(0);
    expect(writes()).toEqual([]);
    expect(db.table('wishlist_items')).toHaveLength(5);
    expect(field(await openAdd(), LABEL.title, 'input').props.value).toBe('');
  });
});

describe('the dialog\'s submit button', () => {
  it('is the form\'s submit, reads Add wish, and reads Saving… and is disabled while the write is in flight', async () => {
    const open = await openAdd();
    change(field(open, LABEL.title, 'input'), 'Telescope');
    const idle = submitButton(screen());
    expect(idle.props.type).toBe('submit');
    expect(text(idle)).toBe('Add wish');
    expect(idle.props.disabled).toBe(false);

    const during: { label: string; disabled: unknown }[] = [];
    h.fault = (_table, calls) => {
      if (calls.includes('insert')) { const busy = submitButton(screen()); during.push({ label: text(busy), disabled: busy.props.disabled }); }
      return null;
    };
    await submit(form(screen()));

    expect(during).toEqual([{ label: 'Saving…', disabled: true }]);
    expect(wishTitled('Telescope')).toMatchObject({ member_id: ADA });
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('shows the database\'s refusal, keeps the dialog open with what was typed, and can be pressed again', async () => {
    const open = await openAdd();
    change(field(open, LABEL.title, 'input'), 'Telescope');
    h.fault = (_table, calls) => (calls.includes('insert') ? { message: 'permission denied for table wishlist_items', code: '42501' } : null);
    await submit(form(screen()));

    expect(db.table('wishlist_items')).toHaveLength(5);
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toHaveLength(1);
    const after = screen();
    dialog(after, t('dialogTitle.addAWish'));
    expect(field(after, LABEL.title, 'input').props.value).toBe('Telescope');
    expect(submitButton(after).props.disabled).toBe(false);
    expect(text(submitButton(after))).toBe('Add wish');

    h.fault = null;
    await submit(form(after));
    expect(wishTitled('Telescope')).toMatchObject({ member_id: ADA });
    expect(titles(screen())).toEqual(['Kite', 'Telescope', 'Mug']);
  });
});
