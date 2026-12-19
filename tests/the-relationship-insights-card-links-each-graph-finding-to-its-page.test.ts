// components/reasoning/relationship-insights.tsx — the "Relationships" card the
// briefing, concierge, decisions, operating index, outcomes, playbook and prep
// plan pages show above their own content. It is a server component with one
// kind of control: each finding is a link to the page the finding points at. It
// writes nothing and takes no role, so there is nothing to refuse.
//
// The real RelationshipInsights, awaited as the server would, then read with
// tests/helpers/module-harness.tsx.
import { existsSync } from 'node:fs';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { GitBranch, Link2Off, ShieldAlert, Zap } from 'lucide-react';
import { allByName, byName, nodes, render, text } from './helpers/module-harness';
import type { ReasoningInsight } from '@/lib/reasoning/insights';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES, translate } = await import('@/lib/i18n/messages');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params) };
});
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { RelationshipInsights } = await import('@/components/reasoning/relationship-insights');

// Two findings that point at DIFFERENT pages, so a link that ignored its own
// finding's href could not pass.
const insights: ReasoningInsight[] = [
  { id: 'hub:car', kind: 'hub', title: 'The car is a coordination hub', detail: 'Linked to 4 things', href: '/dashboard/graph', severity: 'attention' },
  { id: 'fragility:ana', kind: 'fragility', title: 'Ana is the only backup for 3 things', detail: 'Name a second person', href: '/dashboard/playbook', severity: 'action' },
  { id: 'ripple:school', kind: 'ripple', title: 'A school change ripples', detail: 'Reaches 2 other things', href: '/dashboard/graph', severity: 'info' },
  { id: 'coverage', kind: 'coverage', title: 'Five things have no links', detail: 'Connect them', href: '/dashboard/graph', severity: 'info' },
];

async function card(list: ReasoningInsight[]) {
  const element = await RelationshipInsights({ insights: list });
  return element ? render(h.hooks, element as ReactElement) : null;
}

describe('the relationship insights card', () => {
  it('CONTROL-CA0B18ED2985 each finding is one named link that goes to that finding\'s own page', async () => {
    const tree = await card(insights);
    expect(text(tree)).toContain('Relationships');

    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(4);
    expect(links.map((link) => link.props.href)).toEqual([
      '/dashboard/graph', '/dashboard/playbook', '/dashboard/graph', '/dashboard/graph',
    ]);

    // The link's name is the finding's title followed by its detail.
    const hub = byName(tree, 'The car is a coordination hubLinked to 4 things', 'a');
    expect(hub).toBe(links[0]);
    expect(hub.props.href).toBe('/dashboard/graph');
    const fragile = byName(tree, 'Ana is the only backup for 3 thingsName a second person', 'a');
    expect(fragile).toBe(links[1]);
    expect(fragile.props.href).toBe('/dashboard/playbook');
    expect(allByName(tree, /coordination hub/, 'a')).toHaveLength(1);

    // Both targets are real routes, and the graph is where the rule set in
    // lib/reasoning/insights.ts sends every finding.
    expect(existsSync('app/(app)/dashboard/graph/page.tsx')).toBe(true);
    expect(existsSync('app/(app)/dashboard/playbook/page.tsx')).toBe(true);

    // A link is a plain anchor: no button nested inside it.
    expect(links.flatMap((link) => nodes(link)).filter((node) => node.type === 'button')).toHaveLength(0);
    // Each kind carries its own icon inside its link.
    const iconOf = (index: number) => nodes(links[index]).map((node) => node.type);
    expect(iconOf(0)).toContain(GitBranch);
    expect(iconOf(1)).toContain(ShieldAlert);
    expect(iconOf(2)).toContain(Zap);
    expect(iconOf(3)).toContain(Link2Off);
  });

  it('shows nothing at all when there are no findings', async () => {
    expect(await card([])).toBeNull();
  });
});
