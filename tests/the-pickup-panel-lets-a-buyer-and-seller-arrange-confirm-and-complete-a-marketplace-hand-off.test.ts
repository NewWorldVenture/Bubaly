// components/marketplace/handoff-panel.tsx — the pickup & hand-off panel the
// Orders page renders per order (app/(app)/marketplace/orders/page.tsx). With
// no pickup (or a cancelled one) it offers "Arrange pickup", which opens the
// propose form: a meet-time chip or a typed date and time, a safe-spot chip or
// a typed place, and a note. A proposed pickup is confirmed by the OTHER party,
// rescheduled or cancelled; a confirmed one shows the code to the confirmer and
// a code box to the proposer, who finishes the hand-off with it.
//
// The REAL HandoffPanel (and its ProposeForm and CompleteForm), rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// four server actions, the router, the toast, the confirm dialog and the
// locale provider (the real en-US catalogue).
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { SAFE_SPOTS, suggestedMeetTimes } from '@/lib/marketplace/handoff';
import { allByName, byName, change, click, has, nodes, render, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const spies = vi.hoisted(() => ({
  propose: vi.fn(),
  confirm: vi.fn(),
  cancel: vi.fn(),
  complete: vi.fn(),
  refresh: vi.fn(),
  asked: [] as { title: string; body?: string; confirmLabel?: string; cancelLabel?: string }[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: (typeof spies.asked)[number]) => { spies.asked.push(request); return h.confirmAnswer; },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: spies.refresh, push: () => {}, replace: () => {} }) }));
vi.mock('@/app/(app)/marketplace/handoff/actions', () => ({
  proposeHandoffAction: spies.propose,
  confirmHandoffAction: spies.confirm,
  cancelHandoffAction: spies.cancel,
  completeHandoffAction: spies.complete,
}));

const { HandoffPanel } = await import('@/components/marketplace/handoff-panel');
type Props = Parameters<typeof HandoffPanel>[0];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const PROPOSED = {
  status: 'proposed' as const, proposerRole: 'seller' as const, meetAt: '2026-10-24T17:00:00.000Z',
  locationLabel: 'Public library', locationKind: 'public_spot' as const, confirmCode: null,
  notes: 'Blue car by the door', hasCalendar: false,
};
const CONFIRMED = { ...PROPOSED, status: 'confirmed' as const, confirmCode: 'K7Q4MZ', hasCalendar: true };

let props: Props;
const view = (overrides: Partial<Props> = {}) => {
  props = { ...props, ...overrides };
  return render(h.hooks, createElement(HandoffPanel, props));
};
const input = (tree: ReturnType<typeof view>, placeholderKey: string): Node => {
  const found = nodes(tree).filter((n) => n.type === 'input' && n.props.placeholder === t(placeholderKey));
  expect(found).toHaveLength(1);
  return found[0];
};
const selected = (node: Node) => String(node.props.className).includes('border-brand bg-brand/10');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 15:00 UTC is before 4 pm in UTC, Los Angeles and Tokyo alike, so the
  // propose form offers the same four slots in every zone this runs in.
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  h.confirmAnswer = true;
  spies.asked.length = 0;
  for (const spy of [spies.propose, spies.confirm, spies.cancel, spies.complete, spies.refresh]) spy.mockReset();
  spies.propose.mockResolvedValue({ ok: true });
  spies.confirm.mockResolvedValue({ ok: true, data: { code: 'K7Q4MZ' } });
  spies.cancel.mockResolvedValue({ ok: true });
  spies.complete.mockResolvedValue({ ok: true, data: { loanStarted: false } });
  props = { orderId: 'order-1', viewerRole: 'buyer', handoff: null };
});
afterEach(() => { vi.useRealTimers(); });

describe('with no pickup arranged', () => {
  it('CONTROL-A3C99D1B1774 the Arrange pickup button opens the propose form, also after a cancelled pickup', async () => {
    let tree = view();
    expect(has(tree, t('handoff.proposePickup'))).toBe(false);
    const arrange = byName(tree, t('handoff.arrangePickup'), 'button');
    await click(arrange);
    tree = view();
    expect(byName(tree, t('handoff.proposePickup'), 'button')).toBeTruthy();
    expect(has(tree, t('handoff.when'))).toBe(true);
    expect(has(tree, t('handoff.safeMeetupSpot'))).toBe(true);

    // A cancelled pickup is offered again the same way.
    resetHookSlots(h.hooks);
    tree = view({ handoff: { ...PROPOSED, status: 'cancelled' } });
    expect(has(tree, 'Pickup cancelled')).toBe(false);
    await click(byName(tree, t('handoff.arrangePickup'), 'button'));
    expect(byName(view(), t('handoff.proposePickup'), 'button')).toBeTruthy();
    expect(spies.propose).not.toHaveBeenCalled();
  });
});

describe('the propose form', () => {
  const open = async () => {
    await click(byName(view(), t('handoff.arrangePickup'), 'button'));
  };

  it('CONTROL-2966B6815AFA CONTROL-668E3CB72F3E the Propose pickup button sends the defaults (first slot, first safe spot), toasts, refreshes and closes the form', async () => {
    const times = suggestedMeetTimes();
    expect(times).toHaveLength(4);
    await open();
    let tree = view();
    const proposeButton = byName(tree, t('handoff.proposePickup'), 'button');
    expect(proposeButton.props.disabled).toBe(false);
    await click(proposeButton);
    expect(spies.propose).toHaveBeenCalledTimes(1);
    expect(spies.propose).toHaveBeenCalledWith({
      orderId: 'order-1', meetAtIso: times[0].iso, locationLabel: SAFE_SPOTS[0].label, locationKind: 'public_spot', notes: '',
    });
    expect(h.toasts.success).toEqual([t('handoffPanel.pickupProposedWaitingForConfirmation')]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);
    tree = view();
    expect(has(tree, t('handoff.proposePickup'))).toBe(false);

    // The refreshed page passes the stored pickup down: the screen shows it.
    tree = view({ viewerRole: 'seller', handoff: PROPOSED });
    expect(has(tree, 'Pickup proposed')).toBe(true);
    expect(has(tree, 'Public library')).toBe(true);
  });

  it('CONTROL-668E3CB72F3E a refused proposal shows the server’s error and keeps the form open', async () => {
    spies.propose.mockResolvedValue({ ok: false, error: 'This order is closed.' });
    await open();
    await click(byName(view(), t('handoff.proposePickup'), 'button'));
    expect(h.toasts.error).toEqual(['This order is closed.']);
    expect(h.toasts.success).toEqual([]);
    expect(spies.refresh).not.toHaveBeenCalled();
    expect(byName(view(), t('handoff.proposePickup'), 'button')).toBeTruthy();
  });

  it('CONTROL-C27D0549028C a meet-time chip picks that slot, is shown selected, and is what gets proposed', async () => {
    const times = suggestedMeetTimes();
    await open();
    let tree = view();
    expect(selected(byName(tree, times[0].label, 'button'))).toBe(true);
    expect(selected(byName(tree, times[2].label, 'button'))).toBe(false);
    await click(byName(tree, times[2].label, 'button'));
    tree = view();
    expect(selected(byName(tree, times[2].label, 'button'))).toBe(true);
    expect(selected(byName(tree, times[0].label, 'button'))).toBe(false);
    expect(times[2].iso).not.toBe(times[0].iso);
    await click(byName(tree, t('handoff.proposePickup'), 'button'));
    expect(spies.propose).toHaveBeenCalledWith(expect.objectContaining({ meetAtIso: times[2].iso }));
  });

  it('CONTROL-19E43CD850B0 the When date-and-time field overrides the chips, and a chip clicked after clears it', async () => {
    const times = suggestedMeetTimes();
    await open();
    let tree = view();
    const when = byName(tree, t('handoff.when'), 'input');
    expect(when.props.type).toBe('datetime-local');
    expect(when.props.value).toBe('');
    change(when, '2026-11-02T09:30');
    tree = view();
    expect(byName(tree, t('handoff.when'), 'input').props.value).toBe('2026-11-02T09:30');
    // No chip reads as chosen while a typed time stands.
    for (const slot of times) expect(selected(byName(tree, slot.label, 'button'))).toBe(false);
    // Refused once, so the same form (and its typed time) stays open for the chip below.
    spies.propose.mockResolvedValueOnce({ ok: false, error: 'Try again.' });
    await click(byName(tree, t('handoff.proposePickup'), 'button'));
    const sent = spies.propose.mock.calls[0][0].meetAtIso as string;
    expect(times.map((slot) => slot.iso)).not.toContain(sent);
    // The typed wall-clock time on this device, whatever its zone.
    const at = new Date(sent);
    expect([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()]).toEqual([2026, 10, 2, 9, 30]);

    // A chip picked afterwards empties the typed time and wins.
    await click(byName(view(), times[1].label, 'button'));
    tree = view();
    expect(byName(tree, t('handoff.when'), 'input').props.value).toBe('');
    await click(byName(tree, t('handoff.proposePickup'), 'button'));
    expect(spies.propose.mock.calls[1][0].meetAtIso).toBe(times[1].iso);
  });

  it('CONTROL-F288E6FA5CCE a safe-spot chip carries its hint and proposes that public spot', async () => {
    await open();
    let tree = view();
    const library = byName(tree, SAFE_SPOTS[2].label, 'button');
    expect(library.props.title).toBe(SAFE_SPOTS[2].hint);
    expect(selected(library)).toBe(false);
    await click(library);
    tree = view();
    expect(selected(byName(tree, SAFE_SPOTS[2].label, 'button'))).toBe(true);
    expect(selected(byName(tree, SAFE_SPOTS[0].label, 'button'))).toBe(false);
    // Refused once, so the same form (and its typed place) stays open for the chip below.
    spies.propose.mockResolvedValueOnce({ ok: false, error: 'Try again.' });
    await click(byName(tree, t('handoff.proposePickup'), 'button'));
    expect(spies.propose).toHaveBeenCalledWith(expect.objectContaining({ locationLabel: SAFE_SPOTS[2].label, locationKind: 'public_spot' }));
  });

  it('CONTROL-F2A0FB3EE4AA the typed place is proposed trimmed as an "other" spot, and a chip clicked after replaces it', async () => {
    await open();
    let tree = view();
    const place = input(tree, 'handoff.orTypeASpecificPlace');
    expect(place.props.value).toBe('');
    change(place, '  Oak Street park gate  ');
    tree = view();
    expect(input(tree, 'handoff.orTypeASpecificPlace').props.value).toBe('  Oak Street park gate  ');
    expect(selected(byName(tree, SAFE_SPOTS[0].label, 'button'))).toBe(false);
    // Refused once, so the same form (and its typed place) stays open for the chip below.
    spies.propose.mockResolvedValueOnce({ ok: false, error: 'Try again.' });
    await click(byName(tree, t('handoff.proposePickup'), 'button'));
    expect(spies.propose.mock.calls[0][0]).toMatchObject({ locationLabel: 'Oak Street park gate', locationKind: 'other' });

    await click(byName(view(), SAFE_SPOTS[3].label, 'button'));
    tree = view();
    expect(input(tree, 'handoff.orTypeASpecificPlace').props.value).toBe('');
    await click(byName(tree, t('handoff.proposePickup'), 'button'));
    expect(spies.propose.mock.calls[1][0]).toMatchObject({ locationLabel: SAFE_SPOTS[3].label, locationKind: 'public_spot' });
  });

  it('CONTROL-5A3F8305CD23 the note field sends what was typed with the proposal', async () => {
    await open();
    let tree = view();
    const note = input(tree, 'handoff.noteOptionalEGIllBe');
    expect(note.props.value).toBe('');
    change(note, 'I’ll be in a green van');
    tree = view();
    expect(input(tree, 'handoff.noteOptionalEGIllBe').props.value).toBe('I’ll be in a green van');
    await click(byName(tree, t('handoff.proposePickup'), 'button'));
    expect(spies.propose).toHaveBeenCalledWith(expect.objectContaining({ notes: 'I’ll be in a green van' }));
  });

  it('CONTROL-60D7052A445D the form’s Cancel closes it without proposing anything', async () => {
    await open();
    const tree = view();
    await click(byName(tree, t('handoff.cancel'), 'button'));
    const after = view();
    expect(has(after, t('handoff.proposePickup'))).toBe(false);
    expect(byName(after, t('handoff.arrangePickup'), 'button')).toBeTruthy();
    expect(spies.propose).not.toHaveBeenCalled();
  });
});

describe('a proposed pickup', () => {
  it('CONTROL-0FD9A7962EA4 Confirm pickup is offered to the other party only and confirms the time and place shown', async () => {
    // The proposer waits.
    const proposer = view({ viewerRole: 'seller', handoff: PROPOSED });
    expect(allByName(proposer, t('handoff.confirmPickup'), 'button')).toHaveLength(0);
    expect(has(proposer, t('handoff.waitingFor'))).toBe(true);

    resetHookSlots(h.hooks);
    const tree = view({ viewerRole: 'buyer', handoff: PROPOSED });
    expect(has(tree, 'Blue car by the door')).toBe(true);
    expect(has(tree, t('handoff.publicMonitoredSpotTheSafeWay'))).toBe(true);
    const confirmButton = byName(tree, t('handoff.confirmPickup'), 'button');
    expect(confirmButton.props.disabled).toBe(false);
    await click(confirmButton);
    expect(spies.confirm).toHaveBeenCalledWith('order-1', { meetAt: PROPOSED.meetAt, locationLabel: 'Public library' });
    expect(h.toasts.success).toEqual([t('handoffPanel.confirmedAddedToYourCalendar')]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);

    // The refreshed page carries the confirmed pickup and its code.
    const after = view({ handoff: CONFIRMED });
    expect(has(after, 'Pickup confirmed')).toBe(true);
    expect(has(after, 'K7Q4MZ')).toBe(true);
  });

  it('CONTROL-0FD9A7962EA4 a refused confirmation shows the server’s error and does not refresh', async () => {
    spies.confirm.mockResolvedValue({ ok: false, error: t('handoff.pickupChangedRefresh') });
    await click(byName(view({ handoff: PROPOSED }), t('handoff.confirmPickup'), 'button'));
    expect(h.toasts.error).toEqual([t('handoff.pickupChangedRefresh')]);
    expect(h.toasts.success).toEqual([]);
    expect(spies.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-E50A62CF176E Reschedule reopens the propose form and its proposal goes to the same order', async () => {
    const tree = view({ viewerRole: 'seller', handoff: PROPOSED });
    const reschedule = byName(tree, t('handoff.reschedule'), 'button');
    expect(reschedule.props.disabled).toBe(false);
    await click(reschedule);
    let form = view();
    expect(has(form, 'Pickup proposed')).toBe(false);
    await click(byName(form, SAFE_SPOTS[1].label, 'button'));
    form = view();
    await click(byName(form, t('handoff.proposePickup'), 'button'));
    expect(spies.propose).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'order-1', locationLabel: SAFE_SPOTS[1].label }));
    // Closed again, back to the pickup it shows.
    expect(has(view(), 'Pickup proposed')).toBe(true);
  });

  it('CONTROL-E25A4F6540D6 Cancel calls off the proposed pickup and says so; a refusal is shown', async () => {
    const tree = view({ viewerRole: 'seller', handoff: PROPOSED });
    const cancel = byName(tree, t('handoff.cancel'), 'button');
    expect(cancel.props.disabled).toBe(false);
    await click(cancel);
    expect(spies.cancel).toHaveBeenCalledWith('order-1');
    expect(h.toasts.success).toEqual([t('handoffPanel.pickupCancelled')]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);
    // The refreshed page passes the cancelled pickup: Arrange pickup again.
    expect(byName(view({ handoff: { ...PROPOSED, status: 'cancelled' } }), t('handoff.arrangePickup'), 'button')).toBeTruthy();

    resetHookSlots(h.hooks);
    spies.cancel.mockResolvedValue({ ok: false, error: t('handoff.couldNotCancelThePickup') });
    await click(byName(view({ handoff: PROPOSED }), t('handoff.cancel'), 'button'));
    expect(h.toasts.error).toEqual([t('handoff.couldNotCancelThePickup')]);
  });
});

describe('a confirmed pickup', () => {
  it('shows the code to the confirmer only, and the code box to the proposer only', () => {
    const holder = view({ viewerRole: 'buyer', handoff: CONFIRMED });
    expect(has(holder, 'K7Q4MZ')).toBe(true);
    expect(has(holder, t('handoff.addedToYourFamilyCalendar'))).toBe(true);
    expect(nodes(holder).filter((n) => n.type === 'input')).toHaveLength(0);
    resetHookSlots(h.hooks);
    const proposer = view({ viewerRole: 'seller', handoff: CONFIRMED });
    expect(has(proposer, 'K7Q4MZ')).toBe(false);
    expect(input(proposer, 'handoff.enterCodeToComplete')).toBeTruthy();
  });

  it('CONTROL-0EF3221261D2 CONTROL-BF0F8C1C4163 CONTROL-1BE8421BFB67 the proposer types the code and Complete finishes the order', async () => {
    let tree = view({ viewerRole: 'seller', handoff: CONFIRMED });
    const code = input(tree, 'handoff.enterCodeToComplete');
    expect(code.props.value).toBe('');
    change(code, 'k7q-4mz');
    tree = view();
    expect(input(tree, 'handoff.enterCodeToComplete').props.value).toBe('k7q-4mz');
    const complete = byName(tree, t('handoff.complete'), 'button');
    expect(complete.props.disabled).toBe(false);
    await click(complete);
    expect(spies.complete).toHaveBeenCalledWith({ orderId: 'order-1', code: 'k7q-4mz' });
    expect(h.toasts.success).toEqual([t('handoffPanel.handedOffOrderComplete')]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);
    expect(has(view({ handoff: { ...CONFIRMED, status: 'completed' } }), 'Handed off')).toBe(true);
  });

  it('CONTROL-1BE8421BFB67 Complete with no code asks for it and sends nothing; a wrong code shows the server’s error', async () => {
    const tree = view({ viewerRole: 'seller', handoff: CONFIRMED });
    await click(byName(tree, t('handoff.complete'), 'button'));
    expect(spies.complete).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('handoffPanel.enterTheHandOffCode')]);

    spies.complete.mockResolvedValue({ ok: false, error: 'That code doesn’t match.' });
    change(input(view(), 'handoff.enterCodeToComplete'), 'WRONG1');
    await click(byName(view(), t('handoff.complete'), 'button'));
    expect(spies.complete).toHaveBeenCalledWith({ orderId: 'order-1', code: 'WRONG1' });
    expect(h.toasts.error).toEqual([t('handoffPanel.enterTheHandOffCode'), 'That code doesn’t match.']);
    expect(spies.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-0EF3221261D2 on a rent or borrow the code button says Confirm pickup and starts the loan', async () => {
    const tree = view({ viewerRole: 'seller', handoff: CONFIRMED, loan: true });
    expect(allByName(tree, t('handoff.complete'), 'button')).toHaveLength(0);
    change(input(tree, 'handoff.enterCodeToComplete'), 'K7Q4MZ');
    await click(byName(view(), t('handoff.confirmPickup'), 'button'));
    expect(spies.complete).toHaveBeenCalledWith({ orderId: 'order-1', code: 'K7Q4MZ' });
    expect(h.toasts.success).toEqual([t('handoffPanel.pickedUpLoanStarted')]);
  });

  it('CONTROL-1BB239EFC340 Cancel pickup calls off a confirmed pickup and says so', async () => {
    const tree = view({ viewerRole: 'buyer', handoff: CONFIRMED });
    const cancel = byName(tree, t('handoff.cancelPickup'), 'button');
    expect(cancel.props.disabled).toBe(false);
    await click(cancel);
    expect(spies.cancel).toHaveBeenCalledWith('order-1');
    expect(h.toasts.success).toEqual([t('handoffPanel.pickupCancelled')]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('cancelling a pickup', () => {
  const question = () => ({
    title: t('handoff.cancelThisPickup'), body: t('handoff.cancelPickupBody'),
    confirmLabel: t('handoff.cancelPickup'), cancelLabel: t('handoff.keepPickup'),
  });

  it('CONTROL-E25A4F6540D6 CONTROL-1BB239EFC340 Cancel and Cancel pickup ask first, and keeping the pickup cancels nothing', async () => {
    // A proposed pickup's Cancel.
    h.confirmAnswer = false;
    await click(byName(view({ viewerRole: 'seller', handoff: PROPOSED }), t('handoff.cancel'), 'button'));
    expect(spies.asked).toEqual([question()]);
    expect(spies.cancel).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    expect(has(view(), 'Pickup proposed')).toBe(true);

    // A confirmed pickup's Cancel pickup: the code and calendar event are at stake.
    resetHookSlots(h.hooks);
    await click(byName(view({ viewerRole: 'buyer', handoff: CONFIRMED }), t('handoff.cancelPickup'), 'button'));
    expect(spies.asked).toEqual([question(), question()]);
    expect(spies.cancel).not.toHaveBeenCalled();
    expect(has(view(), 'K7Q4MZ')).toBe(true);

    // Agreeing goes ahead, once.
    h.confirmAnswer = true;
    await click(byName(view(), t('handoff.cancelPickup'), 'button'));
    expect(spies.asked).toHaveLength(3);
    expect(spies.cancel).toHaveBeenCalledTimes(1);
    expect(spies.cancel).toHaveBeenCalledWith('order-1');
    expect(h.toasts.success).toEqual([t('handoffPanel.pickupCancelled')]);
  });

  it('the cancel question is real copy in every shipped language', () => {
    const keys = ['handoff.cancelThisPickup', 'handoff.cancelPickupBody', 'handoff.keepPickup'];
    for (const key of keys) expect(t(key), key).not.toBe(key);
    const locales = ['de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'];
    expect(locales).toHaveLength(6);
    for (const locale of locales) {
      const catalogue = JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
      for (const key of keys) {
        expect(catalogue[key], `${locale} ${key}`).toBeTruthy();
        expect(catalogue[key], `${locale} ${key}`).not.toBe(SOURCE_MESSAGES[key]);
      }
    }
  });
});
