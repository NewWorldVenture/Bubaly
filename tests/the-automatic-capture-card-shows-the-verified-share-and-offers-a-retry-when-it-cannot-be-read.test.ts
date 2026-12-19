// components/metrics/automatic-capture-card.tsx — the "Verified automatic
// capture share" card at the top of /dashboard/intelligence. It is a server
// component with one control: when the share could not be read, a "Try again"
// link that reloads the page (the page is force-dynamic, so a reload re-reads).
// It writes nothing and takes no role, so there is nothing to refuse.
//
// The real AutomaticCaptureCard, awaited as the server would, then read with
// tests/helpers/module-harness.tsx. The failed result comes from the real
// loader, given a database whose every read errors.
import { existsSync, readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { allByName, byName, nodes, render, text } from './helpers/module-harness';
import type { AutomaticCaptureResult } from '@/lib/metric/automatic-capture-server';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('server-only', () => ({}));
vi.mock('@/lib/i18n/server', async () => {
  const { getMessages } = await import('@/lib/i18n/messages');
  const { localeOrDefault } = await import('@/lib/i18n/locales');
  return { getLocaleContext: async () => ({ locale: localeOrDefault('en-US'), messages: getMessages('en-US') }) };
});

const { AutomaticCaptureCard } = await import('@/components/metrics/automatic-capture-card');
const { loadAutomaticCaptureShare } = await import('@/lib/metric/automatic-capture-server');

const now = new Date('2026-09-09T12:00:00Z');
const measured: AutomaticCaptureResult = {
  ok: true,
  data: { since: '2026-09-02T12:00:00Z', until: '2026-09-09T12:00:00Z', total: 8, automatic: 3, unknown: 5, minimumPercent: 37.5 },
};

/** A database whose every query resolves to an error, whatever filters it is given. */
function brokenDatabase() {
  const reads: string[] = [];
  const query: object = new Proxy({}, {
    get(_target, key) {
      if (key === 'then') {
        return (resolve: (value: { data: null; error: Error }) => unknown) => resolve({ data: null, error: new Error('database is down') });
      }
      return () => query;
    },
  });
  const db = { from: (table: string) => { reads.push(table); return query; } };
  return { db: db as unknown as Parameters<typeof loadAutomaticCaptureShare>[0], reads };
}

async function card(result: AutomaticCaptureResult) {
  return render(h.hooks, await AutomaticCaptureCard({ result }) as ReactElement);
}

describe('the automatic capture card', () => {
  it('CONTROL-F711FF96DC21 when the share cannot be read, Try again is one named link that reloads the intelligence page', async () => {
    const { db, reads } = brokenDatabase();
    const failed = await loadAutomaticCaptureShare(db, 'family-1', now);
    expect(reads).toContain('calendar_events');
    expect(failed).toEqual({ ok: false });

    const tree = await card(failed);
    expect(text(tree)).toContain('Verified automatic capture share');
    // The failure is announced, and is not dressed up as a measured zero.
    const status = nodes(tree).filter((node) => node.props.role === 'status');
    expect(status).toHaveLength(1);
    expect(text(status[0])).toBe('Capture share is unavailable. Refresh to try again.');
    expect(text(tree)).not.toContain('At least');
    expect(text(tree)).not.toContain('No supported records');

    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const retry = byName(tree, 'Try again', 'a');
    expect(retry).toBe(links[0]);
    expect(allByName(tree, 'Try again')).toHaveLength(1);
    expect(retry.props.href).toBe('/dashboard/intelligence');
    // A plain anchor with no target: following it is a full document load of
    // the page that mounts this card, and that page is rendered afresh on every
    // request, so the load re-runs the read that failed.
    expect(retry.props.target).toBeUndefined();
    expect(retry.props.onClick).toBeUndefined();
    expect(nodes(retry).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(existsSync('app/(app)/dashboard/intelligence/page.tsx')).toBe(true);
    const page = readFileSync('app/(app)/dashboard/intelligence/page.tsx', 'utf8');
    expect(page).toContain("export const dynamic = 'force-dynamic'");
    expect(page).toContain('<AutomaticCaptureCard result={automaticCapture} />');
  });

  it('shows the measured lower bound, the counts and the unknowns, with no retry link', async () => {
    const tree = await card(measured);
    expect(text(tree)).toContain('At least 37.5%');
    expect(text(tree)).toContain('3 of 8 supported records have verified automatic capture.');
    expect(text(tree)).toContain('5 records have an unknown capture source; they are not assumed manual.');
    expect(text(tree)).toContain('Based on calendar events, tasks, bills, and family reminders');
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);
    expect(nodes(tree).filter((node) => node.props.role === 'status')).toHaveLength(0);
  });

  it('says there is nothing to measure when no supported record was created, with no retry link', async () => {
    const tree = await card({ ok: true, data: { ...measured.data, total: 0, automatic: 0, unknown: 0, minimumPercent: null } });
    expect(text(tree)).toContain('No supported records were created in the last seven days.');
    expect(text(tree)).not.toContain('At least');
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);
  });

  it('names the card region by its heading', async () => {
    const tree = await card(measured);
    const section = nodes(tree).filter((node) => node.type === 'section');
    expect(section).toHaveLength(1);
    const heading = nodes(tree).filter((node) => node.type === 'h2');
    expect(heading).toHaveLength(1);
    expect(section[0].props['aria-labelledby']).toBe(heading[0].props.id);
    expect(text(heading[0])).toBe('Verified automatic capture share');
  });
});
