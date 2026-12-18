import { beforeEach, describe, expect, it, vi } from 'vitest';
import { submitBubalyMemberRequest } from '@/lib/ai/concierge/request-boundary';

const { assertAIAccess, isAIConfigured, scopeFromUserContext, submitRequest } = vi.hoisted(() => ({
  assertAIAccess: vi.fn(),
  isAIConfigured: vi.fn(),
  scopeFromUserContext: vi.fn(),
  submitRequest: vi.fn(),
}));
vi.mock('@/lib/server/ai-access', () => ({ assertAIAccess }));
vi.mock('@/lib/ai/provider', () => ({ isAIConfigured }));
vi.mock('@/lib/services/scope', () => ({ scopeFromUserContext }));
vi.mock('@/lib/ai/runs/intake', () => ({ submitRequest }));

type Input = Parameters<typeof submitBubalyMemberRequest>;
const ctx = { user: { id: 'synthetic-actor' }, active: { familyId: 'synthetic-household' } } as Input[0];
const db = {} as Input[1];
const input: Input[2] = { text: 'Add milk', conversationId: null, context: null, answers: null, clientRequestId: 'synthetic-retry-key' };
const startedAt = 1000;

beforeEach(() => vi.resetAllMocks());

describe('shared Bubaly member request allowance', () => {
  it.each(['allowance_exceeded', 'feature_off', 'unavailable'])('fails closed on %s', async (code) => {
    const denial = { ok: false, code };
    assertAIAccess.mockResolvedValueOnce(denial);
    expect(await submitBubalyMemberRequest(ctx, db, input, startedAt)).toEqual({ kind: 'denied', access: denial });
    expect(assertAIAccess).toHaveBeenCalledExactlyOnceWith(ctx, { db });
    expect(isAIConfigured).not.toHaveBeenCalled();
    expect(scopeFromUserContext).not.toHaveBeenCalled();
    expect(submitRequest).not.toHaveBeenCalled();
  });

  it('propagates a failed allowance lookup without reaching intake or provider', async () => {
    assertAIAccess.mockRejectedValueOnce(new Error('synthetic policy outage'));
    await expect(submitBubalyMemberRequest(ctx, db, input, startedAt)).rejects.toThrow('synthetic policy outage');
    expect(isAIConfigured).not.toHaveBeenCalled();
    expect(submitRequest).not.toHaveBeenCalled();
  });

  it('checks the allowance once and submits with authenticated scope after approval', async () => {
    const scope = { synthetic: true };
    const result = { ok: true, data: { requestId: 'synthetic-request' } };
    assertAIAccess.mockResolvedValueOnce({ ok: true });
    isAIConfigured.mockResolvedValueOnce(true);
    scopeFromUserContext.mockReturnValueOnce(scope);
    submitRequest.mockResolvedValueOnce(result);
    expect(await submitBubalyMemberRequest(ctx, db, input, startedAt)).toEqual({ kind: 'submitted', result });
    expect(assertAIAccess).toHaveBeenCalledExactlyOnceWith(ctx, { db });
    expect(scopeFromUserContext).toHaveBeenCalledExactlyOnceWith(ctx, db);
    expect(submitRequest).toHaveBeenCalledExactlyOnceWith(scope, input, { startedAtMs: startedAt });
  });
});
