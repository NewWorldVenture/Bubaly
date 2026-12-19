import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { prepareRuntimeDispatch } from '@/lib/bubaly-runtime/dispatch-assertion';
import { parseDispatchEnvelope } from '@/lib/bubaly-runtime/dispatch-envelope';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const signer = { keyId: 'fixture-rotation-1', privateKey };
const now = 2_000_000_000;
const operation = {
  contract_version: '0.1.0', policy_version: '0.1.0', environment: 'synthetic-local',
  binding: {
    family_id: '11111111-1111-4111-8111-111111111111', actor_user_id: '22222222-2222-4222-8222-222222222222',
    actor_member_id: '33333333-3333-4333-8333-333333333333', request_id: '44444444-4444-4444-8444-444444444444',
    run_id: '55555555-5555-4555-8555-555555555555', step_id: '66666666-6666-4666-8666-666666666666',
    agent_id: '77777777-7777-4777-8777-777777777777', runtime_space_id: 'fixture_space', runtime_actor_id: 'fixture_actor',
  },
  tool: 'groceries.addItems',
  args: { list_id: '88888888-8888-4888-8888-888888888888', items: [{ name: 'Oats', quantity: '1', category: null }] },
  expires_at: now + 10,
};

const decode = (input: string) => JSON.parse(Buffer.from(input, 'base64url').toString('utf8'));

describe('Bubaly app runtime dispatch assertion', () => {
  it('signs the fixed peer, path, private scope binding and exact canonical envelope', () => {
    const dispatch = prepareRuntimeDispatch(JSON.stringify(operation), signer, now);
    const [header, payload, signature] = dispatch.assertion.split('.');
    expect(verify(null, Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
    expect(decode(header)).toEqual({ alg: 'EdDSA', kid: signer.keyId, typ: 'bubaly-bridge+jwt' });
    const parsed = parseDispatchEnvelope(dispatch.body, now);
    expect(decode(payload)).toMatchObject({
      iss: 'bubaly-app', aud: 'bubaly-bot', sub: 'bubaly-app', htm: 'POST',
      htu: '/bridge/v0.1/messages', iat: now, nbf: now, exp: now + 10, action: 'dispatch',
      environment: 'synthetic-local',
      binding_hash: parsed.binding_hash,
      operation_hash: parsed.operation_hash,
      idempotency_key: dispatch.operationKey,
      message_hash: createHash('sha256').update(dispatch.body).digest('hex'),
    });
    expect(dispatch.executionEnabled).toBe(false);
  });

  it('preserves the operation key and body, but never reuses an assertion on retry', () => {
    const a = prepareRuntimeDispatch(JSON.stringify(operation), signer, now);
    const b = prepareRuntimeDispatch(JSON.stringify(operation), signer, now);
    expect(a.body).toBe(b.body);
    expect(a.operationKey).toBe(b.operationKey);
    expect(decode(a.assertion.split('.')[1]).jti).not.toBe(decode(b.assertion.split('.')[1]).jti);
  });

  it('refuses invalid key types, expired operations, and caller-supplied destinations', () => {
    expect(() => prepareRuntimeDispatch(JSON.stringify(operation), { ...signer, privateKey: publicKey }, now)).toThrow();
    expect(() => prepareRuntimeDispatch(JSON.stringify(operation), signer, operation.expires_at)).toThrow();
    expect(() => prepareRuntimeDispatch(JSON.stringify({ ...operation, callback_url: 'https://example.test' }), signer, now)).toThrow();
  });
});
