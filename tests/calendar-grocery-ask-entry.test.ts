import { Children, isValidElement, Suspense, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AskBubaly } from '@/components/concierge/ask-bubaly';
import { CalendarModule } from '@/components/modules/calendar-module';
import { ShoppingModule } from '@/components/modules/shopping-module';
import { moduleFromPathname } from '@/lib/concierge/suggested-prompts';
import CalendarPage from '@/app/(app)/dashboard/calendar/page';
import GroceryPage from '@/app/(app)/dashboard/grocery/page';
import { at } from './helpers/source-order';

const { assertAIAccess, createServer, getUserContext, requireFeature } = vi.hoisted(() => ({
  assertAIAccess: vi.fn(), createServer: vi.fn(), getUserContext: vi.fn(), requireFeature: vi.fn(),
}));
vi.mock('@/lib/server/ai-access', () => ({ assertAIAccess }));
vi.mock('@/lib/supabase/server', () => ({ createServer }));
vi.mock('@/lib/supabase/auth', () => ({ getUserContext, requireFeature }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/components/concierge/ask-bubaly', () => ({ AskBubaly: () => null }));
vi.mock('@/components/modules/calendar-module', () => ({ CalendarModule: () => null }));
vi.mock('@/components/modules/shopping-module', () => ({ ShoppingModule: () => null }));
vi.mock('@/components/outcomes/related-outcomes', () => ({ RelatedOutcomes: () => null }));

const ctx = { active: { familyId: 'synthetic-household' } };
const db = { client: 'request-scoped' };

const journeys = [
  { path: '/dashboard/calendar', context: 'calendar', page: CalendarPage, manual: CalendarModule },
  { path: '/dashboard/grocery', context: 'groceries', page: GroceryPage, manual: ShoppingModule },
] as const;

async function readPage(page: typeof CalendarPage | typeof GroceryPage) {
  const markup = await page();
  const parts = Children.toArray(markup.props.children as ReactNode).filter(isValidElement);
  const panel = parts.find((part) => part.type === Suspense);
  const slot = (panel?.props as { children: ReactElement }).children;
  const ask = await (slot.type as (props: unknown) => Promise<ReactElement | null>)(slot.props);
  return { parts, panel, ask };
}

beforeEach(() => {
  vi.resetAllMocks();
  getUserContext.mockResolvedValue(ctx);
  requireFeature.mockResolvedValue(ctx);
  createServer.mockResolvedValue(db);
});

describe.each(journeys)('$path Bubaly-first module entry', ({ path, context, page, manual }) => {
  it('puts the shared request UI before the manual module after the canonical entitlement permits it', async () => {
    assertAIAccess.mockResolvedValue({ ok: true });
    const { parts, panel, ask } = await readPage(page);
    expect(ask?.type).toBe(AskBubaly);
    expect(ask?.props).toEqual({ variant: 'compact' });
    expect(assertAIAccess).toHaveBeenCalledExactlyOnceWith(ctx, { db });
    const partTypes = parts.map((part) => part.type);
    expect(at(partTypes, manual)).toBeGreaterThan(at(partTypes, panel?.type ?? Suspense));
    expect(moduleFromPathname(path)).toBe(context);
  });

  it.each(['feature_off', 'allowance_exceeded', 'unavailable'])('preserves direct tools when AI is denied (%s)', async (code) => {
    assertAIAccess.mockResolvedValue({ ok: false, code });
    const { ask, parts } = await readPage(page);
    expect(ask).toBeNull();
    expect(parts.some((part) => part.type === manual)).toBe(true);
  });

  it('keeps the route usable if the optional AI lookup throws', async () => {
    assertAIAccess.mockRejectedValue(new Error('test outage'));
    const { ask, parts } = await readPage(page);
    expect(ask).toBeNull();
    expect(parts.some((part) => part.type === manual)).toBe(true);
  });
});

it('retains the independent grocery feature guard prior to any AI work', async () => {
  requireFeature.mockRejectedValue(new Error('grocery feature unavailable'));
  await expect(GroceryPage()).rejects.toThrow('grocery feature unavailable');
  expect(requireFeature).toHaveBeenCalledExactlyOnceWith('/dashboard/grocery');
  expect(assertAIAccess).not.toHaveBeenCalled();
});

it('does not ask for AI entitlement without active family context on Calendar', async () => {
  getUserContext.mockResolvedValue({ needsFamily: true });
  expect((await readPage(CalendarPage)).ask).toBeNull();
  expect(assertAIAccess).not.toHaveBeenCalled();
});
