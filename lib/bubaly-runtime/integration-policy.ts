import { createHash } from 'node:crypto';
import { canonicalJson, MAX_GROCERY_ITEMS, RUNTIME_TOOLS } from './operation-validator';

/** Both peers pin this exact profile; neither a browser nor a model can enable
 * or widen it. A family reaches it only through an operator's synthetic list or,
 * where the deployment turns on parent opt-in, a parent's own setting. */
export const INTEGRATION_POLICY = Object.freeze({
  revision: 'family-enrollment-1', execution_enabled: true,
  environments: ['synthetic-local', 'synthetic-ci', 'production'],
  tools: [...RUNTIME_TOOLS], max_items: MAX_GROCERY_ITEMS, production: true,
  family_enrollment: 'operator-synthetic-list-or-parent-opt-in', native_task_required: true,
  effect_authority: 'bubaly-app', unknown_effect: 'reconcile',
});
const contract = { revision: 'family-enrollment-1', transport: '/bridge/v0.1/messages',
  assertions: 'Ed25519-single-use', operation_format: '0.1.0',
  acceptance: 'native-task-before-proposal', effects: 'current-app-tool-authority',
  replay: 'immutable-operation-and-native-nonce' };
const hash = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
export const INTEGRATION_HASHES = Object.freeze({ policySha256: hash(INTEGRATION_POLICY), contractSha256: hash(contract) });
