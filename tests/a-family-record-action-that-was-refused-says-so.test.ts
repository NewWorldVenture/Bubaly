// The small buttons the family pages share (components/family/record-actions.tsx)
// drove their server actions and threw the answer away:
//   - DeleteButton (emergency contacts, automation rules, routines, memories)
//     deleted on one tap with no question, and a refusal (a role that may not
//     delete that record, a row already gone) left the row on screen after the
//     refresh with no word;
//   - RecommendationActions' Accept and Dismiss did the same with
//     setRecommendationStatus.
// AutomationApproval in the same file already showed its refusals. Delete now
// asks first ("Delete this item?"), and every refusal's own reason reaches the
// user; nothing refreshes on a refusal.
//
// Driven through the REAL components with the server actions mocked
// (tests/helpers/module-harness.tsx).
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, click, render } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  answer: { ok: true } as { ok: true } | { ok: false; error: string },
  deleted: [] as string[],
  statuses: [] as string[],
  refreshes: 0,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => { server.refreshes += 1; } }) }));
vi.mock('@/lib/family/actions', () => ({
  deleteFamilyRecord: async (_table: string, id: string) => { server.deleted.push(id); return server.answer; },
  setRecommendationStatus: async (_id: string, status: string) => { server.statuses.push(status); return server.answer; },
  resolveAutomationRun: async () => server.answer,
}));

const { DeleteButton, RecommendationActions } = await import('@/components/family/record-actions');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
const REFUSED = { ok: false as const, error: 'Only a parent or adult can change this.' };

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.confirmAnswer = true;
  server.answer = { ok: true };
  server.deleted = []; server.statuses = []; server.refreshes = 0;
});
afterEach(() => vi.restoreAllMocks());

const deleteButton = () => render(h.hooks, createElement(DeleteButton, { table: 'family_memories', id: 'memory-1' }));
const recommendation = () => render(h.hooks, createElement(RecommendationActions, { id: 'rec-1' }));

describe('Delete on a family record', () => {
  it('asks first, and a cancelled question deletes nothing', async () => {
    h.confirmAnswer = false;
    await click(byName(deleteButton(), 'Delete', 'button'));
    expect(server.deleted).toEqual([]);
    expect(server.refreshes).toBe(0);
  });

  it('shows a refusal\'s reason and does not refresh', async () => {
    server.answer = REFUSED;
    await click(byName(deleteButton(), 'Delete', 'button'));
    expect(server.deleted).toEqual(['memory-1']);
    expect(h.toasts.error).toEqual([REFUSED.error]);
    expect(server.refreshes).toBe(0);
  });

  it('a confirmed delete that saved refreshes the page (control)', async () => {
    await click(byName(deleteButton(), 'Delete', 'button'));
    expect(server.deleted).toEqual(['memory-1']);
    expect(h.toasts.error).toEqual([]);
    expect(server.refreshes).toBe(1);
  });
});

describe('Accept and Dismiss on a recommendation', () => {
  it('shows a refusal\'s reason and does not refresh', async () => {
    server.answer = REFUSED;
    await click(byName(recommendation(), t('recordActions.accept'), 'button'));
    expect(server.statuses).toEqual(['accepted']);
    expect(h.toasts.error).toEqual([REFUSED.error]);
    expect(server.refreshes).toBe(0);
  });

  it('a dismissal that saved refreshes the page (control)', async () => {
    await click(byName(recommendation(), t('recordActions.dismiss'), 'button'));
    expect(server.statuses).toEqual(['dismissed']);
    expect(h.toasts.error).toEqual([]);
    expect(server.refreshes).toBe(1);
  });
});
