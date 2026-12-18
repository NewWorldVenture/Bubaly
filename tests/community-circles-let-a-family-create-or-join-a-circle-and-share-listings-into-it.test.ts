// components/marketplace/community-module.tsx — the Community Circles page
// (/marketplace/community). A family starts a circle by name or joins one by
// invite code, picks one of its circles, copies the invite code, shares one of
// its own available listings into the circle, takes its own share back out,
// and leaves (or, as the founder, dissolves) the circle.
//
// The real CommunityModule, rendered with tests/helpers/module-harness.tsx.
// Only the module boundaries are mocked: the five circle server actions, the
// toast, the confirm primitive, the locale provider, next/link and the
// clipboard. The feed, the stats, the shareable-listing filter and the join
// code formatting are the real lib/marketplace/community.ts.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
type Result = { ok: true } | { ok: false; error: string };
const spies = vi.hoisted(() => ({
  createCircle: vi.fn(async (..._args: unknown[]): Promise<Result> => ({ ok: true })),
  joinCircle: vi.fn(async (..._args: unknown[]): Promise<Result> => ({ ok: true })),
  leaveCircle: vi.fn(async (..._args: unknown[]): Promise<Result> => ({ ok: true })),
  shareListing: vi.fn(async (..._args: unknown[]): Promise<Result> => ({ ok: true })),
  unshareListing: vi.fn(async (..._args: unknown[]): Promise<Result> => ({ ok: true })),
  asks: [] as { title: string; body?: string }[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { spies.asks.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/marketplace/community/actions', () => ({
  createCircleAction: spies.createCircle,
  joinCircleAction: spies.joinCircle,
  leaveCircleAction: spies.leaveCircle,
  shareListingAction: spies.shareListing,
  unshareListingAction: spies.unshareListing,
}));

const { CommunityModule } = await import('@/components/marketplace/community-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const US = h.app.familyId;
const THEM = 'fam-rivera';

const maple = { id: 'c-maple', name: 'Maple Street', emoji: '🍁', join_code: 'ABCDEFGH' };
const oak = { id: 'c-oak', name: 'Oak Class', emoji: '🌳', join_code: 'JKLMNPQR' };
const listing = (id: string, title: string, family: string, over: Record<string, unknown> = {}) => ({
  id, title, kind: 'sell', category: 'sports', condition: null, price_cents: 4_000, rent_period: null,
  status: 'available', family_id: family, ...over,
});
const mine = listing('l-scooter', 'Kick scooter', US);
const bike = listing('l-bike', 'Kids bike', US, { price_cents: 2_500 });
const sold = listing('l-sold', 'Old pram', US, { status: 'sold' });
const tent = listing('l-tent', 'Camping tent', THEM);
const books = listing('l-books', 'Reading books', THEM, { kind: 'free', price_cents: null });

type Props = Parameters<typeof CommunityModule>[0];
const fixture = (over: Partial<Props> = {}): Props => ({
  migrated: true,
  familyId: US,
  canManage: true,
  circles: [maple, oak],
  members: [
    { circle_id: maple.id, family_id: US, family_name: 'Us', role: 'member' },
    { circle_id: maple.id, family_id: THEM, family_name: 'The Riveras', role: 'owner' },
    { circle_id: oak.id, family_id: US, family_name: 'Us', role: 'owner' },
    { circle_id: oak.id, family_id: THEM, family_name: 'The Riveras', role: 'member' },
  ],
  shares: [
    { listing_id: mine.id, circle_id: maple.id, family_id: US, created_at: '2026-10-03T00:00:00Z' },
    { listing_id: tent.id, circle_id: maple.id, family_id: THEM, created_at: '2026-10-02T00:00:00Z' },
    { listing_id: books.id, circle_id: oak.id, family_id: THEM, created_at: '2026-10-04T00:00:00Z' },
  ],
  sharedListings: [mine, tent, books],
  myListings: [mine, bike, sold],
  ...over,
});

let props: Props;
const screen = () => render(h.hooks, createElement(CommunityModule, props));
const forms = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'form');
const byPlaceholder = (tree: ReactNode, placeholder: string) => {
  const found = nodes(tree).filter((n) => n.type === 'input' && n.props.placeholder === placeholder);
  expect(found).toHaveLength(1);
  return found[0];
};
const type = (field: Node, value: string) => (field.props.onChange as (e: unknown) => void)({ target: { value } });
const submitForm = async (form: Node) => {
  let prevented = false;
  await (form.props.onSubmit as (e: unknown) => unknown)({ preventDefault() { prevented = true; } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(prevented).toBe(true);
};
const submitButtonOf = (form: Node) => {
  const buttons = nodes(form.props.children as ReactNode).filter((n) => n.type === 'button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0].props.type).toBe('submit');
  return buttons[0];
};
const pickerButton = (tree: ReactNode, name: string) => {
  const found = nodes(tree).filter((n) => n.type === 'button' && n.props.type === undefined && text(n).includes(name));
  expect(found).toHaveLength(1);
  return found[0];
};
const header = (tree: ReactNode) => nodes(tree).find((n) => n.type === 'p' && String(n.props.className).includes('text-sm font-bold'));
const copyButton = (tree: ReactNode) => {
  const found = nodes(tree).filter((n) => n.type === 'button' && n.props.title === t('community.copyTheInviteCode'));
  expect(found).toHaveLength(1);
  return found[0];
};
const shareSelect = (tree: ReactNode) => {
  const found = nodes(tree).filter((n) => n.type === 'select' && n.props['aria-label'] === t('community.pickOneOfYourListingsTo'));
  expect(found).toHaveLength(1);
  return found[0];
};
const stopSharingButtons = (tree: ReactNode) =>
  nodes(tree).filter((n) => n.type === 'button' && n.props.title === t('communityModule.stopSharing'));

const writeText = vi.fn(async (_value: string) => undefined);
const nativeConfirm = vi.fn((_message?: string) => true);

beforeEach(() => {
  resetHookSlots(h.hooks);
  props = fixture();
  h.toasts = { success: [], error: [] };
  h.confirmAnswer = true;
  spies.asks.length = 0;
  for (const spy of [spies.createCircle, spies.joinCircle, spies.leaveCircle, spies.shareListing, spies.unshareListing]) {
    spy.mockReset().mockImplementation(async () => ({ ok: true }));
  }
  writeText.mockReset().mockImplementation(async () => undefined);
  nativeConfirm.mockReset().mockImplementation(() => true);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.stubGlobal('confirm', nativeConfirm);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the community circles page', () => {
  it('CONTROL-FC9FD8C79417 CONTROL-7ABDD501A496 CONTROL-91FF53B9E476 the start-a-circle form creates a circle with the typed name', async () => {
    let tree = screen();
    const [createForm] = forms(tree);
    const nameField = byPlaceholder(tree, t('community.startACircleEGMaple'));
    expect(nodes(createForm.props.children as ReactNode)).toContain(nameField);
    expect(nameField.props.maxLength).toBe(60);
    const create = submitButtonOf(createForm);
    expect(text(create).trim()).toBe(t('community.create'));
    expect(create.props.disabled).toBe(false);

    // A blank name does nothing.
    type(nameField, '   ');
    tree = screen();
    await submitForm(forms(tree)[0]);
    expect(spies.createCircle).not.toHaveBeenCalled();

    type(byPlaceholder(screen(), t('community.startACircleEGMaple')), 'Willow Lane walkers');
    tree = screen();
    expect(byPlaceholder(tree, t('community.startACircleEGMaple')).props.value).toBe('Willow Lane walkers');
    await submitForm(forms(tree)[0]);
    expect(spies.createCircle).toHaveBeenCalledTimes(1);
    expect(spies.createCircle).toHaveBeenCalledWith('Willow Lane walkers');
    expect(h.toasts.success).toEqual(['Circle created — share the invite code']);
    // The box empties for the next circle.
    expect(byPlaceholder(screen(), t('community.startACircleEGMaple')).props.value).toBe('');
  });

  it('CONTROL-FC9FD8C79417 a refused circle creation shows the action’s error and keeps the typed name', async () => {
    spies.createCircle.mockImplementation(async () => ({ ok: false, error: t('actions.onlyAParentGuardianCan16') }));
    type(byPlaceholder(screen(), t('community.startACircleEGMaple')), 'Willow Lane walkers');
    await submitForm(forms(screen())[0]);
    expect(spies.createCircle).toHaveBeenCalledWith('Willow Lane walkers');
    expect(h.toasts.error).toEqual([t('actions.onlyAParentGuardianCan16')]);
    expect(h.toasts.success).toEqual([]);
    // The name stays in the box, ready to try again.
    expect(byPlaceholder(screen(), t('community.startACircleEGMaple')).props.value).toBe('Willow Lane walkers');
  });

  it('CONTROL-D227A23C6562 CONTROL-38943D64F67D CONTROL-D43FE4CB1D75 the join form joins the circle whose code was typed', async () => {
    let tree = screen();
    const joinForm = forms(tree)[1];
    const codeField = byPlaceholder(tree, t('community.joinWithACodeAbcdEfgh'));
    expect(nodes(joinForm.props.children as ReactNode)).toContain(codeField);
    expect(codeField.props.maxLength).toBe(9);
    const join = submitButtonOf(joinForm);
    expect(text(join).trim()).toBe(t('community.join'));
    expect(join.props.disabled).toBe(false);

    type(codeField, '  ');
    await submitForm(forms(screen())[1]);
    expect(spies.joinCircle).not.toHaveBeenCalled();

    type(byPlaceholder(screen(), t('community.joinWithACodeAbcdEfgh')), 'stuv-wxyz');
    tree = screen();
    expect(byPlaceholder(tree, t('community.joinWithACodeAbcdEfgh')).props.value).toBe('stuv-wxyz');
    await submitForm(forms(tree)[1]);
    expect(spies.joinCircle).toHaveBeenCalledTimes(1);
    expect(spies.joinCircle).toHaveBeenCalledWith('stuv-wxyz');
    expect(spies.createCircle).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual(['Joined the circle 🎉']);
    expect(byPlaceholder(screen(), t('community.joinWithACodeAbcdEfgh')).props.value).toBe('');
  });

  it('CONTROL-D227A23C6562 a code that matches no circle shows the action’s error and keeps the code', async () => {
    spies.joinCircle.mockImplementation(async () => ({ ok: false, error: t('actions.noCircleFoundWithThat') }));
    type(byPlaceholder(screen(), t('community.joinWithACodeAbcdEfgh')), 'STUVWXYZ');
    await submitForm(forms(screen())[1]);
    expect(spies.joinCircle).toHaveBeenCalledWith('STUVWXYZ');
    expect(h.toasts.error).toEqual([t('actions.noCircleFoundWithThat')]);
    // The code stays in the box, so a one-letter slip is fixed, not retyped.
    expect(byPlaceholder(screen(), t('community.joinWithACodeAbcdEfgh')).props.value).toBe('STUVWXYZ');
  });

  it('CONTROL-91FF53B9E476 CONTROL-D43FE4CB1D75 Create and Join are disabled before the circles migration is applied', () => {
    props = fixture({ migrated: false, circles: [], members: [], shares: [], sharedListings: [] });
    const tree = screen();
    const [createForm, joinForm] = forms(tree);
    expect(submitButtonOf(createForm).props.disabled).toBe(true);
    expect(submitButtonOf(joinForm).props.disabled).toBe(true);
    expect(text(tree)).toContain('0176_marketplace_circles.sql');
  });

  it('CONTROL-07C01E4B1DFE the circle picker switches the page to the chosen circle', async () => {
    let tree = screen();
    expect(text(header(tree))).toContain('Maple Street');
    expect(text(copyButton(tree))).toContain('ABCD-EFGH');
    expect(text(tree)).toContain('Camping tent');
    expect(text(tree)).not.toContain('Reading books');
    expect(String(pickerButton(tree, 'Maple Street').props.className)).toContain('border-brand');

    await click(pickerButton(tree, 'Oak Class'));
    tree = screen();
    expect(text(header(tree))).toContain('Oak Class');
    expect(text(copyButton(tree))).toContain('JKLM-NPQR');
    expect(text(tree)).toContain('Reading books');
    expect(text(tree)).not.toContain('Camping tent');
    expect(String(pickerButton(tree, 'Oak Class').props.className)).toContain('border-brand');
    expect(String(pickerButton(tree, 'Maple Street').props.className)).not.toContain('border-brand bg-brand/15');

    await click(pickerButton(tree, 'Maple Street'));
    expect(text(header(screen()))).toContain('Maple Street');
  });

  it('CONTROL-B0F32330659D the invite code button copies the circle’s code in its display form', async () => {
    const button = copyButton(screen());
    expect(button.props.type).toBe('button');
    expect(text(button).trim()).toBe('ABCD-EFGH');
    await click(button);
    expect(writeText).toHaveBeenCalledWith('ABCD-EFGH');
    expect(h.toasts.success).toEqual([t('communityModule.inviteCodeCopied')]);

    writeText.mockImplementation(async () => { throw new Error('denied'); });
    await click(copyButton(screen()));
    expect(h.toasts.error).toEqual([t('communityModule.couldNotCopy')]);
  });

  it('CONTROL-A67A0B5AFDD0 Leave asks, then leaves the circle a member family joined', async () => {
    let tree = screen();
    const leave = byName(tree, 'Leave', 'button');
    expect(leave.props.type).toBe('button');

    nativeConfirm.mockImplementation(() => false);
    await click(leave);
    expect(nativeConfirm).toHaveBeenCalledWith('Leave Maple Street?');
    expect(spies.leaveCircle).not.toHaveBeenCalled();
    expect(text(header(screen()))).toContain('Maple Street');

    nativeConfirm.mockImplementation(() => true);
    await click(byName(screen(), 'Leave', 'button'));
    expect(spies.leaveCircle).toHaveBeenCalledWith(maple.id);
    expect(h.toasts.success).toEqual(['Left the circle']);
    tree = screen();
    expect(header(tree)).toBeUndefined();
  });

  it('CONTROL-A67A0B5AFDD0 the founding family’s parent or adult is offered Dissolve, and a child is not', async () => {
    let tree = screen();
    await click(pickerButton(tree, 'Oak Class'));
    tree = screen();
    const dissolve = byName(tree, 'Dissolve', 'button');
    await click(dissolve);
    expect(nativeConfirm).toHaveBeenCalledWith('You founded this circle — leaving dissolves it for everyone. Continue?');
    expect(spies.leaveCircle).toHaveBeenCalledWith(oak.id);
    expect(h.toasts.success).toEqual(['Circle dissolved']);
    expect(header(screen())).toBeUndefined();

    resetHookSlots(h.hooks);
    props = fixture({ canManage: false });
    tree = screen();
    await click(pickerButton(tree, 'Oak Class'));
    tree = screen();
    expect(nodes(tree).filter((n) => n.type === 'button' && /Dissolve|Leave/.test(text(n)))).toHaveLength(0);
  });

  it('CONTROL-6217A37331D8 CONTROL-BB792F502756 the share picker shares the chosen listing into the selected circle', async () => {
    let tree = screen();
    const select = shareSelect(tree);
    const options = nodes(select.props.children as ReactNode).filter((n) => n.type === 'option');
    // Only my own available listings not already shared here: the bike, not
    // the scooter (already shared) or the pram (sold).
    expect(options.map((o) => o.props.value)).toEqual(['', bike.id]);
    expect(text(options[1])).toContain('Kids bike');
    expect(text(options[1])).toBe('Kids bike — $25');

    const share = byName(tree, t('community.share'), 'button');
    expect(share.props.type).toBe('button');
    expect(share.props.disabled).toBe(true);

    type(select, bike.id);
    tree = screen();
    expect(shareSelect(tree).props.value).toBe(bike.id);
    const enabled = byName(tree, t('community.share'), 'button');
    expect(enabled.props.disabled).toBe(false);
    await click(enabled);
    expect(spies.shareListing).toHaveBeenCalledWith(bike.id, maple.id);
    expect(h.toasts.success).toEqual(['Shared with the circle']);
    expect(shareSelect(screen()).props.value).toBe('');
  });

  it('CONTROL-BB792F502756 sharing into the other circle sends that circle’s id, and a refusal is shown with the pick kept', async () => {
    spies.shareListing.mockImplementation(async () => ({ ok: false, error: t('community.couldNotShareTheListing') }));
    await click(pickerButton(screen(), 'Oak Class'));
    const select = shareSelect(screen());
    // In the Oak circle the scooter is shareable too: it is shared only into Maple.
    expect(nodes(select.props.children as ReactNode).filter((n) => n.type === 'option').map((o) => o.props.value))
      .toEqual(['', mine.id, bike.id]);
    type(select, mine.id);
    await click(byName(screen(), t('community.share'), 'button'));
    expect(spies.shareListing).toHaveBeenCalledWith(mine.id, oak.id);
    expect(h.toasts.error).toEqual([t('community.couldNotShareTheListing')]);
    expect(shareSelect(screen()).props.value).toBe(mine.id);
  });

  it('CONTROL-B6502DD0D6F2 Stop sharing asks, then takes my own listing back out of the circle', async () => {
    const tree = screen();
    // Only my own share carries the button; the Riveras' tent does not.
    const buttons = stopSharingButtons(tree);
    expect(buttons).toHaveLength(1);
    const article = nodes(tree).find((n) => n.type === 'article' && nodes(n.props.children as ReactNode).includes(buttons[0]));
    expect(text(article)).toContain('Kick scooter');
    expect(buttons[0].props.type).toBe('button');
    expect(buttons[0].props.disabled).toBe(false);

    // It asks first, naming the listing; a No leaves it shared.
    h.confirmAnswer = false;
    await click(buttons[0]);
    expect(spies.asks).toEqual([{ title: t('confirm.removeNamed', { name: 'Kick scooter' }) }]);
    expect(spies.asks[0].title).toBe('Remove “Kick scooter”?');
    expect(spies.unshareListing).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);

    h.confirmAnswer = true;
    await click(stopSharingButtons(screen())[0]);
    expect(spies.asks).toHaveLength(2);
    expect(spies.unshareListing).toHaveBeenCalledWith(mine.id, maple.id);
    expect(h.toasts.success).toEqual(['Removed from the circle']);
  });

  it('CONTROL-A67A0B5AFDD0 a failed leave keeps the circle on screen with the error', async () => {
    spies.leaveCircle.mockImplementation(async () => ({ ok: false, error: t('community.couldNotLeaveTheCircle') }));
    await click(byName(screen(), 'Leave', 'button'));
    expect(spies.leaveCircle).toHaveBeenCalledWith(maple.id);
    expect(h.toasts.error).toEqual([t('community.couldNotLeaveTheCircle')]);
    const tree = screen();
    expect(text(header(tree))).toContain('Maple Street');
    expect(text(tree)).toContain('Kick scooter');
  });

  it('CONTROL-B6502DD0D6F2 a failed unshare shows the action’s error', async () => {
    spies.unshareListing.mockImplementation(async () => ({ ok: false, error: t('community.couldNotRemoveTheSharedListing') }));
    await click(stopSharingButtons(screen())[0]);
    expect(spies.unshareListing).toHaveBeenCalledWith(mine.id, maple.id);
    expect(h.toasts.error).toEqual([t('community.couldNotRemoveTheSharedListing')]);
  });
});
