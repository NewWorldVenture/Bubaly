import 'server-only';
import { createHash, createPrivateKey } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ServiceScope } from '@/lib/services/types';
import { createServiceClient } from '@/lib/supabase/server';
import { isChildLoginAccount } from '@/lib/server/child-account';
import { createPersonalRuntimeClient, personalRuntimeConfig } from './personal-client';
import { canonicalJson, MAX_GROCERY_ITEMS, RUNTIME_TOOLS, validateOperation } from './operation-validator';
import type { GroceryArgs, GroceryItem, Operation, RuntimeEnvironment, TodoArgs } from './operation-validator';
import { prepareRuntimeDispatch } from './dispatch-assertion';
import { INTEGRATION_HASHES } from './integration-policy';
import { personalBotEligible } from './personal-server';
import { normalizeName } from '@/lib/groceries/normalize-name';
import type { ToolOutcome } from '@/lib/ai/tools/types';
import { resolveAssigneeId } from '@/lib/ai/tools/family';
import { DEFAULT_TODO_LIST_NAME, ensureTodoListId } from '@/lib/services/tasks';

type GroceryInput = { list_id?: string | null; items?: { name: string; quantity?: string | null; category?: string | null }[] | null;
  item?: string | null; name?: string | null; quantity?: string | null };
type TodoInput = { title?: string | null; task?: string | null; notes?: string | null; due_date?: string | null;
  priority?: TodoArgs['priority'] | null; assignee?: string | null; assignee_id?: string | null; list_id?: string | null };
type Stored = { operation_key: string; operation: Operation; operation_hash: string; runtime_task_id: string | null };
type Admin = ReturnType<typeof createServiceClient>;

const TOOL_NAMES: ReadonlySet<string> = new Set(RUNTIME_TOOLS);

/** A request the bot cannot take as asked. Its message is safe to show the
 * person, and nothing was sent or changed. */
/** A request the bot cannot take as asked. `sentence` is written for the family to read. */
export class RuntimeRequestError extends Error {
  readonly sentence: string;
  constructor(sentence: string) {
    super(sentence);
    this.sentence = sentence;
  }
}

/** The families an operator has enrolled for synthetic rehearsals. */
function syntheticFamilies() {
  return new Set((process.env.BOT_BRIDGE_SYNTHETIC_FAMILIES ?? '').split(',').map(value => value.trim()).filter(Boolean));
}

/** Off unless the deployment turns on parent opt-in. While off, a family's own
 * setting is never read and every AI write keeps the app's own path. */
export function bridgeEnrollment(): 'off' | 'family-opt-in' {
  return process.env.BOT_BRIDGE_ENROLLMENT === 'family-opt-in' ? 'family-opt-in' : 'off';
}

function runtimeEnvironment(): RuntimeEnvironment {
  const value = process.env.BOT_BRIDGE_ENVIRONMENT;
  return value === 'production' || value === 'synthetic-ci' ? value : 'synthetic-local';
}

/** Whether a parent has turned Bubaly Bot on for this family. A read failure
 * throws rather than guessing either way. */
export async function familyBridgeEnabled(admin: Admin, familyId: string): Promise<boolean> {
  const { data, error } = await (admin as unknown as SupabaseClient).from('bubaly_bot_family_bridge')
    .select('enabled').eq('family_id', familyId).maybeSingle();
  if (error) throw new Error('Family bot setting is unavailable');
  return (data as { enabled?: boolean } | null)?.enabled === true;
}

/** Which path this call takes. `local` is the app's own path, exactly as before.
 * `runtime` goes to the bot and fails closed from there, with no local fallback,
 * including when the runtime configuration is missing. `unavailable` means the
 * family's setting could not be read, so nothing should run. */
export async function runtimeRoute(scope: Pick<ServiceScope, 'familyId'>, name: string): Promise<'local' | 'runtime' | 'unavailable'> {
  if (!TOOL_NAMES.has(name) || !scope.familyId) return 'local';
  if (syntheticFamilies().has(scope.familyId)) return 'runtime';
  if (bridgeEnrollment() !== 'family-opt-in') return 'local';
  try {
    return await familyBridgeEnabled(createServiceClient(), scope.familyId) ? 'runtime' : 'local';
  } catch {
    return 'unavailable';
  }
}

/** Grocery items as one frozen list: each name once, in the order asked. */
function groceryItems(input: GroceryInput): GroceryItem[] {
  const raw = [...(input.items ?? []), ...((input.item ?? input.name) ? [{ name: (input.item ?? input.name)!, quantity: input.quantity ?? null }] : [])];
  const seen = new Set<string>();
  const items: GroceryItem[] = [];
  for (const item of raw) {
    const name = item.name.trim();
    const key = normalizeName(name);
    if (!name || seen.has(key)) continue;
    seen.add(key);
    items.push({ name, quantity: item.quantity?.trim() || null, category: ('category' in item ? item.category?.trim() : null) || null });
  }
  if (!items.length) throw new RuntimeRequestError('There was nothing to add to the list.');
  if (items.length > MAX_GROCERY_ITEMS) throw new RuntimeRequestError(`Your bot adds up to ${MAX_GROCERY_ITEMS} grocery items at a time. Split the list and ask again.`);
  return items;
}

async function groceryArgs(admin: Admin, scope: ServiceScope, input: GroceryInput): Promise<GroceryArgs> {
  const items = groceryItems(input);
  let listQuery = admin.from('grocery_lists').select('id').eq('family_id', scope.familyId).eq('is_archived', false).is('archived_at', null);
  if (input.list_id) listQuery = listQuery.eq('id', input.list_id);
  const { data: lists, error: listError } = await listQuery.limit(2);
  if (listError || lists?.length !== 1) throw new Error('Choose one existing unarchived grocery list');
  return { list_id: lists[0].id, items };
}

/** A to-do with every choice settled before the bot sees it: its list, its
 * assignee (the asker unless someone else is named) and its due day. */
async function todoArgs(admin: Admin, scope: ServiceScope, input: TodoInput): Promise<TodoArgs> {
  const title = (input.title ?? input.task ?? '').trim();
  if (!title) throw new RuntimeRequestError('A task needs a title.');
  const due = input.due_date?.trim() || null;
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new RuntimeRequestError('Give the due date as a calendar day.');
  let listId: string;
  if (input.list_id) {
    const { data, error } = await admin.from('todo_lists').select('id').eq('id', input.list_id).eq('family_id', scope.familyId).is('archived_at', null).maybeSingle();
    if (error || !data) throw new Error('Choose one existing open to-do list');
    listId = data.id;
  } else {
    const list = await ensureTodoListId(admin, scope.familyId, scope.memberId ?? null, DEFAULT_TODO_LIST_NAME, false);
    if (list.error || !list.id) throw new Error('To-do list unavailable');
    listId = list.id;
  }
  const assignee = await resolveAssigneeId({ ...scope, db: admin }, input, { requireActive: true });
  if (!assignee.ok) throw new RuntimeRequestError(assignee.error);
  const notes = input.notes?.trim() || null;
  return { list_id: listId, title, notes, due_date: due, priority: input.priority ?? null,
    assignee_id: assignee.data ?? scope.memberId ?? null };
}

/** No fallback to local task execution after dispatch uncertainty. The app
 * still owns the current membership/trust gate and canonical domain receipt. */
export async function admitRuntimeTool(scope: ServiceScope, name: string, rawInput: unknown) {
  const config = personalRuntimeConfig();
  if (!config) throw new Error('Bot runtime is not configured');
  if (!TOOL_NAMES.has(name) || !scope.userId || !scope.memberId ||
      !scope.runId || !scope.stepId || !scope.requestId || (scope.role !== 'parent' && scope.role !== 'adult')) throw new Error('Runtime operation is outside the enabled profile');
  if (await runtimeRoute(scope, name) !== 'runtime') throw new Error('Runtime operation is outside the enabled profile');
  const admin = createServiceClient();
  const { data: member, error: memberError } = await admin.from('family_members').select('id,role')
    .eq('id', scope.memberId).eq('family_id', scope.familyId).eq('user_id', scope.userId).eq('is_active', true).maybeSingle();
  if (memberError || !member || member.role !== scope.role) throw new Error('Runtime actor is no longer current');
  const { data: auth, error: authError } = await admin.auth.admin.getUserById(scope.userId);
  if (authError || !auth.user?.email || !await personalBotEligible(auth.user) || await isChildLoginAccount(admin, auth.user)) throw new Error('Runtime account unavailable');
  const authority = { accountId: scope.userId, email: auth.user.email,
    scopeKey: createHash('sha256').update('run:' + scope.runId + ':' + scope.userId).digest('hex') };
  const identity = await createPersonalRuntimeClient(config).identity(authority);
  const args = name === 'groceries.addItems'
    ? await groceryArgs(admin, scope, rawInput as GroceryInput)
    : await todoArgs(admin, scope, rawInput as TodoInput);
  const now = Math.floor(Date.now() / 1000);
  const proposed = validateOperation(canonicalJson({ contract_version: '0.1.0', policy_version: '0.1.0', environment: runtimeEnvironment(),
    binding: { family_id: scope.familyId, actor_user_id: scope.userId, actor_member_id: scope.memberId,
      request_id: scope.requestId, run_id: scope.runId, step_id: scope.stepId, agent_id: identity.agentId,
      runtime_space_id: identity.runtimeSpaceId, runtime_actor_id: identity.runtimeActorId },
    tool: name, args, expires_at: now + 900 }), now);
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
  return { runtimeTaskId: receipt.runtimeTaskId, tool: stored.operation.tool, args: stored.operation.args, authority,
    operationKey: stored.operation_key, operationHash: stored.operation_hash };
}

export type RuntimeAdmission = NonNullable<Awaited<ReturnType<typeof admitRuntimeTool>>>;

type GroceryRow = { id: string; name: string; quantity: string | null; category: string | null };

/** Each asked-for item reads back as exactly one open row, added now or already there. */
async function groceryEffect(admin: Admin, scope: ServiceScope, args: GroceryArgs, data: unknown) {
  const output = data as { added?: GroceryRow[]; skipped?: string[] };
  const read = await admin.from('grocery_items').select('id,list_id,name,quantity,category,is_checked')
    .eq('family_id', scope.familyId).eq('list_id', args.list_id).eq('is_checked', false);
  if (read.error || !read.data) throw new Error('Effect readback unavailable');
  const rows = args.items.map(item => {
    const matches = read.data.filter(row => normalizeName(row.name) === normalizeName(item.name));
    if (matches.length !== 1) throw new Error('Effect readback is not unique');
    const row = matches[0];
    const added = output.added?.find(entry => entry.id === row.id);
    if (added && (added.name !== row.name || added.quantity !== row.quantity || added.category !== row.category)) throw new Error('Effect readback changed');
    if (!added && !output.skipped?.some(skipped => normalizeName(skipped) === normalizeName(row.name))) throw new Error('No matching effect evidence');
    return { id: row.id, name: row.name, quantity: row.quantity, category: row.category, is_checked: false as const,
      disposition: added ? 'added' as const : 'already_present' as const };
  });
  return { table: 'grocery_items' as const, list_id: args.list_id, rows, verified: true as const };
}

/** The to-do the tool returned is in the family, on the frozen list, under the frozen title. */
async function todoEffect(admin: Admin, scope: ServiceScope, args: TodoArgs, data: unknown) {
  const output = data as { id?: string };
  if (!output.id) throw new Error('No matching effect evidence');
  const read = await admin.from('todo_items').select('id,list_id,title,is_done')
    .eq('id', output.id).eq('family_id', scope.familyId).maybeSingle();
  if (read.error || !read.data) throw new Error('Effect readback unavailable');
  const row = read.data;
  if (row.list_id !== args.list_id || row.title !== args.title || row.is_done !== false) throw new Error('Effect readback changed');
  return { table: 'todo_items' as const, id: row.id, list_id: row.list_id, title: row.title,
    is_done: false as const, disposition: 'added' as const, verified: true as const };
}

/** Recovery sends the same verified receipt, never a second domain effect. */
export async function confirmRuntimeEffect(scope: ServiceScope, admitted: RuntimeAdmission, outcome: ToolOutcome): Promise<ToolOutcome> {
  if (outcome.status !== 'ok' || outcome.verified === false) return outcome;
  try {
    const admin = createServiceClient();
    const effect = admitted.tool === 'groceries.addItems'
      ? await groceryEffect(admin, scope, admitted.args as GroceryArgs, outcome.data)
      : await todoEffect(admin, scope, admitted.args as TodoArgs, outcome.data);
    const terminal = { operationKey: admitted.operationKey, operationHash: admitted.operationHash,
      runtimeTaskId: admitted.runtimeTaskId, effect };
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
