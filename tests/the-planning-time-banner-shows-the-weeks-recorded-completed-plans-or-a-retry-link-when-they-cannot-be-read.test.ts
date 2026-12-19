// components/metric/time-saved-banner.tsx — the server-rendered banner that
// leads Home and the experience scorecard. It has one control: when the
// completed-plans read failed, a "Try again" link that reloads the page it sits
// on. It writes nothing and takes no role, so there is nothing to refuse.
//
// The real TimeSavedBanner with the real server translator; only the request
// boundary (next/headers) is stubbed, so the locale cookie can be chosen.
import { existsSync, readFileSync } from 'node:fs';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, nodes, text, type Node } from './helpers/module-harness';
import { computeTimeSaved, type TimeSavedResult } from '@/lib/metric/time-saved';

const request = vi.hoisted(() => ({ locale: undefined as string | undefined }));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'bubaly-locale' && request.locale ? { name, value: request.locale } : undefined),
  }),
  headers: async () => ({ get: () => null }),
}));

const { TimeSavedBanner } = await import('@/components/metric/time-saved-banner');

const banner = (result: TimeSavedResult, retryHref = '/home'): Promise<ReactNode> => TimeSavedBanner({ result, retryHref });
const links = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.type === 'a');
const alerts = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.props.role === 'alert');
const measured = (dated: number, undated = 0): TimeSavedResult =>
  ({ available: true, data: computeTimeSaved([{ kind: 'run', count: dated }], undated) });

beforeEach(() => { request.locale = undefined; });

describe('the planning-time banner', () => {
  it('CONTROL-0CEB664B66FB the Try again link is the one control of the failed-read alert and reloads the page it was mounted on', async () => {
    const home = await banner({ available: false }, '/home');
    // The failure is announced, and is not dressed up as a count of zero.
    expect(alerts(home)).toHaveLength(1);
    expect(text(alerts(home)[0])).toContain('We could not read the recorded completed plans.');
    expect(text(home)).not.toMatch(/\d/);

    expect(links(home)).toHaveLength(1);
    const retry = byName(home, 'Try again', 'a');
    expect(retry).toBe(links(home)[0]);
    expect(nodes(alerts(home)[0])).toContain(retry);
    expect(retry.props.href).toBe('/home');
    // A plain anchor: following it is a full request, so the read runs again.
    expect(retry.props.onClick).toBeUndefined();
    expect(retry.props.target).toBeUndefined();
    expect(nodes(home).filter((node) => node.type === 'button')).toHaveLength(0);

    // The second mount site lands on a different page, so the href is the prop.
    const scorecard = await banner({ available: false }, '/dashboard/experience');
    expect(byName(scorecard, 'Try again', 'a').props.href).toBe('/dashboard/experience');

    // Both mount sites send the member back to the page that failed, and both exist.
    expect(existsSync('app/(app)/home/page.tsx')).toBe(true);
    expect(readFileSync('app/(app)/home/page.tsx', 'utf8')).toContain('<TimeSavedBanner result={timeSaved} retryHref="/home" />');
    expect(readFileSync('app/(app)/dashboard/experience/page.tsx', 'utf8'))
      .toContain('<TimeSavedBanner result={timeSaved} retryHref="/dashboard/experience" />');
  });

  it('names the Try again link and the failure in the member\'s own language', async () => {
    request.locale = 'de-DE';
    const tree = await banner({ available: false });
    expect(byName(tree, 'Erneut versuchen', 'a').props.href).toBe('/home');
    expect(allByName(tree, 'Try again')).toHaveLength(0);
    expect(text(alerts(tree)[0])).toContain('Die erfassten abgeschlossenen Pläne konnten nicht gelesen werden.');
  });

  it('offers no retry link when the read succeeded, and shows the week\'s plans and the modeling assumption instead', async () => {
    const tree = await banner(measured(2, 3));
    expect(links(tree)).toHaveLength(0);
    expect(alerts(tree)).toHaveLength(0);
    expect(text(tree)).toContain('24 min modeled planning time · last 7 days');
    expect(text(tree)).toContain('· 2 recorded completed plans');
    expect(text(tree)).toContain('Assumes 12 minutes per dated completed plan');
    expect(text(tree)).toContain('3 completed plans have no completion date and are excluded');
  });

  it('switches the headline from minutes to hours once the modeled time reaches an hour', async () => {
    expect(text(await banner(measured(4)))).toContain('48 min modeled planning time');
    expect(text(await banner(measured(5)))).toContain('1 hour modeled planning time');
    expect(text(await banner(measured(6)))).toContain('1.2 hours modeled planning time');
  });

  it('renders nothing at all when the read succeeded and there is nothing to report', async () => {
    expect(await banner(measured(0, 0))).toBeNull();
  });

  it('counts one plan in the singular in the headline, the chip and the undated line', async () => {
    const tree = await banner(measured(1, 1));
    const paragraphs = nodes(tree).filter((node) => node.type === 'p').map((node) => text(node));
    expect(paragraphs).toHaveLength(3);
    expect(paragraphs[0]).toBe('12 min modeled planning time · last 7 days· 1 recorded completed plan');
    expect(paragraphs[2]).toBe('1 completed plan has no completion date and is excluded; its week is unknown.');
    const chips = nodes(tree).filter((node) => node.type === 'span' && String(node.props.className).includes('rounded-full'));
    expect(chips.map((chip) => text(chip))).toEqual(['1 recorded completed plan']);
    expect(text(tree)).not.toMatch(/\b1 (recorded )?completed plans/);

    // Two and more keep the plural, in every place the count is written.
    const several = await banner(measured(2, 2));
    expect(text(several)).toContain('· 2 recorded completed plans');
    expect(text(several)).toContain('2 completed plans have no completion date and are excluded; their week is unknown.');
    expect(nodes(several).filter((node) => node.type === 'span' && String(node.props.className).includes('rounded-full')).map((chip) => text(chip)))
      .toEqual(['2 recorded completed plans']);
  });

  it('uses each language\'s own plural rule for the counts, not the English one', async () => {
    request.locale = 'de-DE';
    const german = text(await banner(measured(1, 1)));
    expect(german).toContain('· 1 erfasster abgeschlossener Plan');
    expect(german).toContain('1 abgeschlossener Plan hat kein Abschlussdatum und ist ausgeschlossen; seine Woche ist unbekannt.');
    expect(german).not.toContain('1 erfasste abgeschlossene Pläne');

    // French counts zero in the singular; English does not.
    request.locale = 'fr-FR';
    expect(text(await banner(measured(2, 0)))).toContain('0 plan terminé n’a pas de date de fin et est exclu ; sa semaine est inconnue.');
    request.locale = undefined;
    expect(text(await banner(measured(2, 0)))).toContain('0 completed plans have no completion date and are excluded; their week is unknown.');
  });
});
