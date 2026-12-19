// bubaly.com uses no OpenAI since 2026-12-18, and Bubaly_Bot has no embedding
// model, so lib/marketing/embedder.ts answers null. With that REAL seam (not
// mocked here), an embed_page job fails with the plain "not configured" reason,
// writes no chunk and makes no network call, and platform.ts names no OpenAI
// endpoint, key or model.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase, type Row } from './helpers/in-memory-supabase';

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn, revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@/lib/ai/provider', () => ({
  isAIConfigured: async () => false,
  resolveProvider: async () => { throw new Error('no provider in tests'); },
}));

const { marketingEmbedder } = await import('@/lib/marketing/embedder');
const { processMarketingGenerationJobs } = await import('@/lib/marketing/platform');

const PAGE = '00000000-0000-4000-8000-0000000000e1';
let db: InMemorySupabase;

function claim(args: Record<string, unknown>, d: InMemorySupabase): Row[] {
  const due = d.table('marketing_generation_jobs').filter((row) => row.status === 'queued').slice(0, Number(args.p_limit ?? 10));
  for (const row of due) { row.status = 'running'; row.attempts = Number(row.attempts ?? 0) + 1; row.locked_at = new Date().toISOString(); }
  return due.map((row) => ({ ...row }));
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: unknown) => { throw new Error(`Unexpected fetch to ${String(url)}`); }));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  db = createInMemorySupabase({ rpc: { claim_marketing_generation_jobs: claim } });
  db.seed('marketing_pages', [{
    id: PAGE, page_type: 'landing', slug: 'spring', path: '/lp/spring', title: 'Spring', summary: 'Spring planning.', body: 'Plan the spring.',
    status: 'published', version: 1, deleted_at: null,
  }]);
  db.seed('marketing_embeddings', []);
  db.seed('marketing_generation_jobs', [{
    id: '00000000-0000-4000-8000-0000000000f1', job_type: 'embed_page', target_type: 'marketing_page', target_id: PAGE, target_path: '/lp/spring',
    idempotency_key: `marketing-page:${PAGE}:v:1:embedding`, payload: { page_id: PAGE, version: 1 }, status: 'queued', priority: 40,
    attempts: 0, max_attempts: 5, result: {}, error: null,
  }]);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('marketing search embeddings are off while Bubaly_Bot has no embedding model', () => {
  it('the real seam has no embedder, so an embed_page job fails with "Embedding provider is not configured." and writes no chunk', async () => {
    expect(marketingEmbedder()).toBeNull();

    const summary = await processMarketingGenerationJobs(db as never);

    expect(summary).toEqual({ claimed: 1, succeeded: 0, failed: 1, deadLettered: 0, persistenceFailed: 0 });
    expect(db.table('marketing_generation_jobs')[0]).toMatchObject({ status: 'queued', attempts: 1, error: 'Embedding provider is not configured.' });
    expect(db.table('marketing_embeddings')).toEqual([]);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('platform.ts names no OpenAI endpoint, key or model', () => {
    const platform = readFileSync('lib/marketing/platform.ts', 'utf8');
    expect(platform).not.toMatch(/openai/i);
    expect(platform).not.toContain('OPENAI_');
    expect(platform).not.toContain('text-embedding-3');
  });
});
