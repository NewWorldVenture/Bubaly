// components/modules/trust-sharing-section.tsx — the Trust page's "Access &
// Sharing" tab (mounted by components/modules/trust-module.tsx). A manager taps
// a plain-language preset ("Babysitter tonight"), picks who hands over and who
// receives, reads the expiry preview and shares; the server action writes a
// real, expiring delegation and the page re-reads it.
//
// The real TrustSharingSection and SharePresetModal, rendered with
// tests/helpers/module-harness.tsx. Only the server action, the router and the
// UI primitives are module boundaries here.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const share = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(app)/dashboard/trust/actions', () => ({ createSharingPresetAction: share }));

const { TrustSharingSection } = await import('@/components/modules/trust-sharing-section');

// The first member is NOT a manager, so the "Handing over" default (the first
// parent or adult) and every value a test picks are distinguishable.
const MEMBERS = [
  { id: 'kid', name: 'Kit', role: 'child', color: null },
  { id: 'ada', name: 'Ada', role: 'parent', color: null },
  { id: 'ben', name: 'Ben', role: 'adult', color: null },
  { id: 'sam', name: 'Sam', role: 'caregiver', color: null },
];
const NOW = new Date('2026-12-18T15:00:00.000Z');

type Props = Parameters<typeof TrustSharingSection>[0];
function page(overrides: Partial<Props> = {}) {
  return render(h.hooks, createElement(TrustSharingSection, {
    members: MEMBERS, grants: [], delegations: [], canManage: true, ...overrides,
  }));
}

const dialogs = (tree: ReturnType<typeof page>) => nodes(tree).filter((n) => n.props.role === 'dialog');
const presetButton = (tree: ReturnType<typeof page>, label: string) => byName(tree, new RegExp(`^${label}`), 'button');
/** The select inside the <label> whose own text starts with `label`. */
function selectLabelled(tree: ReturnType<typeof page>, label: string): Node {
  const field = nodes(tree).find((n) => n.type === 'label' && text(n).startsWith(label));
  if (!field) throw new Error(`no field labelled ${label}`);
  const select = nodes(field.props.children as never).find((n) => n.type === 'select');
  if (!select) throw new Error(`no select in ${label}`);
  return select;
}
const options = (select: Node) => nodes(select.props.children as never).filter((n) => n.type === 'option').map((n) => text(n));

async function openPreset(label: string) {
  await click(presetButton(page(), label));
  return page();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.timeZone = 'America/New_York';
  share.mockReset().mockResolvedValue({ ok: true });
  router.refresh.mockReset();
});
afterEach(() => { vi.useRealTimers(); });

describe('the Access & Sharing section', () => {
  it('CONTROL-112F500F5F11 a preset card opens that preset (and only a manager sees the cards)', async () => {
    const tree = page();
    const cards = nodes(tree).filter((n) => n.type === 'button');
    expect(cards).toHaveLength(4);
    const grandparent = presetButton(tree, 'Grandparent this week');
    expect(grandparent.props.type).toBe('button');
    expect(text(grandparent)).toContain('This week: the calendar, lifts and photos.');
    expect(text(grandparent)).toContain('Lasts 7 days');
    expect(text(presetButton(tree, 'Babysitter tonight'))).toContain('Lasts 12 hours');
    expect(dialogs(tree)).toHaveLength(0);

    await click(grandparent);
    const open = page();
    expect(dialogs(open)).toHaveLength(1);
    expect(dialogs(open)[0].props['aria-label']).toBe('Grandparent this week');
    expect(has(open, 'Calendar · Transportation · Photos')).toBe(true);

    resetHookSlots(h.hooks);
    const viewer = page({ canManage: false });
    expect(nodes(viewer).filter((n) => n.type === 'button')).toHaveLength(0);
    expect(has(viewer, 'What each person can do')).toBe(true);
  });

  it('CONTROL-B4C4904B5C6A CONTROL-5469673ABC1D the preset dialog shows the preview and its own close removes it without sharing', async () => {
    const tree = await openPreset('Babysitter tonight');
    const [dialog] = dialogs(tree);
    expect(dialog.props['aria-label']).toBe('Babysitter tonight');
    expect(has(tree, 'They will be able to act in')).toBe(true);
    expect(has(tree, 'Calendar · Chores · Meal Planning')).toBe(true);
    // 12 hours after 15:00 UTC, read in the family's zone (New York).
    expect(text(tree)).toMatch(/Expires Dec 18, 10:00\sPM/);

    (dialog.props.onClose as () => void)();
    const closed = page();
    expect(dialogs(closed)).toHaveLength(0);
    expect(share).not.toHaveBeenCalled();
  });

  it('CONTROL-10E4967474FF the Handing over select picks who hands authority over, and the recipients never include them', async () => {
    const tree = await openPreset('Grandparent this week');
    const from = selectLabelled(tree, 'Handing over');
    expect(from.props.value).toBe('ada');
    expect(options(from)).toEqual(['Kit', 'Ada', 'Ben', 'Sam']);
    expect(options(selectLabelled(tree, 'Sharing with'))).toEqual(['Kit', 'Ben', 'Sam']);

    change(from, 'ben');
    const after = page();
    expect(selectLabelled(after, 'Handing over').props.value).toBe('ben');
    expect(options(selectLabelled(after, 'Sharing with'))).toEqual(['Kit', 'Ada', 'Sam']);

    await click(byName(after, 'Share access', 'button'));
    expect(share).toHaveBeenCalledWith({ presetKey: 'grandparent_this_week', fromMemberId: 'ben', toMemberId: 'kid' });
  });

  it('CONTROL-D05BB7B2251A the Sharing with select picks the recipient, and a sender switched onto them moves the choice on', async () => {
    const tree = await openPreset('School run this week');
    const to = selectLabelled(tree, 'Sharing with');
    expect(to.props.value).toBe('kid');
    change(to, 'sam');
    let now = page();
    expect(selectLabelled(now, 'Sharing with').props.value).toBe('sam');

    await click(byName(now, 'Share access', 'button'));
    expect(share).toHaveBeenLastCalledWith({ presetKey: 'school_run_this_week', fromMemberId: 'ada', toMemberId: 'sam' });

    // The sender becomes the person picked as recipient: the recipient box
    // cannot keep an impossible choice.
    resetHookSlots(h.hooks);
    now = await openPreset('School run this week');
    change(selectLabelled(now, 'Sharing with'), 'ben');
    change(selectLabelled(page(), 'Handing over'), 'ben');
    now = page();
    expect(selectLabelled(now, 'Sharing with').props.value).toBe('kid');
  });

  it('CONTROL-6732C30AF870 Cancel closes the dialog and shares nothing', async () => {
    const tree = await openPreset('Away for the weekend');
    const cancel = byName(tree, 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(page())).toHaveLength(0);
    expect(share).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-DDC814A4FF8B Share access writes the preset delegation, closes, refreshes the page and shows the share on screen', async () => {
    const tree = await openPreset('Babysitter tonight');
    change(selectLabelled(tree, 'Sharing with'), 'sam');
    const button = byName(page(), 'Share access', 'button');
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);

    await click(button);
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ presetKey: 'babysitter_tonight', fromMemberId: 'ada', toMemberId: 'sam' });
    expect(h.toasts.success).toEqual(['Access shared — it expires on its own.']);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(dialogs(page())).toHaveLength(0);

    // What router.refresh brings back: the server page reads the new row.
    const refreshed = page({
      delegations: [{ to_member_id: 'sam', domains: ['calendar', 'chores', 'meal_planning'], expires_at: '2026-12-19T03:00:00.000Z', revoked_at: null }],
    });
    const samRow = nodes(refreshed).find((n) => n.type === 'li' && text(n).startsWith('Sam'));
    expect(samRow).toBeDefined();
    expect(text(samRow!)).toMatch(/Shared with them nowCalendar · Chores · Meal Planning — until Dec 18, 10:00\sPM/);
  });

  it('CONTROL-DDC814A4FF8B Share access is disabled while the share runs and keeps the dialog open with the error when it fails', async () => {
    let answer: (value: unknown) => void = () => {};
    share.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const tree = await openPreset('Grandparent this week');
    const pending = (byName(tree, 'Share access', 'button').props.onClick as () => Promise<void>)();
    const busy = page();
    expect(byName(busy, 'Share access', 'button').props.disabled).toBe(true);
    // A second tap while busy does not send a second share.
    await (byName(busy, 'Share access', 'button').props.onClick as () => Promise<void>)();
    expect(share).toHaveBeenCalledTimes(1);

    answer({ ok: false, error: 'Only a parent or adult can share access.' });
    await pending;
    await settle();
    const after = page();
    expect(h.toasts.error).toEqual(['Only a parent or adult can share access.']);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(dialogs(after)).toHaveLength(1);
    expect(byName(after, 'Share access', 'button').props.disabled).toBe(false);

    // A failure with no message still says something.
    share.mockResolvedValueOnce({ ok: false });
    await click(byName(after, 'Share access', 'button'));
    expect(h.toasts.error.at(-1)).toBe('Could not share access.');
  });

  it('CONTROL-DDC814A4FF8B Share access is disabled when nobody is left to share with', async () => {
    resetHookSlots(h.hooks);
    const solo = [{ id: 'ada', name: 'Ada', role: 'parent', color: null }];
    await click(presetButton(page({ members: solo }), 'Babysitter tonight'));
    const tree = page({ members: solo });
    expect(options(selectLabelled(tree, 'Sharing with'))).toEqual([]);
    expect(byName(tree, 'Share access', 'button').props.disabled).toBe(true);
    expect(allByName(tree, 'Cancel', 'button')).toHaveLength(1);
  });
});
