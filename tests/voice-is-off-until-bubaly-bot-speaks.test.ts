import { readFileSync } from 'node:fs';
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The owner's decision of 2026-12-18: bubaly.com uses no OpenAI, only
// Bubaly_Bot, whose model handles text only. Voice therefore sits behind the
// seam in lib/ai/voice-engine.ts, which has no speech model to offer, and both
// voice routes answer an honest 503 `not_configured` once the caller is signed
// in and admitted (the web client then speaks with the browser's own voice).
// The real seam runs here: nothing mocks lib/ai/voice-engine.ts.

const h = vi.hoisted(() => ({ signedIn: true, fetch: vi.fn() }));
const ctx = {
  user: { id: 'user-1', email: 'parent@example.com' },
  memberships: [],
  active: { familyId: 'fam-1', role: 'parent', member: { id: 'member-1' }, family: { name: 'Fam', timezone: 'UTC' } },
};
const client = { from: () => { throw new Error('no table is read on this path'); } };

vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/server/account-standing', () => ({ refuseClosedOrTrialEnded: async () => null }));
vi.mock('@/lib/server/ai-rate-limit', () => ({ enforceAIRateLimit: async () => ({ ok: true }) }));
// The authenticator and the allowance have their own tests
// (tests/ai-voice-routes-auth.test.ts, tests/a-spoken-exchange-counts-once.test.ts);
// here a signed-in caller is admitted, or an anonymous one turned away.
vi.mock('@/lib/server/ai-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/ai-access')>()),
  authenticateAI: async () => (h.signedIn
    ? { supabase: client, ctx, via: 'cookie' }
    : NextResponse.json({ error: 'signed out', code: 'signed_out' }, { status: 401 })),
  assertAIAccess: async () => ({ ok: true, planLevel: 1, monthlyUsed: null, monthlyAllowance: null }),
  refuseOverAIAllowance: async () => null,
}));

function transcribeRequest() {
  const form = new FormData();
  form.append('audio', new Blob([new Uint8Array(2048)], { type: 'audio/webm' }), 'speech.webm');
  return new NextRequest('http://localhost/api/ai/voice/transcribe', { method: 'POST', body: form });
}
function speakRequest() {
  return new NextRequest('http://localhost/api/ai/voice/speak', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Dinner is planned.' }),
  });
}

beforeEach(() => {
  h.signedIn = true;
  h.fetch.mockReset();
  vi.stubGlobal('fetch', h.fetch);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('voice is off until Bubaly_Bot has a speech model', () => {
  it('the seam offers no speech engine and no transcriber', async () => {
    const { speechEngine, transcriber } = await import('@/lib/ai/voice-engine');
    expect(speechEngine()).toBeNull();
    expect(transcriber()).toBeNull();
  });

  it.each([
    ['speak', speakRequest, () => import('@/app/api/ai/voice/speak/route')],
    ['transcribe', transcribeRequest, () => import('@/app/api/ai/voice/transcribe/route')],
  ] as const)('%s answers 503 not_configured to a signed-in caller, and calls out to no one', async (_name, request, route) => {
    const { POST } = await route();
    const res = await POST(request());
    expect(res.status).toBe(503);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    const body = await res.json();
    expect(body.code).toBe('not_configured');
    expect(body.text).toBeUndefined();
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['speak', speakRequest, () => import('@/app/api/ai/voice/speak/route')],
    ['transcribe', transcribeRequest, () => import('@/app/api/ai/voice/transcribe/route')],
  ] as const)('%s still turns an anonymous caller away first (401, not 503)', async (_name, request, route) => {
    h.signedIn = false;
    const { POST } = await route();
    expect((await POST(request())).status).toBe(401);
  });

  it.each(['app/api/ai/voice/speak/route.ts', 'app/api/ai/voice/transcribe/route.ts', 'lib/ai/voice-engine.ts'])(
    '%s names no OpenAI endpoint, key or setting',
    (path) => {
      const src = readFileSync(path, 'utf8');
      expect(src).not.toContain('api.openai.com');
      expect(src).not.toMatch(/OPENAI_/);
      expect(src).not.toContain('getOpenAIKey');
      // The seam's own comment records the decision ("no OpenAI since
      // 2026-12-18"); the routes do not mention OpenAI at all.
      if (path.startsWith('app/')) expect(src).not.toMatch(/openai/i);
    },
  );
});
