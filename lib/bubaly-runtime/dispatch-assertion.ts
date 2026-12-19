import 'server-only';
import { randomUUID, sign, type KeyObject } from 'node:crypto';
import { canonicalJson } from './operation-validator';
import { CONTRACT_SHA256, encodeDispatchEnvelope, POLICY_SHA256, type DispatchHashes } from './dispatch-envelope';

const APP = 'bubaly-app';
const RUNTIME = 'bubaly-bot';
const PATH = '/bridge/v0.1/messages';
const TTL_SECONDS = 60;

export type DispatchSigner = Readonly<{ keyId: string; privateKey: KeyObject }>;

/** Prepares one signed message for the isolated bridge. Does not send a request,
 * reserve an operation, override the disabled policy, or authorize an effect. */
export function prepareRuntimeDispatch(
  operation: string | Uint8Array,
  signer: DispatchSigner,
  now: number,
  hashes?: DispatchHashes,
) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(signer.keyId) ||
      signer.privateKey.type !== 'private' ||
      signer.privateKey.asymmetricKeyType !== 'ed25519' ||
      !Number.isSafeInteger(now + TTL_SECONDS)) {
    throw new TypeError('Invalid dispatch signer or clock');
  }
  const dispatch = encodeDispatchEnvelope(operation, now, hashes);
  const header = { alg: 'EdDSA', kid: signer.keyId, typ: 'bubaly-bridge+jwt' };
  const claims = {
    iss: APP, aud: RUNTIME, sub: APP,
    iat: now, nbf: now, exp: Math.min(now + TTL_SECONDS, dispatch.operation.expires_at),
    jti: randomUUID(), htm: 'POST', htu: PATH,
    action: 'dispatch',
    contract_version: dispatch.operation.contract_version,
    environment: dispatch.operation.environment,
    idempotency_key: dispatch.idempotency_key,
    operation_hash: dispatch.operation_hash,
    binding_hash: dispatch.binding_hash,
    message_hash: dispatch.message_hash,
    policy_sha256: hashes?.policySha256 ?? POLICY_SHA256,
    contract_sha256: hashes?.contractSha256 ?? CONTRACT_SHA256,
  };
  const segment = (value: unknown) => Buffer.from(canonicalJson(value), 'utf8').toString('base64url');
  const signingInput = `${segment(header)}.${segment(claims)}`;
  const signature = sign(null, Buffer.from(signingInput, 'ascii'), signer.privateKey).toString('base64url');
  return Object.freeze({
    path: PATH,
    body: dispatch.wire,
    assertion: `${signingInput}.${signature}`,
    operationKey: dispatch.idempotency_key,
    executionEnabled: dispatch.execution.execution_enabled,
  });
}
