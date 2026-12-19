import { describe, expect, it } from 'vitest';
import { INTEGRATION_HASHES } from '@/lib/bubaly-runtime/integration-policy';
import { canonicalJson, MAX_GROCERY_ITEMS, validateOperation } from '@/lib/bubaly-runtime/operation-validator';

const now = 2_000_000_000;
const binding = {
  family_id: '11111111-1111-4111-8111-111111111111', actor_user_id: '22222222-2222-4222-8222-222222222222',
  actor_member_id: '33333333-3333-4333-8333-333333333333', request_id: '44444444-4444-4444-8444-444444444444',
  run_id: '55555555-5555-4555-8555-555555555555', step_id: '66666666-6666-4666-8666-666666666666',
  agent_id: '77777777-7777-4777-8777-777777777777', runtime_space_id: 'fixture_space', runtime_actor_id: 'fixture_actor',
};
const listId = '88888888-8888-4888-8888-888888888888';
const base = { contract_version: '0.1.0', policy_version: '0.1.0', environment: 'production', binding, expires_at: now + 60 };
const grocery = (items: unknown[]) => ({ ...base, tool: 'groceries.addItems', args: { list_id: listId, items } });
const todo = (args: Record<string, unknown> = {}) => ({ ...base, tool: 'tasks.createTodo', args: {
  list_id: listId, title: 'Book the dentist', notes: null, due_date: '2027-01-05', priority: 'high',
  assignee_id: '33333333-3333-4333-8333-333333333333', ...args } });
const valid = (value: unknown) => validateOperation(canonicalJson(value), now);

describe('the operations Bubaly Bot can take', () => {
  it('pins the same policy and contract as the bot runtime', () => {
    // The runtime holds the same two hashes. A change on one side alone makes
    // every dispatch fail its signature check, so both change together.
    expect(INTEGRATION_HASHES).toEqual({
      policySha256: 'c4254038b16a68169ee16b84d38271942cb19f79eeac07def7b4c161250a78a2',
      contractSha256: 'b6efc94c8461dafa1bba587be9b42fe0d5497dbc1a2f0af6ebe348b0015d1bcb',
    });
  });

  it('accepts a grocery addition of up to the item limit, in production', () => {
    const items = Array.from({ length: MAX_GROCERY_ITEMS }, (_, i) => ({ name: `Item ${i}`, quantity: null, category: null }));
    expect(valid(grocery(items)).operation.tool).toBe('groceries.addItems');
    expect(() => valid(grocery([...items, { name: 'One more', quantity: null, category: null }]))).toThrow();
    expect(() => valid(grocery([]))).toThrow();
  });

  it('refuses one grocery name twice, whatever its case', () => {
    expect(() => valid(grocery([{ name: 'Milk', quantity: null, category: null }, { name: 'milk', quantity: '2', category: null }]))).toThrow();
  });

  it('accepts a whole to-do and gives it its own key per step', () => {
    const a = valid(todo());
    const b = valid({ ...todo(), binding: { ...binding, step_id: '99999999-9999-4999-8999-999999999999' } });
    expect(a.operation.tool).toBe('tasks.createTodo');
    expect(a.idempotency_key).not.toBe(b.idempotency_key);
    expect(valid(todo({ notes: 'Call before 5\nAsk about Saturdays', due_date: null, priority: null, assignee_id: null }))).toBeTruthy();
  });

  it('refuses a to-do with a missing field, a loose date, an unknown priority or a bad assignee', () => {
    const { notes: _notes, ...withoutNotes } = todo().args;
    expect(() => valid({ ...todo(), args: withoutNotes })).toThrow();
    expect(() => valid(todo({ due_date: 'next Friday' }))).toThrow();
    expect(() => valid(todo({ priority: 'asap' }))).toThrow();
    expect(() => valid(todo({ assignee_id: 'Mom' }))).toThrow();
    expect(() => valid(todo({ title: '' }))).toThrow();
    expect(() => valid(todo({ title: 'Tab\there' }))).toThrow();
  });

  it('refuses tools and environments outside the policy', () => {
    expect(() => valid({ ...todo(), tool: 'finances.addTransaction' })).toThrow();
    expect(() => valid({ ...todo(), environment: 'staging' })).toThrow();
  });
});
