// Digital twin memory embeddings (lib/family-os/memory/embeddings*.ts).
//
// The local provider is what every family gets for free, with no key and no
// network call, so it has to be deterministic (a vector stored today must still
// match a query embedded next year by the same model name) and it has to rank a
// memory that shares words with the question above one that does not.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cosineSimilarity, createLocalEmbeddingProvider, EMBEDDING_DIMENSIONS, localHashEmbedding,
  LOCAL_EMBEDDING_MODEL, parsePgVector, toPgVector,
} from '@/lib/family-os/memory/embeddings';
import { createHttpEmbeddingProvider, getEmbeddingProvider, readEmbeddingsConfig } from '@/lib/family-os/memory/embeddings-server';

const norm = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));

describe('the local embedding', () => {
  it('is 384 dimensions, unit length, and identical every time', () => {
    const a = localHashEmbedding('Maya has swim practice on Thursdays at 5pm');
    const b = localHashEmbedding('Maya has swim practice on Thursdays at 5pm');
    expect(a).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(norm(a)).toBeCloseTo(1, 6);
    expect(a).toEqual(b);
  });

  it('ignores case, accents and punctuation', () => {
    expect(localHashEmbedding('Café on FRIDAY!')).toEqual(localHashEmbedding('cafe on friday'));
  });

  it('pins its output, so a change to the hashing must change the model name', () => {
    // If this fails, every stored local vector is from a different space: bump
    // LOCAL_EMBEDDING_MODEL (and re-embed) rather than editing the expectation.
    const v = localHashEmbedding('swim practice');
    const fingerprint = v.reduce((sum, x, i) => sum + x * (i + 1), 0);
    expect(LOCAL_EMBEDDING_MODEL).toBe('local-hash-384-v1');
    expect(fingerprint).toBeCloseTo(-160.650911, 4);
    expect(v.filter((x) => x !== 0).length).toBe(14);
  });

  it('ranks the memory that shares meaning-bearing words above unrelated ones', () => {
    const memories = [
      'Maya has swim practice every Thursday at the community pool',
      'Dad prefers text messages over phone calls after 9pm',
      'The recycling goes out on Tuesday nights',
      'Grandma Ruth is allergic to shellfish',
      'Leo\'s piano teacher is Ms. Alvarez',
    ];
    const query = 'when is Maya\'s swimming practice?';
    const q = localHashEmbedding(query);
    const ranked = memories
      .map((text) => ({ text, score: cosineSimilarity(q, localHashEmbedding(text)) }))
      .sort((x, y) => y.score - x.score);
    expect(ranked[0].text).toMatch(/swim practice/);
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score + 0.1);
  });

  it('scores a sentence and its paraphrase above an unrelated sentence', () => {
    const base = localHashEmbedding('Sam prefers email for school updates');
    const near = localHashEmbedding('school updates should go to Sam by email');
    const far = localHashEmbedding('the dishwasher filter needs cleaning monthly');
    expect(cosineSimilarity(base, near)).toBeGreaterThan(cosineSimilarity(base, far));
    expect(cosineSimilarity(base, base)).toBeCloseTo(1, 6);
  });

  it('never returns the zero vector, which pgvector cannot compare', () => {
    for (const text of ['', '   ', '!!!', 'the and of']) {
      expect(localHashEmbedding(text).some((x) => x !== 0), JSON.stringify(text)).toBe(true);
    }
  });

  it('the provider reports its model with the vectors', async () => {
    const provider = createLocalEmbeddingProvider();
    const out = await provider.embed(['one', 'two']);
    expect(out.model).toBe(LOCAL_EMBEDDING_MODEL);
    expect(out.vectors).toHaveLength(2);
    expect(provider.dimensions).toBe(384);
  });

  it('round-trips pgvector\'s text form', () => {
    const v = localHashEmbedding('round trip');
    const text = toPgVector(v);
    expect(text.startsWith('[') && text.endsWith(']')).toBe(true);
    const back = parsePgVector(text)!;
    expect(back).toHaveLength(384);
    expect(cosineSimilarity(v, back)).toBeCloseTo(1, 5);
    expect(parsePgVector('not a vector')).toBeNull();
  });
});

describe('the HTTP provider is opt-in and refuses what it cannot trust', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is used only when all three variables are set; otherwise the free local one', () => {
    expect(readEmbeddingsConfig({})).toBeNull();
    expect(readEmbeddingsConfig({ EMBEDDINGS_BASE_URL: 'https://e.example.com/v1', EMBEDDINGS_MODEL: 'm' })).toBeNull();
    expect(getEmbeddingProvider({}).model).toBe(LOCAL_EMBEDDING_MODEL);
    const config = readEmbeddingsConfig({ EMBEDDINGS_BASE_URL: 'https://e.example.com/v1/', EMBEDDINGS_API_KEY: 'k', EMBEDDINGS_MODEL: 'embed-small' });
    expect(config).toEqual({ endpoint: 'https://e.example.com/v1/embeddings', apiKey: 'k', model: 'embed-small' });
  });

  it('refuses an unsafe base URL loudly instead of falling back', () => {
    const env = (url: string) => ({ EMBEDDINGS_BASE_URL: url, EMBEDDINGS_API_KEY: 'k', EMBEDDINGS_MODEL: 'm' });
    expect(() => readEmbeddingsConfig(env('http://e.example.com/v1'))).toThrow(/https/);
    expect(() => readEmbeddingsConfig(env('https://user:pw@e.example.com'))).toThrow(/credentials/);
    expect(() => readEmbeddingsConfig(env('https://e.example.com/v1?x=1'))).toThrow(/query/);
    expect(() => readEmbeddingsConfig(env('not a url'))).toThrow();
  });

  it('asks for 384 dimensions and accepts only 384-dimensional vectors', async () => {
    const good = Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0));
    const fetchMock = vi.fn(async (_url: string, init: { body: string; headers: Record<string, string> }) => {
      const body = JSON.parse(init.body);
      expect(body.dimensions).toBe(384);
      expect(init.headers.authorization).toBe('Bearer k');
      return new Response(JSON.stringify({ data: body.input.map((_: string, index: number) => ({ index, embedding: good })) }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const provider = createHttpEmbeddingProvider({ endpoint: 'https://e.example.com/v1/embeddings', apiKey: 'k', model: 'embed-small' });
    const out = await provider.embed(['a', 'b']);
    expect(out).toEqual({ model: 'embed-small', vectors: [good, good] });
    expect(fetchMock.mock.calls[0][0]).toBe('https://e.example.com/v1/embeddings');

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0, 0] }] }), { status: 200 })));
    await expect(provider.embed(['a'])).rejects.toThrow(/384/);
  });
});
