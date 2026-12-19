// Replaces window.fetch for one preview screen. Same-origin requests answer from
// the screen's fixtures; anything else is refused (the Playwright side also
// blocks every request that leaves the preview origin). Nothing real is called.
import type { FixtureHandler, FixtureResponse } from './define-screen';

export type StubReport = { pending: number; unmatched: string[]; calls: string[] };

export const stubReport: StubReport = { pending: 0, unmatched: [], calls: [] };

function findHandler(api: Record<string, FixtureHandler>, method: string, path: string): [string, FixtureHandler] | null {
  const keys = Object.keys(api);
  const exact = keys.find((key) => key === `${method} ${path}`) ?? keys.find((key) => key === path);
  if (exact) return [exact, api[exact]];
  for (const key of keys) {
    const [m, p] = key.includes(' ') ? key.split(' ', 2) : ['*', key];
    if ((m === '*' || m === method) && p.endsWith('*') && path.startsWith(p.slice(0, -1))) return [key, api[key]];
  }
  return null;
}

function toResponse(fixture: FixtureResponse, method = 'GET'): Response {
  const status = fixture.status ?? 200;
  if (method === 'HEAD') return new Response(null, { status, headers: fixture.headers });
  const headers = new Headers(fixture.headers);
  if (fixture.sse) {
    headers.set('content-type', 'text/event-stream');
    return new Response(fixture.sse.map((line) => `data: ${line}\n\n`).join(''), { status, headers });
  }
  if (fixture.json !== undefined) {
    if (!headers.has('content-type')) headers.set('content-type', 'application/json');
    return new Response(JSON.stringify(fixture.json), { status, headers });
  }
  return new Response(status === 204 ? null : (fixture.text ?? ''), { status, headers });
}

export function installFetchStub(api: Record<string, FixtureHandler>) {
  const counts = new Map<string, number>();
  const stub: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input), window.location.href);
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    const label = `${method} ${url.pathname}`;
    if (url.origin !== window.location.origin) {
      stubReport.unmatched.push(`${method} ${url.href} (other origin, refused)`);
      throw new TypeError('Preview harness: requests to other origins are refused');
    }
    stubReport.calls.push(label);
    const found = findHandler(api, method, url.pathname);
    if (!found) {
      stubReport.unmatched.push(label);
      return toResponse({ status: 404, json: { error: 'No preview fixture for this request' } });
    }
    const [key, handler] = found;
    const call = counts.get(key) ?? 0;
    counts.set(key, call + 1);
    let rawBody: unknown = init?.body ?? null;
    if (request && rawBody === null && method !== 'GET') rawBody = await request.clone().text();
    let body: unknown = rawBody;
    if (typeof rawBody === 'string') {
      try { body = JSON.parse(rawBody); } catch { body = rawBody; }
    }
    stubReport.pending += 1;
    try {
      const headers = new Headers(init?.headers ?? request?.headers);
      const fixture = typeof handler === 'function' ? await handler({ method, url, body, call, headers }) : handler;
      if (fixture.delayMs) await new Promise((resolve) => setTimeout(resolve, fixture.delayMs));
      return toResponse(fixture, method);
    } finally {
      stubReport.pending -= 1;
    }
  };
  window.fetch = stub;
}
