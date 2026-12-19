import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// M19 — the voice routes were cookie-only, so the Expo app (which carries
// `Authorization: Bearer <supabase jwt>`) got a redirect-shaped 500 instead of
// a transcript. They now use the SAME resolver /api/ai does. These lock in the
// three answers that matter: bearer works, anonymous is 401, and a workspace
// with no speech model behind lib/ai/voice-engine.ts gets an honest 503 —
// never a fabricated transcript or a silent empty one.

const getUserContext = vi.fn();
const getBearerUserContext = vi.fn();
const ensureActiveFamily = vi.fn();
const enforceAIRateLimit = vi.fn();
// The voice seam (lib/ai/voice-engine.ts): each factory answers an engine, or
// null when there is no speech model; `provider` is the engine's answer.
const provider = vi.fn();
const speechEngine = vi.fn();
const transcriber = vi.fn();
const engines = {
  speech: { model: 'test-tts', speak: (...a: unknown[]) => provider(...a) },
  transcriber: { model: 'test-stt', transcribe: (...a: unknown[]) => provider(...a) },
};

const cookieClient = { from: () => cookieClient, auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } } as Record<string, unknown>;
const bearerClient = { from: () => bearerClient } as Record<string, unknown>;

// F19 meters every AI route against the monthly allowance. These tests are
// about other behaviour, so the family is on Basic, whose allowance is
// unlimited: the real check runs and passes without a usage count.
vi.mock('@/lib/server/plan', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/plan')>()),
  resolveFamilyPlanLevel: async () => 1,
  // The same, unlocked family as the whole entitlement the AI gates read.
  resolveFamilyEntitlement: async () => ({ effectiveLevel: 1, locked: false, closed: false, inTrial: false, trialEndsAt: null }),
}));
// The account-standing gate (a closed or trial-ended family is refused) has its
// own test, tests/the-free-ai-helpers-refuse-a-closed-or-trial-ended-family.test.ts.
// The family here is open, so the gate is answered rather than seeded.
vi.mock('@/lib/server/account-standing', () => ({ refuseClosedOrTrialEnded: async () => null }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => cookieClient }));
vi.mock('@/lib/supabase/auth', () => ({ getUserContext: () => getUserContext() }));
vi.mock('@/lib/supabase/bearer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase/bearer')>()),
  getBearerUserContext: (token: string) => getBearerUserContext(token),
}));
vi.mock('@/lib/server/ensure-family', () => ({ ensureActiveFamily: (...a: unknown[]) => ensureActiveFamily(...a) }));
// ai-access also carries the plan gate, whose tier store is request-`cache`d;
// the routes only use its authenticator, so the store is stubbed away here.
vi.mock('@/lib/server/feature-tiers', () => ({
  getResolvedFeatureTiers: async () => ({ 'ai-requests': 'free' }),
  getFeatureTiersByHref: async () => ({}),
}));
// The authenticator under test is the real one. The Free allowance and the usage
// record beside it (N17) have their own cases in
// tests/the-free-plans-ai-allowance-holds-on-every-helper.test.ts; here they admit and pass through.
vi.mock('@/lib/server/ai-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/ai-access')>()),
  assertAIAccess: async () => ({ ok: true, planLevel: 1, monthlyUsed: null, monthlyAllowance: null }),
  assertAIAllowance: async () => ({ ok: true, planLevel: 1, monthlyUsed: null, monthlyAllowance: null }),
}));
vi.mock('@/lib/ai/observability', () => ({
  withAiRequest: (_s: unknown, _f: unknown, run: (o: { requestId: string; used: () => void; failed: () => void }) => unknown) =>
    run({ requestId: 'request-1', used: () => {}, failed: () => {} }),
}));
vi.mock('@/lib/server/ai-rate-limit', () => ({ enforceAIRateLimit: (...a: unknown[]) => enforceAIRateLimit(...a) }));
vi.mock('@/lib/ai/voice-engine', () => ({ speechEngine: () => speechEngine(), transcriber: () => transcriber() }));
// F19: each voice call is recorded as its own request. The real
// `withAiRequest` runs; only its store is faked, so the rows it opens and
// closes, and the model-usage outcome, are what these tests read.
const requestRows: Array<{ id: string; feature?: string | null; patches: Array<Record<string, unknown>> }> = [];
const modelCalls: Array<{ ok: boolean; task: string }> = [];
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
  recordModelCall: async (input: { ok: boolean; task: string }) => { modelCalls.push({ ok: input.ok, task: input.task }); },
}));

const ctx = {
  user: { id: 'user-1', email: 'parent@example.com' },
  memberships: [],
  // A signed-in member, as every resolved context carries; the call is recorded under them.
  active: { familyId: 'fam-1', role: 'parent', member: { id: 'member-1' }, family: { name: 'Fam', timezone: 'America/Chicago' } },
};

function audioForm() {
  const form = new FormData();
  form.append('audio', new Blob([new Uint8Array(2048)], { type: 'audio/webm' }), 'speech.webm');
  return form;
}

function transcribeRequest(headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/ai/voice/transcribe', { method: 'POST', headers, body: audioForm() });
}

function speakRequest(headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/ai/voice/speak', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ text: 'Dinner is planned.' }),
  });
}

beforeEach(() => {
  getUserContext.mockResolvedValue(null);
  getBearerUserContext.mockResolvedValue({ ok: false, reason: 'invalid_token' });
  speechEngine.mockReturnValue(engines.speech);
  transcriber.mockReturnValue(engines.transcriber);
  enforceAIRateLimit.mockResolvedValue({ ok: true });
  provider.mockResolvedValue(new Response(JSON.stringify({ text: 'Plan dinners for the week' }), { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks(); requestRows.length = 0; modelCalls.length = 0; });

describe('POST /api/ai/voice/transcribe', () => {
  it('401s an anonymous caller with JSON, not a redirect', async () => {
    const { POST } = await import('@/app/api/ai/voice/transcribe/route');
    const res = await POST(transcribeRequest());
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe('signed_out');
    expect(provider).not.toHaveBeenCalled();
  });

  it('accepts a bearer JWT and transcribes under that caller', async () => {
    getBearerUserContext.mockResolvedValue({ ok: true, supabase: bearerClient, ctx, user: ctx.user });
    const { POST } = await import('@/app/api/ai/voice/transcribe/route');
    const res = await POST(transcribeRequest({ authorization: 'Bearer token-abc' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'Plan dinners for the week' });
    expect(getBearerUserContext).toHaveBeenCalledWith('token-abc');
    // The bearer caller's own RLS client is what the limiter sees. (The speech
    // model behind lib/ai/voice-engine.ts takes no client: there is no
    // workspace key to read under the caller any more.)
    expect(transcriber).toHaveBeenCalledOnce();
    expect(provider).toHaveBeenCalledOnce();
    expect(enforceAIRateLimit).toHaveBeenCalledWith(bearerClient, 'ai-voice-transcribe:user-1', { limit: 10 });
  });

  it('still accepts the browser cookie session', async () => {
    getUserContext.mockResolvedValue(ctx);
    const { POST } = await import('@/app/api/ai/voice/transcribe/route');
    const res = await POST(transcribeRequest());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'Plan dinners for the week' });
    expect(enforceAIRateLimit).toHaveBeenCalledWith(cookieClient, 'ai-voice-transcribe:user-1', { limit: 10 });
  });

  it('401s an invalid bearer token instead of falling back to cookies', async () => {
    getUserContext.mockResolvedValue(ctx);
    getBearerUserContext.mockResolvedValue({ ok: false, reason: 'invalid_token' });
    const { POST } = await import('@/app/api/ai/voice/transcribe/route');
    const res = await POST(transcribeRequest({ authorization: 'Bearer stale' }));
    expect(res.status).toBe(401);
    expect(provider).not.toHaveBeenCalled();
  });

  it('503s with no transcriber, and never invents a transcript', async () => {
    getBearerUserContext.mockResolvedValue({ ok: true, supabase: bearerClient, ctx, user: ctx.user });
    transcriber.mockReturnValue(null);
    const { POST } = await import('@/app/api/ai/voice/transcribe/route');
    const res = await POST(transcribeRequest({ authorization: 'Bearer token-abc' }));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('not_configured');
    expect(body.text).toBeUndefined();
    expect(provider).not.toHaveBeenCalled();
  });

  it('a family that is not set up yet gets 403, not a transcript', async () => {
    getBearerUserContext.mockResolvedValue({ ok: false, reason: 'needs_family' });
    const { POST } = await import('@/app/api/ai/voice/transcribe/route');
    const res = await POST(transcribeRequest({ authorization: 'Bearer token-abc' }));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('needs_family');
  });
});

describe('POST /api/ai/voice/speak', () => {
  it('401s an anonymous caller', async () => {
    const { POST } = await import('@/app/api/ai/voice/speak/route');
    const res = await POST(speakRequest());
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe('signed_out');
    expect(provider).not.toHaveBeenCalled();
  });

  it('accepts a bearer JWT and streams the audio back', async () => {
    getBearerUserContext.mockResolvedValue({ ok: true, supabase: bearerClient, ctx, user: ctx.user });
    provider.mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    const { POST } = await import('@/app/api/ai/voice/speak/route');
    const res = await POST(speakRequest({ authorization: 'Bearer token-abc' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('audio/mpeg');
    expect(enforceAIRateLimit).toHaveBeenCalledWith(bearerClient, 'ai-voice-speak:user-1', { limit: 30 });
  });

  it('503s with no speech engine rather than returning a silent clip', async () => {
    getUserContext.mockResolvedValue(ctx);
    speechEngine.mockReturnValue(null);
    const { POST } = await import('@/app/api/ai/voice/speak/route');
    const res = await POST(speakRequest());
    expect(res.status).toBe(503);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    expect((await res.json()).code).toBe('not_configured');
    expect(provider).not.toHaveBeenCalled();
  });
});

describe.each([
  ['transcribe', transcribeRequest, () => import('@/app/api/ai/voice/transcribe/route')],
  ['speak', speakRequest, () => import('@/app/api/ai/voice/speak/route')],
] as const)('%s household assertions', (_name, request, route) => {
  const FAMILY = 'aaaaaaaa-1111-4111-8111-111111111111';
  const OTHER_FAMILY = 'bbbbbbbb-2222-4222-8222-222222222222';
  const scoped = { ...ctx, active: { ...ctx.active, familyId: FAMILY } };

  it.each([
    ['', 400, 'invalid_family'],
    ['not-a-family', 400, 'invalid_family'],
    [FAMILY + ', ' + OTHER_FAMILY, 400, 'invalid_family'],
    [OTHER_FAMILY, 409, 'family_changed'],
  ])('rejects header %s before reading configuration or sending audio/text', async (expected, status, code) => {
    getBearerUserContext.mockResolvedValue({ ok: true, supabase: bearerClient, ctx: scoped, user: ctx.user });
    const { POST } = await route();
    const response = await POST(request({ authorization: 'Bearer tok', 'X-Bubaly-Family-Id': expected }));
    expect(response.status).toBe(status);
    expect((await response.json()).code).toBe(code);
    expect(enforceAIRateLimit).not.toHaveBeenCalled();
    expect(speechEngine).not.toHaveBeenCalled();
    expect(transcriber).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });

  it('accepts a matching family UUID', async () => {
    getBearerUserContext.mockResolvedValue({ ok: true, supabase: bearerClient, ctx: scoped, user: ctx.user });
    const { POST } = await route();
    const response = await POST(request({ authorization: 'Bearer tok', 'X-Bubaly-Family-Id': FAMILY.toUpperCase() }));
    expect(response.status).toBe(200);
    expect(provider).toHaveBeenCalledOnce();
  });

  it('also checks cookie clients', async () => {
    getUserContext.mockResolvedValue(scoped);
    const { POST } = await route();
    const response = await POST(request({ 'X-Bubaly-Family-Id': OTHER_FAMILY }));
    expect(response.status).toBe(409);
    expect(provider).not.toHaveBeenCalled();
  });

  it('uses the bearer-selected language despite the geo header', async () => {
    getBearerUserContext.mockResolvedValue({ ok: true, supabase: bearerClient, ctx: scoped, user: ctx.user });
    const { POST } = await route();
    const response = await POST(request({
      authorization: 'Bearer tok', 'X-Bubaly-Family-Id': OTHER_FAMILY,
      'Accept-Language': 'fr-FR', 'x-vercel-ip-country': 'US',
    }));
    expect(await response.json()).toEqual({
      code: 'family_changed', error: 'Votre foyer actif a changé. Revenez à l’assistant et réessayez.',
    });
  });

  it('preserves unavailable authentication rather than treating it as missing voice configuration', async () => {
    getBearerUserContext.mockResolvedValue({ ok: false, reason: 'unavailable' });
    const { POST } = await route();
    const response = await POST(request({ authorization: 'Bearer tok', 'X-Bubaly-Family-Id': FAMILY }));
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe('unavailable');
    expect(speechEngine).not.toHaveBeenCalled();
    expect(transcriber).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });
});

describe('a spoken exchange counts once: voice files no request of its own (F19)', () => {
  // The owner's decision of 2026-10-02: one spoken exchange is ONE request, the
  // assistant turn it carries. Speech and transcription file nothing, so a
  // voice exchange is not charged three times.
  it('a transcription files no request row', async () => {
    getUserContext.mockResolvedValue(ctx);
    const { POST } = await import('@/app/api/ai/voice/transcribe/route');
    expect((await POST(transcribeRequest())).status).toBe(200);
    expect(requestRows).toHaveLength(0);
  });

  it('a speech call files no request row', async () => {
    getUserContext.mockResolvedValue(ctx);
    provider.mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
    const { POST } = await import('@/app/api/ai/voice/speak/route');
    expect((await POST(speakRequest())).status).toBe(200);
    expect(requestRows).toHaveLength(0);
  });
});
