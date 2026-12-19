// components/metrics/signal-precision-card.tsx — the server-rendered card that
// tells a household (on /dashboard/family-signals) or the platform admin (on
// /admin/ai-activity) how many of the last week's signals and autopilot
// suggestions were accepted rather than dismissed.
//
// It has one control: when the counts could not be read, the card says so in an
// alert and offers a "Try again" link back to the page that rendered it, which
// reloads the page and so re-reads the counts. The card writes nothing and
// takes no role: the page that mounts it decides who sees it and whose counts
// are read.
//
// The real SignalPrecisionCard, called as the server component it is; only the
// request (next/headers) is mocked, to choose the reader's language.
import { existsSync } from 'node:fs';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signalPrecision } from '@/lib/metric/signal-precision';
import { allByName, byName, nodes, text, type Node } from './helpers/module-harness';

const request = vi.hoisted(() => ({ locale: undefined as string | undefined }));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'bubaly-locale' && request.locale ? { value: request.locale } : undefined) }),
  headers: async () => ({ get: () => null }),
}));

const { SignalPrecisionCard } = await import('@/components/metrics/signal-precision-card');

const alerts = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.props.role === 'alert');
const links = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.type === 'a');

beforeEach(() => { request.locale = undefined; });

describe('the signal precision card', () => {
  it('CONTROL-7546ACB46DF9 the Try again link appears only when the counts could not be read, sits in the alert, and leads back to the page that rendered the card', async () => {
    const family = await SignalPrecisionCard({ result: { available: false }, retryHref: '/dashboard/family-signals' });
    const admin = await SignalPrecisionCard({ result: { available: false }, retryHref: '/admin/ai-activity', allFamilies: true });

    // The failure is announced, and is never shown as a number.
    const [alert] = alerts(family);
    expect(alerts(family)).toHaveLength(1);
    expect(text(alert)).toContain('Signal precision is unavailable. Try again.');
    expect(text(family)).not.toContain('%');
    expect(text(family)).not.toContain('No recorded decisions');

    // One link, named, inside the alert, with nothing nested that would add a
    // second tab stop.
    expect(links(family)).toHaveLength(1);
    const retry = byName(family, 'Try again', 'a');
    expect(retry).toBe(links(family)[0]);
    expect(nodes(alert)).toContain(retry);
    expect(allByName(family, 'Try again')).toHaveLength(1);
    expect(nodes(retry)).toHaveLength(1);
    expect(retry.props.target).toBeUndefined();

    // Following it is a plain navigation to the page the card is on, which
    // re-runs that page's read. The two mounts lead to two different pages.
    expect(retry.props.href).toBe('/dashboard/family-signals');
    expect(existsSync('app/(app)/dashboard/family-signals/page.tsx')).toBe(true);
    const adminRetry = byName(admin, 'Try again', 'a');
    expect(adminRetry.props.href).toBe('/admin/ai-activity');
    expect(existsSync('app/(app)/admin/ai-activity/page.tsx')).toBe(true);
    expect(text(family)).toContain('Your household');
    expect(text(admin)).toContain('All households');
  });

  it('offers no retry when the counts were read, whether there were decisions or none', async () => {
    const none = await SignalPrecisionCard({ result: { available: true, data: signalPrecision([]) }, retryHref: '/dashboard/family-signals' });
    expect(links(none)).toHaveLength(0);
    expect(alerts(none)).toHaveLength(0);
    expect(text(none)).toContain('No recorded decisions in this period.');
    expect(text(none)).not.toContain('%');

    const some = await SignalPrecisionCard({
      result: {
        available: true,
        data: signalPrecision([
          { kind: 'family_signals', status: 'acknowledged', count: 3 },
          { kind: 'family_signals', status: 'dismissed', count: 1 },
          { kind: 'autopilot', status: 'dismissed', count: 4 },
        ]),
      },
      retryHref: '/dashboard/family-signals',
    });
    expect(links(some)).toHaveLength(0);
    expect(alerts(some)).toHaveLength(0);
    // 3 accepted of 8 decided is 37.5%, shown rounded, with the counts beside it.
    expect(text(some)).toContain('38%');
    expect(text(some)).toContain('3 accepted out of 8 decided');
    const terms = nodes(some).filter((node) => node.type === 'dt').map((node) => text(node));
    const values = nodes(some).filter((node) => node.type === 'dd').map((node) => text(node));
    expect(terms).toEqual(['Family signals', 'Autopilot']);
    expect(values).toEqual(['75% · 3 of 4', '0% · 0 of 4']);
  });

  it('names the retry link in the reader\'s language', async () => {
    request.locale = 'de-DE';
    const tree = await SignalPrecisionCard({ result: { available: false }, retryHref: '/dashboard/family-signals' });
    const retry = byName(tree, 'Erneut versuchen', 'a');
    expect(retry.props.href).toBe('/dashboard/family-signals');
    expect(allByName(tree, 'Try again')).toHaveLength(0);
    expect(text(alerts(tree)[0])).toContain('Die Signalpräzision ist nicht verfügbar.');
  });
});
