import { describe, expect, it, vi } from 'vitest';
import { createRequestAttempt } from '@/lib/ai/request-attempt';
import type { submitAIRequest } from '@/lib/ai/chat-request';

const failure = { ok: false, status: 0, error: 'Response lost' } as const;
const success = { ok: true, data: {
  outcome: 'plan', summary: 'Recorded', runId: 'run-one', requestId: 'request-one',
} } as Awaited<ReturnType<typeof submitAIRequest>>;

describe('Ask submission identity', () => {
  it('keeps the same key after an ambiguous response and retires it after acknowledgement', async () => {
    const submit = vi.fn<typeof submitAIRequest>().mockResolvedValueOnce(failure).mockResolvedValue(success);
    let serial = 0;
    const attempt = createRequestAttempt(submit, () => `request-${++serial}`);
    const input = { text: 'Add synthetic milk', context: { module: 'grocery' } };
    await attempt.send(input);
    await attempt.send(input);
    await attempt.send(input);
    expect(submit.mock.calls.map(([value]) => value.clientRequestId)).toEqual([
      'request-1', 'request-1', 'request-2',
    ]);
  });

  it('does not reuse an uncertain key for changed text or context', async () => {
    const submit = vi.fn<typeof submitAIRequest>().mockResolvedValue(failure);
    let serial = 0;
    const attempt = createRequestAttempt(submit, () => `request-${++serial}`);
    await attempt.send({ text: 'Milk', context: { entityIds: ['list-one'] } });
    await attempt.send({ text: 'Milk', context: { entityIds: ['list-two'] } });
    await attempt.send({ text: 'Bread', context: { entityIds: ['list-two'] } });
    expect(submit.mock.calls.map(([value]) => value.clientRequestId)).toEqual([
      'request-1', 'request-2', 'request-3',
    ]);
  });

  it('joins concurrent duplicate sends and captures their original payload', async () => {
    let settle!: (value: typeof failure) => void;
    const submit = vi.fn<typeof submitAIRequest>(() => new Promise(resolve => { settle = resolve; }));
    const attempt = createRequestAttempt(submit, () => 'request-one');
    const input = { text: 'Milk', context: { entityIds: ['list-one'] } };
    const first = attempt.send(input);
    const duplicate = attempt.send(input);
    input.context.entityIds[0] = 'list-two';
    expect(duplicate).toBe(first);
    await Promise.resolve();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0].context?.entityIds).toEqual(['list-one']);
    settle(failure);
    await first;
  });

  it('retains identity when an injected transport throws after a possible commit', async () => {
    const submit = vi.fn<typeof submitAIRequest>().mockRejectedValueOnce(new Error('lost acknowledgement')).mockResolvedValue(success);
    const newId = vi.fn(() => 'request-one');
    const attempt = createRequestAttempt(submit, newId);
    await expect(attempt.send({ text: 'Milk' })).rejects.toThrow('lost acknowledgement');
    await attempt.send({ text: 'Milk' });
    expect(newId).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[1][0].clientRequestId).toBe('request-one');
  });

  it('refuses a different in-flight submission without sending or changing the pending identity', async () => {
    let settle!: (value: typeof failure) => void;
    const submit = vi.fn<typeof submitAIRequest>(() => new Promise(resolve => { settle = resolve; }));
    const attempt = createRequestAttempt(submit, () => 'request-one');
    const first = attempt.send({ text: 'Milk' });
    await expect(attempt.send({ text: 'Bread' })).resolves.toMatchObject({ ok: false, status: 409 });
    expect(submit).toHaveBeenCalledTimes(1);
    settle(failure);
    await first;
  });
});
