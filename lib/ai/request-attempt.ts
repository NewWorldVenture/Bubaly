import { submitAIRequest } from './chat-request';

type Submission = Omit<Parameters<typeof submitAIRequest>[0], 'clientRequestId'>;

/** One uncertain send keeps its identity. A completed or edited send is new. */
export function createRequestAttempt(
  submit: typeof submitAIRequest = submitAIRequest,
  newId: () => string = () => crypto.randomUUID(),
) {
  let pending: { payload: string; id: string } | null = null;
  let active: { payload: string; promise: ReturnType<typeof submitAIRequest> } | null = null;

  return {
    send(input: Submission): ReturnType<typeof submitAIRequest> {
      // Capture the request before awaiting: caller-owned context cannot change
      // the payload associated with a key while the first request is in flight.
      const payload = JSON.stringify(input);
      if (active) {
        if (active.payload === payload) return active.promise;
        return Promise.resolve({ ok: false, status: 409, error: 'A request is already being sent.' });
      }
      if (pending?.payload !== payload) pending = { payload, id: newId() };
      const attempt = pending;
      const promise = Promise.resolve().then(() => submit({
        ...JSON.parse(payload) as Submission, clientRequestId: attempt.id,
      })).then(result => {
        if (result.ok) pending = null;
        return result;
      }).finally(() => { active = null; });
      active = { payload, promise };
      return promise;
    },
  };
}
