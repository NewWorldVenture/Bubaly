import { describe, expect, it } from 'vitest';

// webpack's persistent cache was the largest single thing in the production
// build's memory: 6,478 MB peak with it against 3,737 MB without it, measured
// on the whole process tree of a cold `npm run build` (main at 8937e13). Vercel's
// standard build machine has 8 GB for everything, and it SIGKILLed the server
// compiler twice with the cache on (#1245, #1253). next.config.mjs explains the
// measurement; this keeps the cache off for production compiles while leaving
// development alone.
type WebpackFn = (config: Record<string, unknown>, ctx: Record<string, unknown>) => Record<string, unknown>;

async function runWebpack(ctx: Record<string, unknown>) {
  const { default: config } = await import('../next.config.mjs');
  const webpack = config.webpack as unknown as WebpackFn;
  return webpack({ module: { rules: [] }, cache: { type: 'filesystem' } }, ctx);
}

describe('the production build has no webpack cache', () => {
  it('turns the cache off for every production compiler', async () => {
    for (const ctx of [
      { dev: false, isServer: true, nextRuntime: 'nodejs' },
      { dev: false, isServer: true, nextRuntime: 'edge' },
      { dev: false, isServer: false },
    ]) {
      expect((await runWebpack(ctx)).cache, JSON.stringify(ctx)).toBe(false);
    }
  });

  it('leaves the development cache as Next set it', async () => {
    expect((await runWebpack({ dev: true, isServer: false })).cache).toEqual({ type: 'filesystem' });
  });
});
