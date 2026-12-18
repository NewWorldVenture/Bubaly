import 'server-only';
import { createHash, createPrivateKey } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ServiceScope } from '@/lib/services/types';
import { createServiceClient } from '@/lib/supabase/server';
import { isChildLoginAccount } from '@/lib/server/child-account';
import { createPersonalRuntimeClient, personalRuntimeConfig } from './personal-client';
import { canonicalJson, validateOperation } from './operation-validator';
import type { Operation } from './operation-validator';
import { prepareRuntimeDispatch } from './dispatch-assertion';
import { INTEGRATION_HASHES } from './integration-policy';
import { personalBotEligible } from './personal-server';
import { normalizeName } from '@/lib/groceries/normalize-name';
import type { ToolOutcome } from '@/lib/ai/tools/types';

type Input = { list_id?: string | null; items?: { name: string; quantity?: string | null; category?: string | null }[] | null;
  item?: string | null; name?: string | null; quantity?: string | null };
type Stored = { operation_key: string; operation: Operation; operation_hash: string; runtime_task_id: string | null };

/** The families an operator has enrolled in the runtime bridge. Empty means
 * nobody is enrolled, and every AI write keeps the app's own path. */
function enrolledFamilies() {
  return new Set((process.env.BOT_BRIDGE_SYNTHETIC_FAMILIES ?? '').split(',').map(value => value.trim()).filter(Boolean));
}

/** Whether this call belongs to the runtime bridge at all. Only an enrolled
 * family's grocery addition does; once it does, the bridge fails closed (no
 * local fallback), including when the runtime configuration is missing. */
export function runtimeToolApplies(scope: Pick<ServiceScope, 'familyId'>, name: string) {
  return name === 'groceries.addItems' && enrolledFamilies().has(scope.familyId);
}

/** No fallback to local task execution after dispatch uncertainty. The app
 * still owns the current membership/trust gate and canonical domain receipt. */
export async function admitRuntimeTool(scope: ServiceScope, name: string, rawInput: unknown) {
  const config = personalRuntimeConfig();
  if (!config) throw new Error('Bot runtime is not configured');
  if (!runtimeToolApplies(scope, name) || !scope.userId || !scope.memberId ||
      !scope.runId || !scope.stepId || !scope.requestId || (scope.role !== 'parent' && scope.role !== 'adult')) throw new Error('Runtime operation is outside the enabled synthetic profile');
  const admin = createServiceClient();
  const { data: member, error: memberError } = await admin.from('family_members').select('id,role')
    .eq('id', scope.memberId).eq('family_id', scope.familyId).eq('user_id', scope.userId).eq('is_active', true).maybeSingle();
  if (memberError || !member || member.role !== scope.role) throw new Error('Runtime actor is no longer current');
  const { data: auth, error: authError } = await admin.auth.admin.getUserById(scope.userId);
  if (authError || !auth.user?.email || !await personalBotEligible(auth.user) || await isChildLoginAccount(admin, auth.user)) throw new Error('Runtime account unavailable');
  const authority = { accountId: scope.userId, email: auth.user.email,
    scopeKey: createHash('sha256').update('run:' + scope.runId + ':' + scope.userId).digest('hex') };
  const identity = await createPersonalRuntimeClient(config).identity(authority);
  const input = rawInput as Input;
  const items = [...(input.items ?? []), ...((input.item ?? input.name) ? [{ name: (input.item ?? input.name)!, quantity: input.quantity ?? null }] : [])];
  if (items.length !== 1) throw new Error('The signed runtime profile accepts one grocery item');
  let listQuery = admin.from('grocery_lists').select('id').eq('family_id', scope.familyId).eq('is_archived', false).is('archived_at', null);
  if (input.list_id) listQuery = listQuery.eq('id', input.list_id);
  const { data: lists, error: listError } = await listQuery.limit(2);
  if (listError || lists?.length !== 1) throw new Error('Choose one existing unarchived grocery list');
  const now = Math.floor(Date.now() / 1000);
  const proposed = validateOperation(canonicalJson({ contract_version: '0.1.0', policy_version: '0.1.0', environment: 'synthetic-local',
    binding: { family_id: scope.familyId, actor_user_id: scope.userId, actor_member_id: scope.memberId,
      request_id: scope.requestId, run_id: scope.runId, step_id: scope.stepId, agent_id: identity.agentId,
      runtime_space_id: identity.runtimeSpaceId, runtime_actor_id: identity.runtimeActorId },
    tool: name, args: { list_id: lists[0].id, items: [{ name: items[0].name.trim(), quantity: items[0].quantity?.trim() ?? null,
      category: ('category' in items[0] ? items[0].category?.trim() : null) ?? null }] }, expires_at: now + 900 }), now);
  // The dedicated adapter validates this new server-only table's wire data;
  // it does not weaken the generated types for the rest of the application.
  const store = admin as unknown as SupabaseClient;
  const candidate = { operation_key: proposed.idempotency_key, operation_hash: proposed.operation_hash, operation: proposed.operation,
    family_id: scope.familyId, actor_user_id: scope.userId, run_id: scope.runId, step_id: scope.stepId };
  const inserted = await store.from('bubaly_runtime_operations').insert(candidate).select('*').maybeSingle();
  let stored = inserted.data as Stored | null;
  if (!stored) {
    const prior = await store.from('bubaly_runtime_operations').select('*')
      .eq('family_id', scope.familyId).eq('actor_user_id', scope.userId).eq('run_id', scope.runId).eq('step_id', scope.stepId).maybeSingle();
    if (prior.error || !prior.data) throw new Error('Runtime operation reservation is unconfirmed');
    stored = prior.data as Stored;
  }
  const comparable = { ...proposed.operation, expires_at: stored.operation.expires_at };
  if (stored.operation_key !== proposed.idempotency_key || canonicalJson(comparable) !== canonicalJson(stored.operation)) throw new Error('Runtime operation payload conflict');
  const bound = validateOperation(canonicalJson(stored.operation), now);
  if (bound.operation_hash !== stored.operation_hash) throw new Error('Runtime operation hash mismatch');
  const dispatch = prepareRuntimeDispatch(canonicalJson(stored.operation), { keyId: config.keyId, privateKey: createPrivateKey(config.privateKey) }, now, INTEGRATION_HASHES);
  const response = await fetch(new URL(dispatch.path, config.origin), { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bubaly-assertion': dispatch.assertion }, body: dispatch.body,
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25_000) });
  if (!response.ok) throw new Error(`Runtime task is unconfirmed (${response.status})`);
  const receipt = await response.json() as { kind: string; operationKey: string; operationHash: string; runtimeTaskId: string;
    operation: Operation; task: { id: string; bot_id: string; status: string } };
  if (receipt.kind !== 'proposed' || receipt.operationKey !== stored.operation_key || receipt.operationHash !== stored.operation_hash ||
    canonicalJson(receipt.operation) !== canonicalJson(stored.operation) || receipt.task?.id !== receipt.runtimeTaskId ||
    receipt.task.bot_id !== identity.runtimeBotId || receipt.task.status !== 'completed' ||
    (stored.runtime_task_id !== null && stored.runtime_task_id !== receipt.runtimeTaskId)) throw new Error('Runtime task binding mismatch');
  const attached = await store.from('bubaly_runtime_operations').update({ runtime_task_id: receipt.runtimeTaskId })
    .eq('operation_key', stored.operation_key).eq('operation_hash', stored.operation_hash).select('runtime_task_id').single();
  if (attached.error || attached.data?.runtime_task_id !== receipt.runtimeTaskId) throw new Error('Runtime task acknowledgement is unconfirmed');
  // Refuse changed/revoked membership after a slow native task. The normal tool
  // gate below rechecks current trust/consent before the canonical effect.
  const current = await admin.from('family_members').select('role').eq('id', scope.memberId)
    .eq('family_id', scope.familyId).eq('user_id', scope.userId).eq('is_active', true).maybeSingle();
  if (current.error || current.data?.role !== scope.role) throw new Error('Runtime actor changed before effect');
  return { runtimeTaskId: receipt.runtimeTaskId, args: stored.operation.args, authority,
    operationKey: stored.operation_key, operationHash: stored.operation_hash };
}

export type RuntimeAdmission = NonNullable<Awaited<ReturnType<typeof admitRuntimeTool>>>;

/** Recovery sends the same verified receipt, never a second domain effect. */
export async function confirmRuntimeEffect(scope: ServiceScope, admitted: RuntimeAdmission, outcome: ToolOutcome): Promise<ToolOutcome> {
  if (outcome.status !== 'ok' || outcome.verified === false) return outcome;
  try {
    const data = outcome.data as { added?: { id: string; name: string; quantity: string | null; category: string | null }[]; skipped?: string[] };
    const admin = createServiceClient();
    const read = await admin.from('grocery_items').select('id,list_id,name,quantity,category,is_checked')
      .eq('family_id', scope.familyId).eq('list_id', admitted.args.list_id).eq('is_checked', false);
    if (read.error || !read.data) throw new Error('Effect readback unavailable');
    const rows = read.data.filter(row => normalizeName(row.name) === normalizeName(admitted.args.items[0].name));
    if (rows.length !== 1) throw new Error('Effect readback is not unique');
    const row = rows[0];
    const added = data.added?.find(item => item.id === row.id);
    if (added && (added.name !== row.name || added.quantity !== row.quantity || added.category !== row.category)) throw new Error('Effect readback changed');
    if (!added && !data.skipped?.some(name => normalizeName(name) === normalizeName(row.name))) throw new Error('No matching effect evidence');
    const terminal = { operationKey: admitted.operationKey, operationHash: admitted.operationHash,
      runtimeTaskId: admitted.runtimeTaskId, effect: { table: 'grocery_items', ...row, disposition: added ? 'added' : 'already_present', verified: true } };
    const expectedHash = createHash('sha256').update(canonicalJson(terminal)).digest('hex');
    const config = personalRuntimeConfig();
    if (!config) throw new Error('Runtime configuration disappeared');
    const recorded = await createPersonalRuntimeClient(config).receipt(admitted.authority, terminal);
    if (recorded.kind !== 'recorded' || recorded.operationKey !== admitted.operationKey || recorded.runtimeTaskId !== admitted.runtimeTaskId || recorded.receiptHash !== expectedHash) throw new Error('Terminal receipt mismatch');
    return outcome;
  } catch {
    return { status: 'error', error: 'The change needs confirmation. Retry the same request to check its receipt.', retryable: true, toolCallId: outcome.toolCallId };
  }
}
