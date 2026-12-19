// The home page's insight card (components/dashboard/insight-hero.tsx) hides
// itself the moment Dismiss is pressed and then asks the server. When the
// server refused (a stale card, a session that ended, a failed write), the card
// came back with no word at all, so the parent pressed Dismiss again into the
// same refusal. The refusal's own message (dismissInsightAction already returns
// a translated one) now reaches the user.
//
// Driven through the REAL InsightHero with the server action mocked
// (tests/helpers/module-harness.tsx).
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, click, has, render } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const outcome = vi.hoisted(() => ({ value: { ok: true } as { ok: boolean; error?: string }, refreshes: 0 }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => { outcome.refreshes += 1; } }) }));
vi.mock('@/components/ai/why-this', () => ({ WhyThis: () => null }));
vi.mock('@/app/(app)/dashboard/insight-actions', () => ({ dismissInsightAction: async () => outcome.value }));

const { InsightHero } = await import('@/components/dashboard/insight-hero');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
const INSIGHT = { id: 'insight-1', kind: 'homework', title: 'Spelling test tomorrow', detail: 'Ben has not practised yet.', href: '/dashboard/homework' };

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  outcome.refreshes = 0;
});
afterEach(() => vi.restoreAllMocks());

const screen = () => render(h.hooks, createElement(InsightHero, { insight: INSIGHT }));

describe('a dismissed insight that did not save says so', () => {
  it('brings the card back and shows the server\'s reason', async () => {
    outcome.value = { ok: false, error: 'That insight could not be found.' };
    await click(byName(screen(), t('insightHero.dismissInsight'), 'button'));

    expect(has(screen(), INSIGHT.title)).toBe(true);
    expect(h.toasts.error).toEqual(['That insight could not be found.']);
    expect(outcome.refreshes).toBe(0);
  });

  it('a dismissal that saved hides the card and says nothing more (control)', async () => {
    outcome.value = { ok: true };
    await click(byName(screen(), t('insightHero.dismissInsight'), 'button'));

    expect(screen()).toBeNull();
    expect(h.toasts.error).toEqual([]);
    expect(outcome.refreshes).toBe(1);
  });
});
