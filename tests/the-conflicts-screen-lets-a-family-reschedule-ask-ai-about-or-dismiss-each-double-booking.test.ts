// components/family/conflict-resolver.tsx — the Conflicts screen's list of
// double-bookings. Every overlap is one card; each card offers a deterministic
// quick fix ("Apply & reschedule", which calls rescheduleEventAction), a request
// for AI ideas (POST /api/ai/resolve-conflict), and Dismiss. A resolved or
// dismissed card leaves the list, and when none is left the screen says so.
//
// The REAL ConflictResolver, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the server action, the network (fetch),
// the locale provider and the shared EmptyState (a plain host element).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, click, has, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { ConflictView } from '@/components/family/conflict-resolver';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ reschedule: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/dashboard/conflicts/actions', () => ({ rescheduleEventAction: action.reschedule }));

const { ConflictResolver } = await import('@/components/family/conflict-resolver');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
const APPLY = t('conflictResolver.applyAmpReschedule');
const ASK = t('conflictResolver.askAiForIdeas');
const DISMISS = t('conflictResolver.dismiss');

const SOCCER_PIANO: ConflictView = {
  key: 'soccer|piano',
  a: { id: 'ev-soccer', title: 'Soccer practice', whenLabel: 'Tue 5:00 PM – 5:45 PM', location: 'North field', assignee: 'Ada' },
  b: { id: 'ev-piano', title: 'Piano lesson', whenLabel: 'Tue 5:30 PM – 6:30 PM', location: null, assignee: 'Ben' },
  overlapLabel: '15 min overlap',
  quickFix: {
    eventId: 'ev-piano',
    label: 'Move Piano lesson after Soccer practice',
    startsAtIso: '2026-03-03T17:45:00.000Z',
    endsAtIso: '2026-03-03T18:45:00.000Z',
    newWhenLabel: 'Tue 5:45 PM – 6:45 PM',
    rendered: { startsAt: '2026-03-03T17:30:00.000Z', endsAt: '2026-03-03T18:30:00.000Z', allDay: false },
  },
  aiPayload: {
    a: { title: 'Soccer practice', starts_at: '2026-03-03T17:00:00.000Z', ends_at: '2026-03-03T17:45:00.000Z', location: 'North field' },
    b: { title: 'Piano lesson', starts_at: '2026-03-03T17:30:00.000Z', ends_at: '2026-03-03T18:30:00.000Z', location: null },
  },
};

// A weekly series is offered no quick fix by the page (it is changed on the calendar).
const DENTIST_SWIM: ConflictView = {
  key: 'dentist|swim',
  a: { id: 'ev-dentist', title: 'Dentist', whenLabel: 'Thu 3:00 PM – 4:00 PM', location: 'Main St', assignee: null },
  b: { id: 'ev-swim', title: 'Swim club', whenLabel: 'Thu 3:30 PM – 4:30 PM', location: null, assignee: null },
  overlapLabel: '30 min overlap',
  quickFix: null,
  aiPayload: {
    a: { title: 'Dentist', starts_at: '2026-03-05T15:00:00.000Z', ends_at: '2026-03-05T16:00:00.000Z', location: 'Main St' },
    b: { title: 'Swim club', starts_at: '2026-03-05T15:30:00.000Z', ends_at: '2026-03-05T16:30:00.000Z', location: null },
  },
};

const fetchMock = vi.fn();

function screen(conflicts: ConflictView[] = [SOCCER_PIANO, DENTIST_SWIM], partial = false): ReactNode {
  return render(h.hooks, createElement(ConflictResolver, { conflicts, partial }));
}

/** The card (the Card's host div) whose text names this event. */
function card(tree: ReactNode, title: string) {
  const cards = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).includes('glass-card'));
  const found = cards.find((node) => text(node).includes(title));
  if (!found) throw new Error(`no card for ${title}`);
  return found;
}

const cardCount = (tree: ReactNode) =>
  nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).includes('glass-card')).length;

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  action.reschedule.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the conflicts screen', () => {
  it('CONTROL-D64A096A1720 shows one card per double-booking with both events, and drops a card once it is resolved or dismissed', async () => {
    let tree = screen();
    expect(cardCount(tree)).toBe(2);
    const first = card(tree, 'Soccer practice');
    expect(has(first, 'Piano lesson')).toBe(true);
    expect(has(first, '15 min overlap')).toBe(true);
    expect(has(first, 'North field')).toBe(true);
    expect(has(first, 'Ada')).toBe(true);
    expect(has(first, 'Ben')).toBe(true);
    expect(has(first, t('conflictResolver.scheduleConflict'))).toBe(true);
    expect(has(first, `Move Piano lesson after Soccer practice ${t('conflictResolver.newTime')} Tue 5:45 PM – 6:45 PM.`)).toBe(true);
    const second = card(tree, 'Dentist');
    expect(has(second, 'Swim club')).toBe(true);
    // No quick fix for the series clash: its card has no Apply button.
    expect(allByName(second, APPLY, 'button')).toHaveLength(0);
    expect(allByName(tree, ASK, 'button')).toHaveLength(2);

    // Resolve the first (onResolved) — the list keeps only the second.
    action.reschedule.mockResolvedValue({ ok: true });
    await click(byName(card(tree, 'Soccer practice'), APPLY, 'button'));
    tree = screen();
    expect(cardCount(tree)).toBe(1);
    expect(has(tree, 'Soccer practice')).toBe(false);
    expect(has(tree, 'Dentist')).toBe(true);

    // Dismiss the second (onDismiss) — nothing is left, and the screen says so.
    await click(byName(card(tree, 'Dentist'), DISMISS, 'button'));
    tree = screen();
    expect(cardCount(tree)).toBe(0);
    expect(has(tree, t('conflictResolver.allConflictsHandled'))).toBe(true);
    expect(has(tree, t('conflictResolver.youVeResolvedOrDismissed'))).toBe(true);
  });

  it('says there are no conflicts, and only says it is not an all-clear when the check was partial', () => {
    expect(has(screen([]), t('conflictResolver.noScheduleConflicts'))).toBe(true);
    resetHookSlots(h.hooks);
    const partial = screen([], true);
    expect(has(partial, t('conflictResolver.noConflictsAmongTheEventsChecked'))).toBe(true);
    expect(has(partial, t('conflictResolver.notEveryEventWasChecked'))).toBe(true);
    expect(has(partial, t('conflictResolver.noScheduleConflicts'))).toBe(false);
  });

  it('CONTROL-D3887FEBD84C Apply & reschedule moves the quick-fix event to its new time with the rendered times, and the card leaves the list', async () => {
    action.reschedule.mockResolvedValue({ ok: true });
    let tree = screen();
    const apply = byName(card(tree, 'Soccer practice'), APPLY, 'button');
    expect(text(apply).trim()).toBe(APPLY);
    expect(apply.props.disabled).toBe(false);

    await click(apply);
    expect(action.reschedule).toHaveBeenCalledTimes(1);
    expect(action.reschedule).toHaveBeenCalledWith(
      'ev-piano',
      '2026-03-03T17:45:00.000Z',
      '2026-03-03T18:45:00.000Z',
      { startsAt: '2026-03-03T17:30:00.000Z', endsAt: '2026-03-03T18:30:00.000Z', allDay: false },
    );
    tree = screen();
    expect(has(tree, 'Soccer practice')).toBe(false);
    expect(has(tree, 'Dentist')).toBe(true);
  });

  it('CONTROL-D3887FEBD84C a refused reschedule keeps the card and shows the server reason, or a fallback when none came back', async () => {
    action.reschedule.mockResolvedValueOnce({ ok: false, error: 'That event changed since you opened this page.' });
    let tree = screen([SOCCER_PIANO]);
    await click(byName(tree, APPLY, 'button'));
    tree = screen([SOCCER_PIANO]);
    expect(cardCount(tree)).toBe(1);
    expect(has(tree, 'That event changed since you opened this page.')).toBe(true);
    expect(has(tree, t('conflictResolver.allConflictsHandled'))).toBe(false);

    action.reschedule.mockResolvedValueOnce({ ok: false });
    await click(byName(tree, APPLY, 'button'));
    tree = screen([SOCCER_PIANO]);
    expect(has(tree, 'That event changed since you opened this page.')).toBe(false);
    expect(has(tree, t('conflictResolver.couldNotReschedule'))).toBe(true);
    expect(cardCount(tree)).toBe(1);
  });

  it('CONTROL-87B7EC3BF5F9 Ask AI for ideas posts the two events, is busy while it waits, and lists the ideas in place of the button', async () => {
    let answer: (value: Response) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
    let tree = screen();
    const ask = byName(card(tree, 'Dentist'), ASK, 'button');
    expect(ask.props.disabled).toBe(false);

    const running = (ask.props.onClick as () => Promise<void>)();
    tree = screen();
    expect(byName(card(tree, 'Dentist'), ASK, 'button').props.disabled).toBe(true);
    // The other card's button is its own: it is not busy.
    expect(byName(card(tree, 'Soccer practice'), ASK, 'button').props.disabled).toBe(false);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/ai/resolve-conflict');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual(DENTIST_SWIM.aiPayload);

    answer(jsonResponse(200, { ideas: ['Move swim club to 5pm', 'Ask Grandma to drive to the dentist'] }));
    await running;
    await settle();
    tree = screen();
    const dentist = card(tree, 'Dentist');
    expect(has(dentist, t('conflictResolver.aiIdeas'))).toBe(true);
    expect(has(dentist, 'Move swim club to 5pm')).toBe(true);
    expect(has(dentist, 'Ask Grandma to drive to the dentist')).toBe(true);
    expect(allByName(dentist, ASK, 'button')).toHaveLength(0);
    // The other card still offers its own request.
    expect(allByName(card(tree, 'Soccer practice'), ASK, 'button')).toHaveLength(1);
  });

  it('CONTROL-87B7EC3BF5F9 Ask AI for ideas says so when the model had no suggestions', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { ideas: [] }));
    let tree = screen([DENTIST_SWIM]);
    await click(byName(tree, ASK, 'button'));
    tree = screen([DENTIST_SWIM]);
    expect(has(tree, t('conflictResolver.noSuggestionsReturned'))).toBe(true);
    expect(allByName(tree, ASK, 'button')).toHaveLength(0);
  });

  it('CONTROL-87B7EC3BF5F9 Ask AI for ideas shows the server reason on a refusal and leaves the button to try again', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(429, { error: 'Too many conflict-resolution requests.' }));
    let tree = screen([DENTIST_SWIM]);
    await click(byName(tree, ASK, 'button'));
    tree = screen([DENTIST_SWIM]);
    expect(has(tree, 'Too many conflict-resolution requests.')).toBe(true);
    const again = byName(tree, ASK, 'button');
    expect(again.props.disabled).toBe(false);

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { ideas: ['Swap the dentist to Friday'] }));
    await click(again);
    tree = screen([DENTIST_SWIM]);
    expect(has(tree, 'Too many conflict-resolution requests.')).toBe(false);
    expect(has(tree, 'Swap the dentist to Friday')).toBe(true);
  });

  it('CONTROL-55FDEFF95C64 Dismiss hides only that card and writes nothing', async () => {
    let tree = screen();
    const dismiss = byName(card(tree, 'Soccer practice'), DISMISS, 'button');
    expect(text(dismiss).trim()).toBe(DISMISS);
    await click(dismiss);
    tree = screen();
    expect(cardCount(tree)).toBe(1);
    expect(has(tree, 'Soccer practice')).toBe(false);
    expect(has(tree, 'Dentist')).toBe(true);
    expect(action.reschedule).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Apply & reschedule shows the could-not-reschedule message and keeps the card when the action itself fails', async () => {
    // A dropped connection or an expired session rejects the server action
    // instead of answering {ok:false}. That must read as a failed move on the
    // card, not vanish (or take the whole page down with it).
    action.reschedule.mockRejectedValueOnce(new Error('fetch failed'));
    let tree = screen([SOCCER_PIANO]);
    await click(byName(tree, APPLY, 'button'));
    tree = screen([SOCCER_PIANO]);
    expect(cardCount(tree)).toBe(1);
    expect(has(tree, t('conflictResolver.couldNotReschedule'))).toBe(true);
    expect(has(tree, t('conflictResolver.allConflictsHandled'))).toBe(false);
    // And the button is there to try again.
    action.reschedule.mockResolvedValueOnce({ ok: true });
    await click(byName(tree, APPLY, 'button'));
    tree = screen([SOCCER_PIANO]);
    expect(has(tree, t('conflictResolver.allConflictsHandled'))).toBe(true);
  });

  it('Ask AI for ideas blames the AI request, not the network, when the server answers with something that is not JSON', async () => {
    const notJson = (status: number) => ({
      ok: status >= 200 && status < 300, status,
      json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0'); },
    } as unknown as Response);
    fetchMock.mockResolvedValueOnce(notJson(502));
    let tree = screen([DENTIST_SWIM]);
    await click(byName(tree, ASK, 'button'));
    tree = screen([DENTIST_SWIM]);
    expect(has(tree, t('conflictResolver.aiRequestFailed'))).toBe(true);
    expect(has(tree, t('conflictResolver.couldNotReachAi'))).toBe(false);
    expect(byName(tree, ASK, 'button').props.disabled).toBe(false);

    // A 200 that is not the route's JSON (a sign-in page, say) is not "no suggestions".
    fetchMock.mockResolvedValueOnce(notJson(200));
    await click(byName(tree, ASK, 'button'));
    tree = screen([DENTIST_SWIM]);
    expect(has(tree, t('conflictResolver.aiRequestFailed'))).toBe(true);
    expect(has(tree, t('conflictResolver.noSuggestionsReturned'))).toBe(false);
    expect(allByName(tree, ASK, 'button')).toHaveLength(1);
  });

  it('Ask AI for ideas says in the reader\'s language that the AI could not be reached when the request never got an answer', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    let tree = screen([DENTIST_SWIM]);
    await click(byName(tree, ASK, 'button'));
    tree = screen([DENTIST_SWIM]);
    expect(SOURCE_MESSAGES['conflictResolver.couldNotReachAi']).toBeTypeOf('string');
    expect(has(tree, t('conflictResolver.couldNotReachAi'))).toBe(true);
    expect(byName(tree, ASK, 'button').props.disabled).toBe(false);

    // A refusal with no reason of its own falls back to the translated sentence too.
    fetchMock.mockResolvedValueOnce(jsonResponse(503, {}));
    await click(byName(tree, ASK, 'button'));
    tree = screen([DENTIST_SWIM]);
    expect(SOURCE_MESSAGES['conflictResolver.aiRequestFailed']).toBeTypeOf('string');
    expect(has(tree, t('conflictResolver.aiRequestFailed'))).toBe(true);
  });
});
