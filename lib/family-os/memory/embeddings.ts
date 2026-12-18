// Embeddings for digital twin memory: the provider-neutral contract, and the
// free local provider every family gets with no key and no network call.
//
// PURE: no runtime imports. The HTTP adapter (which needs a key and the
// network) lives in ./embeddings-server.ts behind `server-only`.
//
// the twin memory migration (20261218170000) stores `extensions.vector(384)`, so every provider here produces 384
// dimensions, and `embedding_model` records which one made a vector: vectors
// from two models are never compared (match_member_memories filters on it).

export const EMBEDDING_DIMENSIONS = 384;

/** The local provider's model name. Bump the suffix if the hashing below ever changes. */
export const LOCAL_EMBEDDING_MODEL = 'local-hash-384-v1';

export type EmbeddingResult = { model: string; vectors: number[][] };

export interface EmbeddingProvider {
  /** The name stored in `member_memories.embedding_model`. */
  readonly model: string;
  readonly dimensions: number;
  embed(texts: readonly string[]): Promise<EmbeddingResult>;
}

// A short stop list: words that say nothing about WHICH memory is meant. Kept
// small on purpose, so "not" and "no" (which flip a preference) stay in.
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'is', 'are', 'was', 'were', 'be', 'been',
  'it', 'its', 'this', 'that', 'these', 'those', 'with', 'as', 'by', 'from', 'about', 'into', 'our', 'we', 'us',
  'my', 'me', 'i', 'you', 'your', 'he', 'she', 'they', 'them', 'their', 'his', 'her', 'has', 'have', 'had',
  'do', 'does', 'did', 'so', 'very', 'just', 'what', 'which', 'who', 'when', 'where', 'how',
]);

/** Lower-cased, accent-free words. */
export function tokenize(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** A very light stem, so "swimming" and "swims" meet "swim". Deterministic and language-naive. */
export function stem(word: string): string {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3).replace(/(.)\1$/, '$1');
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2).replace(/(.)\1$/, '$1');
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** FNV-1a, 32-bit. Stable across runtimes, which is the whole point. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function addFeature(vector: number[], feature: string, weight: number): void {
  const hash = fnv1a(feature);
  const index = hash % vector.length;
  // A second, independent hash picks the sign, so colliding features tend to
  // cancel rather than pile up (the "hashing trick").
  const sign = (fnv1a(`#${feature}`) & 1) === 0 ? 1 : -1;
  vector[index] += sign * weight;
}

export function l2Normalize(vector: number[]): number[] {
  let sum = 0;
  for (const v of vector) sum += v * v;
  const norm = Math.sqrt(sum);
  if (!Number.isFinite(norm) || norm === 0) return vector.map(() => 0);
  return vector.map((v) => v / norm);
}

/**
 * The local embedding: feature hashing of stemmed words (weight 1), word
 * bigrams (0.5) and character trigrams of each word (0.2), into 384 signed
 * buckets, L2-normalised. Similar sentences share words and word pieces, so
 * their cosine similarity is higher than unrelated ones'; it is not a language
 * model, and it does not know that "car" and "vehicle" are related.
 *
 * Never returns the zero vector (cosine against it is undefined in pgvector):
 * a text with no words at all gets one fixed bucket.
 */
export function localHashEmbedding(text: string, dimensions = EMBEDDING_DIMENSIONS): number[] {
  const vector = new Array<number>(dimensions).fill(0);
  const words = tokenize(text);
  const content = words.filter((w) => !STOP_WORDS.has(w));
  const kept = (content.length > 0 ? content : words).map(stem);
  for (const word of kept) {
    addFeature(vector, `w:${word}`, 1);
    const padded = `<${word}>`;
    for (let i = 0; i + 3 <= padded.length; i += 1) addFeature(vector, `c:${padded.slice(i, i + 3)}`, 0.2);
  }
  for (let i = 0; i + 1 < kept.length; i += 1) addFeature(vector, `b:${kept[i]} ${kept[i + 1]}`, 0.5);
  const normalized = l2Normalize(vector);
  if (!normalized.some((v) => v !== 0)) normalized[0] = 1;
  return normalized;
}

export function createLocalEmbeddingProvider(): EmbeddingProvider {
  return {
    model: LOCAL_EMBEDDING_MODEL,
    dimensions: EMBEDDING_DIMENSIONS,
    async embed(texts) {
      return { model: LOCAL_EMBEDDING_MODEL, vectors: texts.map((t) => localHashEmbedding(t)) };
    },
  };
}

/** Cosine similarity, as `1 - (a <=> b)` in pgvector. 0 when either vector is zero. */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) throw new Error('Vectors of different dimensions cannot be compared.');
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** A vector a provider returned is usable only with the right length and finite values. */
export function isUsableVector(vector: unknown, dimensions = EMBEDDING_DIMENSIONS): vector is number[] {
  return Array.isArray(vector)
    && vector.length === dimensions
    && vector.every((v) => typeof v === 'number' && Number.isFinite(v))
    && vector.some((v) => v !== 0);
}

/** pgvector's text form, which PostgREST passes through for a `vector` column or argument. */
export function toPgVector(vector: readonly number[]): string {
  return `[${vector.map((v) => (Number.isFinite(v) ? Number(v.toPrecision(7)) : 0)).join(',')}]`;
}

/** pgvector's text form back to numbers; null when it is not one. */
export function parsePgVector(value: unknown): number[] | null {
  if (Array.isArray(value)) return value.every((v) => typeof v === 'number') ? (value as number[]) : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null;
  const body = trimmed.slice(1, -1).trim();
  if (!body) return [];
  const parts = body.split(',').map((p) => Number(p));
  return parts.every((n) => Number.isFinite(n)) ? parts : null;
}
