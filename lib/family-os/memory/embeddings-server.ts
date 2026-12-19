// The embedding provider the server uses: an OpenAI-compatible HTTP endpoint
// when one is configured, and otherwise the free local provider.
//
// Configured ONLY by three generic variables, so any compatible service (or a
// self-hosted model server) can stand behind them:
//
//   EMBEDDINGS_BASE_URL   https origin and path prefix, e.g. https://host/v1
//   EMBEDDINGS_API_KEY    bearer token, server-side only
//   EMBEDDINGS_MODEL      the model name to request
//
// All three must be set, or none is used. The endpoint is asked for 384
// dimensions (the twin memory migration's column) and every vector it returns is checked: a model
// that answers with any other length is refused, never truncated or padded,
// because a vector from another space would rank memories by noise.
//
// The base URL is operator configuration read from the server's environment,
// never from a request or a row, and it is checked here before any call: https,
// no credentials, no query or fragment. Only the fixed `/embeddings` path is
// appended. The key never leaves this module.
import 'server-only';
import {
  createLocalEmbeddingProvider, EMBEDDING_DIMENSIONS, isUsableVector, LOCAL_EMBEDDING_MODEL,
  type EmbeddingProvider,
} from './embeddings';

export type EmbeddingsConfig = { endpoint: string; apiKey: string; model: string };

type EmbeddingsEnv = {
  EMBEDDINGS_BASE_URL?: string;
  EMBEDDINGS_API_KEY?: string;
  EMBEDDINGS_MODEL?: string;
};

const MAX_BATCH = 64;
const DEADLINE_MS = 10_000;

/**
 * The HTTP provider's configuration, or null when it is not (fully) set up.
 * Throws only for a base URL that is set but unsafe, so a misconfiguration is
 * loud rather than silently falling back.
 */
export function readEmbeddingsConfig(
  env: EmbeddingsEnv = {
    EMBEDDINGS_BASE_URL: process.env.EMBEDDINGS_BASE_URL,
    EMBEDDINGS_API_KEY: process.env.EMBEDDINGS_API_KEY,
    EMBEDDINGS_MODEL: process.env.EMBEDDINGS_MODEL,
  },
): EmbeddingsConfig | null {
  const base = env.EMBEDDINGS_BASE_URL?.trim();
  const apiKey = env.EMBEDDINGS_API_KEY?.trim();
  const model = env.EMBEDDINGS_MODEL?.trim();
  if (!base || !apiKey || !model) return null;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new Error('EMBEDDINGS_BASE_URL is not a URL.');
  }
  if (url.protocol !== 'https:') throw new Error('EMBEDDINGS_BASE_URL must use https.');
  if (url.username || url.password) throw new Error('EMBEDDINGS_BASE_URL must not carry credentials.');
  if (url.search || url.hash) throw new Error('EMBEDDINGS_BASE_URL must not carry a query or fragment.');
  if (model === LOCAL_EMBEDDING_MODEL) throw new Error('EMBEDDINGS_MODEL must not reuse the local model name.');
  const endpoint = `${url.origin}${url.pathname.replace(/\/+$/, '')}/embeddings`;
  return { endpoint, apiKey, model };
}

/** An OpenAI-compatible `POST {base}/embeddings` client that only accepts 384-dimensional vectors. */
export function createHttpEmbeddingProvider(config: EmbeddingsConfig): EmbeddingProvider {
  return {
    model: config.model,
    dimensions: EMBEDDING_DIMENSIONS,
    async embed(texts) {
      const vectors: number[][] = [];
      for (let start = 0; start < texts.length; start += MAX_BATCH) {
        const batch = texts.slice(start, start + MAX_BATCH);
        const response = await fetch(config.endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
          body: JSON.stringify({ model: config.model, input: batch, dimensions: EMBEDDING_DIMENSIONS }),
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(DEADLINE_MS),
        });
        if (!response.ok) throw new Error(`The embeddings service answered ${response.status}.`);
        const body = (await response.json()) as { data?: { embedding?: unknown; index?: number }[] };
        const data = Array.isArray(body?.data) ? body.data : [];
        if (data.length !== batch.length) throw new Error('The embeddings service returned the wrong number of vectors.');
        const ordered = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
        for (const item of ordered) {
          const embedding = item?.embedding;
          if (!isUsableVector(embedding)) {
            throw new Error(`The embeddings service did not return ${EMBEDDING_DIMENSIONS}-dimensional vectors.`);
          }
          vectors.push(embedding);
        }
      }
      return { model: config.model, vectors };
    },
  };
}

/**
 * The provider to use: the HTTP one when configured, otherwise the local one.
 * Free by default; nothing is sent anywhere unless an operator configured it.
 */
export function getEmbeddingProvider(env?: EmbeddingsEnv): EmbeddingProvider {
  const config = env ? readEmbeddingsConfig(env) : readEmbeddingsConfig();
  return config ? createHttpEmbeddingProvider(config) : createLocalEmbeddingProvider();
}
