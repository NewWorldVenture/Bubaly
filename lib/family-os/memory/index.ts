// Digital twin memory (spec section 9). Server entry point: the service is
// server-only, so importing this module is too. A browser surface that only
// needs the rules imports './policy' (pure) directly.
export * from './policy';
export {
  EMBEDDING_DIMENSIONS, LOCAL_EMBEDDING_MODEL, cosineSimilarity, createLocalEmbeddingProvider,
  localHashEmbedding, parsePgVector, toPgVector,
  type EmbeddingProvider, type EmbeddingResult,
} from './embeddings';
export { createHttpEmbeddingProvider, getEmbeddingProvider, readEmbeddingsConfig, type EmbeddingsConfig } from './embeddings-server';
export {
  MEMORY_COLUMNS, confirmMemory, correctMemory, exportMemoriesForMember, forgetMemory, listProposals,
  recallMemories, rejectMemory, rememberMemory, sweepExpiredMemories,
  type CorrectMemoryInput, type MemoryActor, type MemoryDeps, type MemoryRecord, type RecallHit,
  type RecallInput, type RecallResult, type RememberMemoryInput, type RememberResult,
} from './service';
