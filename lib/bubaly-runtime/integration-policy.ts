import { createHash } from 'node:crypto';
import { canonicalJson } from './operation-validator';

/** Separate from the historical disabled draft. Both peers pin this exact
 * synthetic profile; neither a browser nor a model can enable or widen it. */
export const INTEGRATION_POLICY = Object.freeze({
  revision: 'synthetic-integration-1', execution_enabled: true,
  environments: ['synthetic-local', 'synthetic-ci'],
  tools: ['groceries.addItems'], max_items: 1, production: false,
  family_allowlist_required: true, native_task_required: true,
  effect_authority: 'bubaly-app', unknown_effect: 'reconcile',
});
const contract = { revision: 'synthetic-integration-1', transport: '/bridge/v0.1/messages',
  assertions: 'Ed25519-single-use', operation_format: '0.1.0',
  acceptance: 'native-task-before-proposal', effects: 'current-app-tool-authority',
  replay: 'immutable-operation-and-native-nonce' };
const hash = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
export const INTEGRATION_HASHES = Object.freeze({ policySha256: hash(INTEGRATION_POLICY), contractSha256: hash(contract) });
