// components/modules/trust-activity-tab.tsx — Trust Center → Activity. It reads
// nothing itself: trust-module.tsx hands it the persisted ledger, the autonomy
// dials and the read/withheld slice names. Its controls are the retry on a
// failed read, the link to the dials in Settings, and one "Open run" link per
// ledger row that belongs to a concierge run.
//
// The real TrustActivityTab, rendered with tests/helpers/module-harness.tsx.
// Only the router, next/link and the locale provider are mocked.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { TrustActivity, TrustToolCall } from '@/lib/trust/activity';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const { TrustActivityTab } = await import('@/components/modules/trust-activity-tab');

const call = (over: Partial<TrustToolCall>): TrustToolCall => ({
  id: 'call-1',
  toolName: 'create_task',
  domain: null,
  state: 'succeeded',
  actorKind: 'ai',
  createdAt: '2026-03-04T15:05:00.000Z',
  durationMs: 120,
  error: null,
  runId: null,
  ...over,
} as TrustToolCall);

function activity(over: Partial<TrustActivity> = {}): TrustActivity {
  return {
    toolCalls: [],
    hiddenToolCalls: 0,
    dials: {
      enabled: true,
      defaultBehavior: 'recommend',
      categories: [{ domain: 'money', behavior: 'prepare', inherited: false }],
    },
    contextReads: [],
    canSeeContext: true,
    ...over,
  } as TrustActivity;
}

type Props = Parameters<typeof TrustActivityTab>[0];
const tab = (props: Props) => render(h.hooks, createElement(TrustActivityTab, props));

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.timeZone = 'UTC';
  router.refresh.mockReset();
  router.push.mockReset();
  router.replace.mockReset();
});

describe('the Trust Center activity tab', () => {
  it('CONTROL-7DA8F8388C09 a failed read shows the error with a Try again button that refreshes the route, and no ledger', async () => {
    const tree = tab({ activity: null, error: 'The ledger is unreachable right now.', policies: [] });
    expect(text(tree)).toContain('The ledger is unreachable right now.');
    // Fail closed: none of the three sections renders beside the error.
    expect(text(tree)).not.toContain('What Bubaly did');
    expect(text(tree)).not.toContain('has not taken any action');
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);

    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const retry = byName(tree, 'Try again', 'button');
    expect(retry).toBe(buttons[0]);
    expect(router.refresh).not.toHaveBeenCalled();
    await click(retry);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('CONTROL-7DA8F8388C09 a missing activity with no message still shows the translated could-not-load error and its retry', async () => {
    const tree = tab({ activity: null, error: null, policies: [] });
    expect(text(tree)).toContain('Could not load what Bubaly has done from Supabase. Refresh and try again.');
    expect(text(tree)).not.toContain('trustActivity.');
    await click(byName(tree, 'Try again', 'button'));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-3841092CEB48 the Change these in Settings link opens the settings page that holds the autonomy dials', () => {
    const tree = tab({
      activity: activity({
        dials: {
          enabled: false,
          defaultBehavior: 'recommend',
          categories: [
            { domain: 'money', behavior: 'prepare', inherited: false },
            { domain: 'tasks', behavior: 'recommend', inherited: true },
          ],
        } as TrustActivity['dials'],
      }),
      error: null,
      policies: [
        { domain: 'money', enabled: true },
        { domain: 'money', enabled: true },
        { domain: 'money', enabled: false },
        { domain: 'tasks', enabled: true },
      ],
    });
    const settings = byName(tree, 'Change these in Settings', 'a');
    expect(allByName(tree, 'Change these in Settings')).toHaveLength(1);
    expect(settings.props.href).toBe('/dashboard/settings');
    expect(existsSync('app/(app)/dashboard/settings/page.tsx')).toBe(true);
    // The section the link sits under: the dials, the policy counts that only
    // count ENABLED policies, and the off-switch warning.
    const screen = text(tree);
    expect(screen).toContain('What Bubaly may do on its own');
    expect(screen).toContain('2 policies');
    expect(screen).toContain('1 policy');
    expect(screen).toContain('Prepare');
    expect(screen).toContain('Recommend');
    expect(screen).toContain("Bubaly's autonomous work is switched off for this family.");
  });

  it('CONTROL-8F9096C4C517 each ledger row from a concierge run has an Open run link to that run, and a row with no run has none', () => {
    const tree = tab({
      activity: activity({
        toolCalls: [
          call({ id: 'c-1', toolName: 'pay_bill', runId: 'run-aaa', state: 'succeeded' }),
          call({ id: 'c-2', toolName: 'draft_email', runId: 'run-bbb', state: 'failed', error: 'Mailbox refused', actorKind: 'member' }),
          call({ id: 'c-3', toolName: 'add_note', runId: null, state: 'reserved', actorKind: 'system' }),
        ],
        hiddenToolCalls: 2,
      }),
      error: null,
      policies: [],
    });
    const runs = allByName(tree, 'Open run', 'a');
    expect(runs.map((link) => link.props.href)).toEqual([
      '/dashboard/concierge/runs/run-aaa',
      '/dashboard/concierge/runs/run-bbb',
    ]);
    expect(existsSync('app/(app)/dashboard/concierge/runs/[id]/page.tsx')).toBe(true);
    const rows = nodes(tree).filter((node) => node.type === 'li' && text(node).includes('_'));
    expect(rows).toHaveLength(3);
    expect(allByName(rows[2], 'Open run')).toHaveLength(0);
    expect(text(rows[0])).toContain('Done');
    expect(text(rows[0])).toContain('Mar 4, 3:05 PM');
    expect(text(rows[1])).toContain('Failed');
    expect(text(rows[1])).toContain('Mailbox refused');
    expect(text(rows[1])).toContain('A family member');
    expect(text(rows[2])).toContain('Started');
    expect(text(rows[2])).toContain('Automatic');
    expect(text(tree)).toContain('2 more entries are only shown to parents and adults.');
  });

  it('shows the read and withheld slice names for each request, and hides them from a viewer who may not see them', () => {
    const reads = activity({
      contextReads: [{
        requestId: 'r-1', requestText: 'Plan dinner', intent: null, createdAt: '2026-03-04T15:05:00.000Z',
        read: ['food'], withheld: [],
      }] as TrustActivity['contextReads'],
    });
    const tree = tab({ activity: reads, error: null, policies: [] });
    expect(text(tree)).toContain('Plan dinner');
    expect(text(tree)).toContain('Food and allergies');
    expect(text(tree)).toContain('Nothing withheld');
    const hidden = tab({ activity: { ...reads, canSeeContext: false }, error: null, policies: [] });
    expect(text(hidden)).toContain('What Bubaly reads is only shown to parents and adults.');
    expect(text(hidden)).not.toContain('Plan dinner');
  });
});
