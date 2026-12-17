import 'server-only';
import { createHash } from "node:crypto";
import {
  canonicalJson,
  parseStrictJson,
  validateOperation,
  ValidationError,
} from "./operation-validator";

export const CONTRACT_SHA256 = "4fde4edc09dee8aa99115bb7ea464c77bf9bf1e166ab86e1944cb8a95fc4c722";
export const POLICY_SHA256 = "368a5ec15b0926208789a2c5ee855527120621e61d2ce2b01f52cb1d11d9a689";

export type DispatchHashes = Readonly<{ policySha256: string; contractSha256: string }>;
const DEFAULT_HASHES = { policySha256: POLICY_SHA256, contractSha256: CONTRACT_SHA256 };

const FIELDS = [
  "contract_version", "environment", "message_type", "idempotency_key",
  "operation_hash", "policy_sha256", "contract_sha256", "body",
] as const;

function exactRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) {
    throw new ValidationError("SCHEMA");
  }
  return value as Record<string, unknown>;
}

/** First synthetic profile only: validates what may be signed, not who may send
 * it. This does not consume an assertion, authorize a caller or create a task. */
export function parseDispatchEnvelope(input: string | Uint8Array, now: number, hashes: DispatchHashes = DEFAULT_HASHES) {
  const message = exactRecord(parseStrictJson(input), FIELDS);
  const body = exactRecord(message.body, ["operation"]);
  const bound = validateOperation(canonicalJson(body.operation), now);
  if (message.contract_version !== bound.operation.contract_version ||
      message.environment !== bound.operation.environment ||
      message.message_type !== "dispatch" ||
      message.idempotency_key !== bound.idempotency_key ||
      message.operation_hash !== bound.operation_hash ||
      message.policy_sha256 !== hashes.policySha256 ||
      message.contract_sha256 !== hashes.contractSha256) {
    throw new ValidationError("SCHEMA");
  }

  return Object.freeze({
    ...bound,
    message_hash: createHash("sha256").update(canonicalJson(message), "utf8").digest("hex"),
  });
}

/** Encodes the very same frozen operation that the runtime will revalidate. */
export function encodeDispatchEnvelope(operation: string | Uint8Array, now: number, hashes: DispatchHashes = DEFAULT_HASHES) {
  const bound = validateOperation(operation, now);
  const wire = canonicalJson({
    contract_version: bound.operation.contract_version,
    environment: bound.operation.environment,
    message_type: "dispatch",
    idempotency_key: bound.idempotency_key,
    operation_hash: bound.operation_hash,
    policy_sha256: hashes.policySha256,
    contract_sha256: hashes.contractSha256,
    body: { operation: bound.operation },
  });
  return Object.freeze({ wire, ...parseDispatchEnvelope(wire, now, hashes) });
}
