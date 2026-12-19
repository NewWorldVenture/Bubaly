// The flyer scan and Fridge Chef read a photo or a PDF. Every AI call goes to
// Bubaly_Bot since 2026-12-18 and its engine reads text only, so the real
// photo reader is null and both features answer 503 with a message that says
// they are off — before any model is asked. Neither route names OpenAI's
// endpoint any more; when Bubaly_Bot can read images, photoReader() returns a
// reader and both work again unchanged (their logic is tested through the
// seam in the flyer and Fridge Chef suites).
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ fetch: vi.fn(), used: vi.fn(), db: null as unknown }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({ user: { id: 'user-one' }, active: { familyId: 'family-one', role: 'parent', member: { id: 'member-one' }, family: { timezone: 'UTC', name: 'Fixture' } } }),
}));
vi.mock('@/lib/supabase/server', () => {
  const builder: Record<string, unknown> = {};
  Object.assign(builder, {
    select: () => builder, eq: () => builder,
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
  });
  const db = { from: () => builder };
  return { createServer: async () => db, createServiceClient: () => db };
});
vi.mock('@/lib/server/ai-rate-limit', () => ({ enforceAIRateLimit: async () => ({ ok: true }) }));
vi.mock('@/lib/server/route-feature-gate', () => ({ refuseUnlessEntitled: async () => null }));
vi.mock('@/lib/server/ai-access', () => ({ assertAIAccess: async () => ({ ok: true }), accessDeniedResponse: () => null, refuseOverAIAllowance: async () => null }));
vi.mock('@/lib/ai/observability', () => ({
  withAiRequest: (_s: unknown, _f: unknown, run: (o: { used: typeof h.used; failed: () => void }) => unknown) => run({ used: h.used, failed: () => {} }),
}));

import { photoReader } from '@/lib/ai/photo-reader';
import { POST as flyer } from '@/app/api/ai/flyer/route';
import { POST as fridgeChef } from '@/app/api/ai/pantry-chef/route';

const post = (path: string, body: unknown) => new NextRequest(`https://fixture.invalid${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

beforeEach(() => {
  h.fetch.mockReset();
  h.used.mockReset();
  vi.stubGlobal('fetch', h.fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('photo features while Bubaly_Bot reads text only', () => {
  it('there is no photo reader', () => {
    expect(photoReader()).toBeNull();
  });

  it('the flyer scan answers 503, says it is off, and asks no model', async () => {
    const response = await flyer(post('/api/ai/flyer', { data: 'aGVsbG8=', mediaType: 'application/pdf' }));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'flyer.flyerScanningNeedsAnOpenai' });
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.used).not.toHaveBeenCalled();
  });

  it('Fridge Chef answers 503, says it is off, and asks no model', async () => {
    const response = await fridgeChef(post('/api/ai/pantry-chef', { data: 'aGVsbG8=', mediaType: 'image/png' }));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'pantryChef.fridgeChefNeedsAnOpenai' });
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.used).not.toHaveBeenCalled();
  });

  it.each(['app/api/ai/flyer/route.ts', 'app/api/ai/pantry-chef/route.ts'])('%s names no OpenAI endpoint or key', (file) => {
    const src = readFileSync(file, 'utf8');
    expect(src).not.toMatch(/api\.openai\.com|OPENAI_API_KEY|openaiKey|getAIConfig|fetchWithDeadline/);
    expect(src).toContain("from '@/lib/ai/photo-reader'");
  });
});
