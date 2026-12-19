import 'server-only';

/** Turns marketing-page chunks into search vectors, one per input, in order. */
export type Embedder = { model: string; embed(texts: string[]): Promise<number[][]> };

/**
 * The embedder the marketing embedding job uses (lib/marketing/platform.ts).
 *
 * Bubaly_Bot has no embedding model (bubaly.com uses no OpenAI since
 * 2026-12-18), so search embeddings are off and this returns null: an
 * embed_page job then fails with "Embedding provider is not configured." and
 * the page stays searchable by its text. When an embedding model exists, this
 * returns it and the embedding job works again unchanged.
 */
export function marketingEmbedder(): Embedder | null {
  return null;
}
