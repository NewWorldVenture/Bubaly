import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MigratePage from '@/app/(app)/dashboard/migrate/page';
import { getMessages, translate } from '@/lib/i18n/messages';
import type { LocaleCode } from '@/lib/i18n/locales';

// The "Recent imports" list on Switch to Bubaly names each import by the app
// it came from. The import from "another app" is stored under the key `other`,
// which is not a name: it, and any key this build does not know, reads as
// "An import" in the reader's language rather than a raw key.

const state = vi.hoisted(() => ({ locale: 'en-US' as LocaleCode, rows: [] as unknown[] }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: state.locale }) }), headers: async () => new Headers() }));
vi.mock('@/lib/supabase/auth', () => ({
  requireFeature: async () => ({ active: { familyId: 'f1', family: { timezone: 'UTC' } } }),
}));
vi.mock('@/lib/supabase/server', () => {
  const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: async () => ({ data: state.rows, error: null }) };
  return { createServer: async () => ({ from: () => chain }) };
});
vi.mock('@/components/migrate/migrate-wizard', () => ({ MigrateWizard: () => null }));

type Node = ReactElement<Record<string, unknown>>;
function nodes(node: ReactNode): Node[] {
  return Array.isArray(node) ? node.flatMap(nodes) : isValidElement<Record<string, unknown>>(node) ? [node, ...nodes(node.props.children as ReactNode)] : [];
}
const text = (node: ReactNode): string => Array.isArray(node) ? node.map(text).join('')
  : typeof node === 'string' || typeof node === 'number' ? String(node)
    : isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : '';
const row = (id: string, source: string) => ({ id, action: 'import', resource: 'migration', metadata: { source, counts: { tasks: 2 } }, created_at: '2026-12-01T10:00:00Z' });
const names = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'li').map((li) => text(nodes(li).find((n) => n.type === 'span')));

beforeEach(() => { state.locale = 'en-US'; state.rows = []; });

describe('Switch to Bubaly — recent imports', () => {
  it('names a known app, and calls an import from another app or an unknown source “An import”', async () => {
    state.rows = [row('a', 'cozi'), row('b', 'other'), row('c', 'mystery-app')];
    expect(names(await MigratePage())).toEqual(['Cozi', 'An import', 'An import']);
  });

  it('says it in the reader’s language', async () => {
    state.locale = 'de-DE';
    state.rows = [row('b', 'other')];
    expect(names(await MigratePage())).toEqual([translate(getMessages('de-DE'), 'dashboardMigrate.anImport')]);
  });
});
