// A visitor who tried Bubaly on the homepage before signing up finds what they
// tried waiting on the onboarding Done step, ready to add, instead of typing it
// all again.
//
// The preview travels in the browser's localStorage (bubaly.tryPreview.v1), which
// anything running on the page can write, so three things are pinned here:
//
//   1. the READER takes only a fresh, well-formed preview and never throws;
//   2. the MAPPER turns each item into what the family's own create paths take,
//      and an event that talks about money becomes a to-do, never a payment;
//   3. the SERVER ACTION trusts none of what the browser sent: it re-validates
//      the items, writes only into the caller's active family as a parent or
//      adult, goes through the calendar / tasks / groceries services, and
//      reports every item's outcome, failures included.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  looksLikeMoney,
  mapTryPreviewItem,
  parseTryPreviewItems,
  previewDay,
  readTryPreview,
  TRY_PREVIEW_MAX_ITEMS,
  TRY_PREVIEW_STORAGE_KEY,
  type TryPreviewItem,
} from '@/lib/onboarding/try-preview';

const NOW = new Date('2026-12-18T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function payload(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 1,
    savedAt: '2026-12-18T11:30:00.000Z',
    timeZone: 'America/New_York',
    items: [
      { kind: 'event', title: 'Winter concert', startsAt: '2026-12-19T23:00:00.000Z', allDay: false, reason: 'From the school email' },
      { kind: 'task', title: 'Sign the field trip form', dueAt: '2026-12-21T15:00:00.000Z', needsParent: true },
      { kind: 'grocery', title: 'Milk', quantity: '2 l' },
    ],
    ...overrides,
  });
}

describe('the preview reader', () => {
  it('uses the key the homepage preview writes', () => {
    expect(TRY_PREVIEW_STORAGE_KEY).toBe('bubaly.tryPreview.v1');
  });

  it('reads a fresh, well-formed preview', () => {
    const preview = readTryPreview(payload(), NOW);
    expect(preview).not.toBeNull();
    expect(preview!.timeZone).toBe('America/New_York');
    expect(preview!.savedAt).toBe('2026-12-18T11:30:00.000Z');
    expect(preview!.items).toEqual([
      { kind: 'event', title: 'Winter concert', startsAt: '2026-12-19T23:00:00.000Z', allDay: false, reason: 'From the school email' },
      { kind: 'task', title: 'Sign the field trip form', dueAt: '2026-12-21T15:00:00.000Z', needsParent: true },
      { kind: 'grocery', title: 'Milk', quantity: '2 l' },
    ]);
  });

  it('returns null for nothing, garbage and the wrong shape, without throwing', () => {
    for (const raw of [null, '', 'not json', '{', 'null', '42', '[]', '"text"', JSON.stringify({ items: [] }),
      payload({ version: 2 }), payload({ savedAt: 'yesterday' }), payload({ items: 'milk' }), payload({ items: [] })]) {
      expect(() => readTryPreview(raw, NOW)).not.toThrow();
      expect(readTryPreview(raw, NOW), String(raw)).toBeNull();
    }
  });

  it('ignores a preview with more items than the preview can make, or a blob too large to be one', () => {
    const many = Array.from({ length: TRY_PREVIEW_MAX_ITEMS + 1 }, (_, i) => ({ kind: 'grocery', title: `Item ${i}` }));
    expect(readTryPreview(payload({ items: many }), NOW)).toBeNull();
    expect(readTryPreview(payload({ items: many.slice(0, TRY_PREVIEW_MAX_ITEMS) }), NOW)?.items).toHaveLength(TRY_PREVIEW_MAX_ITEMS);
    expect(readTryPreview(payload({ padding: 'x'.repeat(70_000) }), NOW)).toBeNull();
  });

  it('drops a preview older than a week, and one dated in the future', () => {
    const at = (ms: number) => payload({ savedAt: new Date(NOW.getTime() - ms).toISOString() });
    expect(readTryPreview(at(6 * DAY_MS), NOW)).not.toBeNull();
    expect(readTryPreview(at(8 * DAY_MS), NOW)).toBeNull();
    expect(readTryPreview(at(-DAY_MS), NOW)).toBeNull();
  });

  it('drops items of an unknown kind or with a bad field, and keeps the rest', () => {
    const preview = readTryPreview(payload({
      items: [
        { kind: 'payment', title: 'Pay the trip fee', amount: 40 },
        { kind: 'event', title: '' },
        { kind: 'task', title: 'x'.repeat(201) },
        { kind: 'event', title: 'Bad date', startsAt: 'next Tuesday' },
        { kind: 'event', title: 'Zone-less', startsAt: '2026-12-20T10:00:00' },
        { kind: 'grocery', title: '  Bread\n\u0007rolls  ', quantity: null, extra: '<script>' },
        'not an item',
      ],
    }), NOW);
    expect(preview?.items).toEqual([{ kind: 'grocery', title: 'Bread rolls', quantity: null }]);
  });

  it('reads an unusable zone as UTC rather than failing', () => {
    expect(readTryPreview(payload({ timeZone: 'Mars/Olympus_Mons' }), NOW)?.timeZone).toBe('UTC');
    expect(readTryPreview(payload({ timeZone: undefined }), NOW)?.timeZone).toBe('UTC');
  });

  it('on the server, refuses the whole request when any item is bad', () => {
    const good = { kind: 'grocery', title: 'Eggs' };
    expect(parseTryPreviewItems([good])).toEqual([{ kind: 'grocery', title: 'Eggs', quantity: null }]);
    expect(parseTryPreviewItems([good, { kind: 'payment', title: 'Rent' }])).toBeNull();
    expect(parseTryPreviewItems([])).toBeNull();
    expect(parseTryPreviewItems('items')).toBeNull();
    expect(parseTryPreviewItems(Array.from({ length: TRY_PREVIEW_MAX_ITEMS + 1 }, () => good))).toBeNull();
  });
});

describe('the preview mapper', () => {
  const zone = 'America/New_York';

  it('keeps a grocery item and its quantity', () => {
    expect(mapTryPreviewItem({ kind: 'grocery', title: 'Milk', quantity: '2 l' }, zone)).toEqual({ kind: 'grocery', name: 'Milk', quantity: '2 l' });
    expect(mapTryPreviewItem({ kind: 'grocery', title: 'Eggs', quantity: '  ' }, zone)).toEqual({ kind: 'grocery', name: 'Eggs', quantity: null });
  });

  it('dates a to-do on the day its due time falls on, in the family zone', () => {
    // 02:00 UTC on the 22nd is still the evening of the 21st in New York.
    expect(mapTryPreviewItem({ kind: 'task', title: 'Return the library books', dueAt: '2026-12-22T02:00:00Z' }, zone))
      .toEqual({ kind: 'task', title: 'Return the library books', dueDate: '2026-12-21' });
    expect(mapTryPreviewItem({ kind: 'task', title: 'No date' }, zone)).toEqual({ kind: 'task', title: 'No date', dueDate: null });
  });

  it('keeps a timed event at its exact instant', () => {
    expect(mapTryPreviewItem({ kind: 'event', title: 'Winter concert', startsAt: '2026-12-19T18:00:00-05:00' }, zone))
      .toEqual({ kind: 'event', title: 'Winter concert', startsAt: '2026-12-19T23:00:00.000Z', allDay: false });
  });

  it('writes an all-day event as the date label the calendar stores', () => {
    expect(mapTryPreviewItem({ kind: 'event', title: 'No school', startsAt: '2026-12-23', allDay: true }, zone))
      .toEqual({ kind: 'event', title: 'No school', startsAt: '2026-12-23T00:00:00Z', allDay: true });
    expect(mapTryPreviewItem({ kind: 'event', title: 'No school', startsAt: '2026-12-23T00:00:00.000Z', allDay: true }, zone))
      .toEqual({ kind: 'event', title: 'No school', startsAt: '2026-12-23T00:00:00Z', allDay: true });
    // A local midnight sent as an instant names the New York day, not the UTC one.
    expect(mapTryPreviewItem({ kind: 'event', title: 'No school', startsAt: '2026-12-23T05:00:00Z', allDay: true }, zone))
      .toEqual({ kind: 'event', title: 'No school', startsAt: '2026-12-23T00:00:00Z', allDay: true });
  });

  it('makes an event about money a to-do, never anything that pays', () => {
    for (const title of ['Pay the $40 trip fee', 'Tuition deposit due', 'Bake sale: bring 5 dollars']) {
      expect(looksLikeMoney(title), title).toBe(true);
      expect(mapTryPreviewItem({ kind: 'event', title, startsAt: '2026-12-21T15:00:00Z' }, zone))
        .toEqual({ kind: 'task', title, dueDate: '2026-12-21' });
    }
    expect(looksLikeMoney('Winter concert')).toBe(false);
  });

  it('makes an event with no time a to-do with no date', () => {
    expect(mapTryPreviewItem({ kind: 'event', title: 'Book the dentist' }, zone)).toEqual({ kind: 'task', title: 'Book the dentist', dueDate: null });
  });

  it('reads a bare date as itself in any zone', () => {
    expect(previewDay('2026-12-31', 'Pacific/Kiritimati')).toBe('2026-12-31');
  });
});

// ── The server action ─────────────────────────────────────────────────────────

const harness = vi.hoisted(() => ({
  ctx: null as unknown,
  authUserId: 'user-1' as string | null,
  rateLimited: false,
  scopes: [] as Array<Record<string, unknown>>,
  createEvent: vi.fn(),
  createTodo: vi.fn(),
  addItems: vi.fn(),
}));

vi.mock('@/lib/supabase/auth', () => ({ getUserContext: async () => harness.ctx }));
vi.mock('@/lib/supabase/server', () => ({
  createServer: async () => ({ auth: { getUser: async () => ({ data: { user: harness.authUserId ? { id: harness.authUserId } : null } }) } }),
}));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES, translate } = await import('@/lib/i18n/messages');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params) };
});
vi.mock('@/lib/server/request-rate-limit', () => ({
  enforceRequestRateLimit: async () => (harness.rateLimited ? { ok: false, retryAfter: 60 } : { ok: true }),
}));
vi.mock('@/lib/services/calendar', () => ({
  createEvent: (scope: Record<string, unknown>, input: unknown) => { harness.scopes.push(scope); return harness.createEvent(scope, input); },
}));
vi.mock('@/lib/services/tasks', () => ({
  createTodo: (scope: Record<string, unknown>, input: unknown) => { harness.scopes.push(scope); return harness.createTodo(scope, input); },
}));
vi.mock('@/lib/services/groceries', () => ({
  addItems: (scope: Record<string, unknown>, input: unknown) => { harness.scopes.push(scope); return harness.addItems(scope, input); },
}));

const { addTryPreviewItemsAction } = await import('@/app/onboarding/try-preview-actions');

const FAMILY = '22222222-2222-4222-8222-222222222222';
const OTHER_FAMILY = '33333333-3333-4333-8333-333333333333';

function contextFor(role: string, familyId = FAMILY) {
  return {
    user: { id: 'user-1', email: null },
    memberships: [],
    active: { familyId, role, family: { id: familyId, timezone: 'America/New_York' }, member: { id: 'member-1' } },
  };
}

const ITEMS: TryPreviewItem[] = [
  { kind: 'event', title: 'Winter concert', startsAt: '2026-12-19T23:00:00.000Z', allDay: false },
  { kind: 'task', title: 'Sign the field trip form', dueAt: '2026-12-21T15:00:00.000Z', needsParent: true },
  { kind: 'event', title: 'Pay the $40 trip fee', startsAt: '2026-12-21T15:00:00.000Z' },
  { kind: 'grocery', title: 'Milk', quantity: '2 l' },
  { kind: 'grocery', title: 'Bread' },
];

const request = (items: unknown[] = ITEMS, familyId = FAMILY) => ({ familyId, savedAt: '2026-12-18T11:30:00.000Z', items });

function anyServiceCalled(): boolean {
  return harness.createEvent.mock.calls.length + harness.createTodo.mock.calls.length + harness.addItems.mock.calls.length > 0;
}

describe('adding the preview to the family', () => {
  beforeEach(() => {
    harness.ctx = contextFor('parent');
    harness.authUserId = 'user-1';
    harness.rateLimited = false;
    harness.scopes = [];
    harness.createEvent.mockReset().mockResolvedValue({ ok: true, data: { id: 'event-1' } });
    harness.createTodo.mockReset().mockResolvedValue({ ok: true, data: { id: 'todo-1' } });
    harness.addItems.mockReset().mockImplementation(async (_scope: unknown, input: { items: { name: string }[] }) => ({
      ok: true,
      data: { listId: 'list-1', added: input.items.filter((i) => i.name !== 'Bread').map((i, n) => ({ id: `g-${n}`, name: i.name })), skipped: ['Bread'] },
    }));
  });

  it('creates each item through the family services and reports each one', async () => {
    const res = await addTryPreviewItemsAction(request());
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(harness.createEvent).toHaveBeenCalledTimes(1);
    expect(harness.createEvent.mock.calls[0][1]).toEqual({ title: 'Winter concert', startsAt: '2026-12-19T23:00:00.000Z', allDay: false });
    // The to-do, and the money event, which arrives as a to-do — never a payment.
    expect(harness.createTodo.mock.calls.map((call) => call[1])).toEqual([
      { title: 'Sign the field trip form', dueDate: '2026-12-21' },
      { title: 'Pay the $40 trip fee', dueDate: '2026-12-21' },
    ]);
    // One shopping-list write for every grocery.
    expect(harness.addItems).toHaveBeenCalledTimes(1);
    expect(harness.addItems.mock.calls[0][1]).toEqual({ items: [{ name: 'Milk', quantity: '2 l' }, { name: 'Bread', quantity: null }] });

    // Every write is scoped to the caller's active family, with its zone.
    for (const scope of harness.scopes) {
      expect(scope.familyId).toBe(FAMILY);
      expect(scope.memberId).toBe('member-1');
      expect(scope.tz).toBe('America/New_York');
    }

    expect(res.data.results.map((r) => [r.index, r.kind, r.status])).toEqual([
      [0, 'event', 'added'],
      [1, 'task', 'added'],
      [2, 'task', 'added'],
      [3, 'grocery', 'added'],
      [4, 'grocery', 'already'],
    ]);
    expect(res.data.added).toBe(4);
    expect(res.data.failed).toBe(0);
  });

  it('reports a partial failure item by item instead of calling it added', async () => {
    harness.createEvent.mockResolvedValue({ ok: false, error: 'Could not add that event.' });
    harness.createTodo.mockRejectedValueOnce(new Error('network'));
    const res = await addTryPreviewItemsAction(request());
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.results[0]).toMatchObject({ index: 0, status: 'failed', error: 'Could not add that event.' });
    expect(res.data.results[1]).toMatchObject({ index: 1, status: 'failed', error: 'Could not add this item.' });
    expect(res.data.results[2]).toMatchObject({ index: 2, status: 'added' });
    expect(res.data.failed).toBe(2);
    expect(res.data.added).toBe(2);
  });

  it('marks every grocery failed when the shopping list write fails', async () => {
    harness.addItems.mockResolvedValue({ ok: false, error: 'Could not add those items.' });
    const res = await addTryPreviewItemsAction(request());
    if (!res.ok) throw new Error(res.error);
    expect(res.data.results.filter((r) => r.kind === 'grocery').map((r) => r.status)).toEqual(['failed', 'failed']);
  });

  it('uses one request id per saved preview, so pressing Add twice does not add twice', async () => {
    await addTryPreviewItemsAction(request());
    await addTryPreviewItemsAction(request());
    const ids = new Set(harness.scopes.map((scope) => scope.requestId));
    expect(ids.size).toBe(1);
    expect([...ids][0]).toEqual(expect.any(String));
    await addTryPreviewItemsAction({ ...request(), savedAt: '2026-12-18T11:45:00.000Z' });
    expect(new Set(harness.scopes.map((scope) => scope.requestId)).size).toBe(2);
  });

  it('refuses items the reader would not have produced, and writes nothing', async () => {
    for (const items of [[{ kind: 'payment', title: 'Rent', amount: 1200 }], [{ kind: 'event', title: '' }], [], 'milk']) {
      const res = await addTryPreviewItemsAction(request(items as unknown as unknown[]));
      expect(res).toEqual({ ok: false, error: 'These preview items could not be read, so nothing was added.' });
    }
    expect(anyServiceCalled()).toBe(false);
  });

  it('refuses a family other than the active one', async () => {
    const res = await addTryPreviewItemsAction(request(ITEMS, OTHER_FAMILY));
    expect(res.ok).toBe(false);
    expect(anyServiceCalled()).toBe(false);
  });

  it('refuses a caller who is not a parent or adult', async () => {
    for (const role of ['child', 'teen', 'guest', 'caregiver']) {
      harness.ctx = contextFor(role);
      const res = await addTryPreviewItemsAction(request());
      expect(res).toEqual({ ok: false, error: 'Only a parent or another adult can add these to the family.' });
    }
    harness.ctx = contextFor('adult');
    expect((await addTryPreviewItemsAction(request())).ok).toBe(true);
    harness.createEvent.mockClear(); harness.createTodo.mockClear(); harness.addItems.mockClear();
    harness.ctx = contextFor('child');
    await addTryPreviewItemsAction(request());
    expect(anyServiceCalled()).toBe(false);
  });

  it('refuses a signed-out caller, a caller with no family, and a session that is not theirs', async () => {
    harness.ctx = null;
    expect((await addTryPreviewItemsAction(request())).ok).toBe(false);
    harness.ctx = { needsFamily: true };
    expect((await addTryPreviewItemsAction(request())).ok).toBe(false);
    harness.ctx = contextFor('parent');
    harness.authUserId = 'someone-else';
    expect((await addTryPreviewItemsAction(request())).ok).toBe(false);
    expect(anyServiceCalled()).toBe(false);
  });

  it('refuses when the caller has added too often', async () => {
    harness.rateLimited = true;
    const res = await addTryPreviewItemsAction(request());
    expect(res).toEqual({ ok: false, error: 'Too many tries. Wait a few minutes and try again.' });
    expect(anyServiceCalled()).toBe(false);
  });
});
