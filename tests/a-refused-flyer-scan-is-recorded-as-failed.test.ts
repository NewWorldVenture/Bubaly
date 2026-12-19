import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Review on #788: the flyer scan returned the provider's Response out of
// `withAiRequest` and checked `ok` afterwards, so a provider 500 or 429 closed
// the request row as `completed` and recorded the model call as `ok: true`,
// while the caller got a 502. The real wrapper runs here; only its store is
// faked, so the status the row ends on is what is asserted. The model is
// reached through the photo reader (lib/ai/photo-reader.ts), whose answer is
// the fixture.

const read = vi.fn();
const requestRows: Array<{ id: string; feature?: string | null; patches: Array<Record<string, unknown>> }> = [];
const modelCalls: Array<{ ok: boolean }> = [];

const ctx = {
  user: { id: 'user-1', email: 'parent@example.com' },
  memberships: [],
  active: { familyId: 'fam-1', role: 'parent', member: { id: 'member-1' }, family: { name: 'Fam', timezone: 'UTC' } },
};
const db = { from: () => { throw new Error('no table read expected'); } };

vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/supabase/auth', () => ({ requireUserContext: async () => ctx }));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => db, createServiceClient: () => db }));
vi.mock('@/lib/server/route-feature-gate', () => ({ refuseUnlessEntitled: async () => null }));
vi.mock('@/lib/server/ai-rate-limit', () => ({ enforceAIRateLimit: async () => ({ ok: true }) }));
vi.mock('@/lib/server/ai-access', () => ({ refuseOverAIAllowance: async () => null }));
vi.mock('@/lib/ai/photo-reader', () => ({ photoReader: () => (...a: unknown[]) => read(...a) }));
vi.mock('@/lib/ai/runs/store', () => ({
  createRequest: async (_scope: unknown, input: { feature?: string | null }) => {
    const id = `req-${requestRows.length + 1}`;
    requestRows.push({ id, feature: input.feature ?? null, patches: [] });
    return { ok: true, data: { id } };
  },
  updateRequest: async (_scope: unknown, id: string, patch: Record<string, unknown>) => {
    requestRows.find((r) => r.id === id)?.patches.push(patch);
    return { ok: true, data: null };
  },
}));
vi.mock('@/lib/ai/usage', () => ({
  recordModelCall: async (input: { ok: boolean }) => { modelCalls.push({ ok: input.ok }); },
}));

function scan() {
  return new NextRequest('http://localhost/api/ai/flyer', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: 'c3ludGhldGlj', mediaType: 'image/png' }),
  });
}

const finalStatus = () => requestRows[0]?.patches.map((p) => p.status).filter(Boolean).at(-1);

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); read.mockReset(); requestRows.length = 0; modelCalls.length = 0; });

describe('a flyer scan the provider refused is recorded as failed', () => {
  for (const status of [500, 429]) {
    it(`provider ${status}: the caller gets 502 and the request row says failed`, async () => {
      read.mockResolvedValue({ ok: false, status, detail: 'Synthetic provider refusal', model: 'fixture-reader' });
      const { POST } = await import('@/app/api/ai/flyer/route');
      const res = await POST(scan());
      expect(res.status).toBe(502);
      expect(requestRows).toHaveLength(1);
      expect(requestRows[0].feature).toBe('flyer.scan');
      expect(finalStatus()).toBe('failed');
      expect(modelCalls.length).toBeGreaterThan(0);
      expect(modelCalls.every((c) => c.ok === false)).toBe(true);
    });
  }

  // Second review on #788: a 200 is not a success if the body cannot be used.
  // A reader reports a 200 whose body it could not read as not ok, with that
  // 200; an answer that is not text is the route's own check.
  for (const [label, answer] of [
    ['invalid JSON', { ok: false, status: 200, detail: 'unreadable body: not json at all', model: 'fixture-reader' }],
    ['a non-string answer', { ok: true, text: 7 as unknown as string, model: 'fixture-reader' }],
  ] as const) {
    it(`a 200 with ${label}: the caller gets 502 and the request row says failed`, async () => {
      read.mockResolvedValue(answer);
      const { POST } = await import('@/app/api/ai/flyer/route');
      const res = await POST(scan());
      expect(res.status).toBe(502);
      expect(finalStatus()).toBe('failed');
      expect(modelCalls.every((c) => c.ok === false)).toBe(true);
    });
  }

  // Third review on #788: nested fields were built after the row closed. A
  // wrong-typed optional field is now dropped to null inside the observed call,
  // so the response is usable and the row's status is the truth.
  const reply = (events: unknown[]) => ({ ok: true, text: JSON.stringify(events), model: 'fixture-reader' });
  for (const [label, location] of [
    ['an object location', { label: 'Synthetic hall' }],
    ['a location that throws when formatted', { toString: 7, valueOf: 7 }],
  ] as const) {
    it(`${label}: the event is returned with no location, and the row says completed`, async () => {
      read.mockResolvedValue(reply([{ title: 'Bake sale', date: '2026-10-10', time: '14:00', location }]));
      const { POST } = await import('@/app/api/ai/flyer/route');
      const res = await POST(scan());
      expect(res.status).toBe(200);
      const body = await res.json() as { events: Array<{ title: string; location: unknown }> };
      expect(body.events).toHaveLength(1);
      expect(body.events[0].location).toBeNull();
      expect(finalStatus()).toBe('completed');
    });
  }

  it('a textual location and a wrong-typed description are kept and dropped respectively', async () => {
    read.mockResolvedValue(reply([{ title: 'Game', date: '2026-10-11', location: 'Field 3', description: 42 }]));
    const { POST } = await import('@/app/api/ai/flyer/route');
    const body = await (await POST(scan())).json() as { events: Array<{ location: unknown; description: unknown }> };
    expect(body.events[0]).toMatchObject({ location: 'Field 3', description: null });
    expect(finalStatus()).toBe('completed');
  });

  // Main's reading rule (a-photo-the-model-could-not-read-is-not-an-empty-one):
  // a list in which no item is an event is an unreadable answer, not "no events".
  it('a reply whose array holds no usable event is unreadable: 502, and the row says failed', async () => {
    read.mockResolvedValue(reply([7, null, { title: 5, date: '2026-10-10' }]));
    const { POST } = await import('@/app/api/ai/flyer/route');
    const res = await POST(scan());
    expect(res.status).toBe(502);
    expect(finalStatus()).toBe('failed');
  });

  it('control: a valid answer is recorded as completed', async () => {
    read.mockResolvedValue({ ok: true, text: '[]', model: 'fixture-reader' });
    const { POST } = await import('@/app/api/ai/flyer/route');
    const res = await POST(scan());
    expect(res.status).toBe(200);
    expect(finalStatus()).toBe('completed');
    expect(modelCalls.every((c) => c.ok === true)).toBe(true);
    expect(read).toHaveBeenCalledWith({
      prompt: expect.stringContaining('Extract EVERY calendar-worthy event'), mediaType: 'image/png', data: 'c3ludGhldGlj', maxTokens: 1500,
    });
  });
});
