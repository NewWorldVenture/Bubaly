// The assistant's `recipes.importFromLink`: the same import a parent runs from
// the recipes page, offered to the assistant behind an approval card.
//
// It is `medium` risk although it only creates a row, because it has Bubaly's
// server open a page the conversation named. The card must say which site,
// a repeated call must not save twice, and a guest's assistant must not reach
// the page at all.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceScope } from '@/lib/services/types';

const harness = vi.hoisted(() => ({ reads: [] as string[], saves: [] as string[] }));

vi.mock('@/lib/recipes/link-import', () => ({
  readRecipeFromLink: async (url: string) => {
    harness.reads.push(url);
    return { ok: false, reason: 'no_recipe', sourceUrl: url };
  },
  saveLinkedRecipe: async (_db: unknown, owner: { familyId: string }) => {
    harness.saves.push(owner.familyId);
    return { ok: false, reason: 'insert_failed', error: null };
  },
}));

const { getTool } = await import('@/lib/ai/tools/registry');

const scope = (role: string) => ({
  db: {}, familyId: `fam-${role}`, userId: 'user-1', memberId: 'member-1', role, actorKind: 'ai', tz: 'UTC',
}) as unknown as ServiceScope;

beforeEach(() => { harness.reads = []; harness.saves = []; });

describe('recipes.importFromLink', () => {
  const tool = getTool('recipes.importFromLink')!;

  it('is registered as a medium-risk meal-planning create, under its flat names too', () => {
    expect(tool).toBeTruthy();
    expect(tool).toMatchObject({ domain: 'meal_planning', capability: 'create', risk: 'medium', readOnly: false });
    expect(getTool('import_recipe_from_link')).toBe(tool);
    expect(getTool('recipes_importFromLink')).toBe(tool);
  });

  it('tells the approval card which site the server will open', () => {
    const lines = tool.consequences!({ url: 'https://Cooking.Example.com/r/soup?utm_source=x' });
    expect(lines.join(' ')).toContain('cooking.example.com');
    expect(lines.join(' ')).toContain('Saves that recipe');
  });

  it('keys a repeat of the same page, however it was spelled, to one call', () => {
    const key = tool.idempotencyFrom!({ url: 'https://cooking.example.com/r/soup#top' }, scope('parent'));
    expect(key).toBe('recipes.importFromLink:https://cooking.example.com/r/soup');
    expect(tool.idempotencyFrom!({ url: 'https://cooking.example.com/r/soup?fbclid=1' }, scope('parent'))).toBe(key);
    expect(tool.idempotencyFrom!({ url: 'javascript:alert(1)' }, scope('parent'))).toBeNull();
  });

  it("refuses a guest's assistant before the page is opened", async () => {
    const result = await tool.execute(scope('guest'), { url: 'https://cooking.example.com/r/soup' });
    expect(result.ok).toBe(false);
    expect(harness.reads).toEqual([]);
    expect(harness.saves).toEqual([]);
  });

  it('a page with no recipe saves nothing and says to paste the ingredients', async () => {
    const result = await tool.execute(scope('parent'), { url: 'https://cooking.example.com/r/story' });
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain('Paste the ingredients');
    expect(harness.reads).toEqual(['https://cooking.example.com/r/story']);
    expect(harness.saves).toEqual([]);
  });
});
