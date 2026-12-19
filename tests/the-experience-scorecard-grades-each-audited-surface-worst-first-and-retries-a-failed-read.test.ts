// components/modules/experience-scorecard-module.tsx — /dashboard/experience,
// the Experience Scorecard. It reads the family's dated per-surface audits
// (experience_audits, the last 365 days), keeps each surface's latest one,
// and shows an overall grade, an average per dimension, a "below the bar"
// callout and a table of surfaces, worst first, each with its movement since
// the audit before. The page writes nothing. Its one control is the retry on
// the error it shows when the audits cannot be read.
//
// The REAL ExperienceScorecardModule, rendered with
// tests/helpers/module-harness.tsx against an InMemorySupabase, with the REAL
// shared ErrorState, EmptyState, SkeletonList and PageHeader. Only module
// boundaries are replaced: the realtime hook (the one that shows exactly what
// the component's own fetcher answered, so a failed read and its retry are
// what the user would see), app context and the locale provider. The locale
// provider is the harness's English one, except in the cases that read the
// page as a German family does: those hand the component the real merged
// de-DE catalogue and German plural rules, as the app's provider would.
import { existsSync, readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { LocaleCode } from '@/lib/i18n/locales';
import { createInMemorySupabase, withFaults, type FaultCall, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
/** The language the page is read in. */
const reader = vi.hoisted(() => ({ locale: 'en-US' as LocaleCode }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).fetchedQueryModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/i18n/locale-provider', async () => {
  const english = (await import('./helpers/module-harness')).localeProviderModule(h);
  const { getMessages } = await import('@/lib/i18n/messages');
  const { pluralize, translate: lookUp } = await import('@/lib/i18n/translate');
  type Params = Record<string, string | number>;
  return {
    ...english,
    useTranslations: () => (reader.locale === 'en-US' ? english.useTranslations()
      : (key: string, params?: Params) => lookUp(getMessages(reader.locale), key, params)),
    usePlural: () => (reader.locale === 'en-US' ? english.usePlural()
      : (key: string, count: number, params?: Params) => pluralize(getMessages(reader.locale), reader.locale, key, count, params)),
  };
});

const { ExperienceScorecardModule } = await import('@/components/modules/experience-scorecard-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const OTHER_FAMILY = '0f0f0f0f-0000-4000-8000-000000000002';
const COULD_NOT_LOAD = t('experienceScorecardModule.couldNotLoadTheExperience');
const TITLE = t('experienceScorecard.experienceScorecard');
const DOWN = { code: 'XX000', message: 'database unavailable' };

type Dimensions = [empty: number | null, recovery: number | null, transitions: number | null, performance: number | null, accessibility: number | null, consistency: number | null];

let db: InMemorySupabase;
/** A read answered with an error instead of rows. */
let faultOn: ((table: string, calls: FaultCall[]) => typeof DOWN | null) | null;
/** Every read the page made, as the builder calls of its own fetcher. */
let reads: { table: string; calls: unknown[][] }[];
let audits: number;

function audit(surfaceKey: string, surfaceLabel: string, category: string, auditedOn: string, dims: Dimensions, family = FAMILY) {
  const [empty_state, error_recovery, transitions, performance, accessibility, consistency] = dims;
  return {
    id: `audit-${++audits}`, family_id: family, surface_key: surfaceKey, surface_label: surfaceLabel, category,
    audited_on: auditedOn, empty_state, error_recovery, transitions, performance, accessibility, consistency,
    score: null, grade: null, notes: null, created_by: 'user-1',
    created_at: `${auditedOn}T09:00:00Z`, updated_at: `${auditedOn}T09:00:00Z`,
  };
}

/**
 * Three surfaces, each scored by hand from the rubric's weights
 * (1.0, 1.2, 1.0, 1.0, 1.1, 0.9):
 *   Calendar   latest 573.2 / 6.2 = 92 (A); the audit before was 80, so +12
 *   Chores     latest 297 / 5.2 = 57 (F), performance not measured; before 75, so -18
 *   Onboarding 80 (B), audited once
 */
function seedThreeSurfaces() {
  db.seed('experience_audits', [
    audit('calendar', 'Calendar', 'module', '2026-07-01', [80, 80, 80, 80, 80, 80]),
    audit('calendar', 'Calendar', 'module', '2026-10-01', [95, 90, 92, 88, 96, 94]),
    audit('chores', 'Chores', 'module', '2026-06-01', [75, 75, 75, 75, 75, 75]),
    audit('chores', 'Chores', 'module', '2026-09-20', [60, 40, 70, null, 55, 65]),
    audit('onboarding', 'Onboarding', 'journey', '2026-08-15', [80, 80, 80, 80, 80, 80]),
  ]);
}

/** Mount, let the page's own read answer, and render what came back. */
async function show(): Promise<ReactNode> {
  render(h.hooks, createElement(ExperienceScorecardModule));
  await settle();
  return render(h.hooks, createElement(ExperienceScorecardModule));
}
const again = () => render(h.hooks, createElement(ExperienceScorecardModule));

const classed = (tree: ReactNode, type: string, fragment: string) =>
  nodes(tree).filter((node) => node.type === type && String(node.props.className ?? '').includes(fragment));
const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
/** The sentence the shared ErrorState shows, or undefined when there is no error on screen. */
const errorMessage = (tree: ReactNode) => classed(tree, 'p', 'text-danger').map(text)[0];
const heading = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h1').map(text);

/** The table, one array per surface row: label, category, score · grade, trend, then the six dimension cells. */
function surfaceRows(tree: ReactNode): string[][] {
  const body = nodes(tree).find((node) => node.type === 'tbody');
  if (!body) throw new Error('no surface table on screen');
  return nodes(body.props.children as ReactNode).filter((node) => node.type === 'tr').map((row) => {
    const [surface, ...cells] = nodes(row.props.children as ReactNode).filter((node) => node.type === 'td');
    const [label, category] = nodes(surface.props.children as ReactNode).filter((node) => node.type === 'span').map(text);
    return [label, category, ...cells.map(text)];
  });
}

/** The "By dimension" card: label, bar width, figure. */
function dimensionBars(tree: ReactNode): [string, unknown, string][] {
  return nodes(tree)
    .filter((node) => node.type === 'div' && node.props.className === 'flex items-center gap-3')
    .map((row) => {
      const [label, figure] = nodes(row.props.children as ReactNode).filter((node) => node.type === 'span').map(text);
      const bar = nodes(row.props.children as ReactNode).find((node) => typeof (node.props.style as { width?: string } | undefined)?.width === 'string');
      return [label, (bar as Node).props.style, figure];
    });
}

/** The "N surfaces · M below the bar" line of the overall card. */
const summary = (tree: ReactNode) => classed(overallCard(tree), 'p', 'mt-1').map(text);
/** The amber below-the-bar warning, when it is on screen. */
const warning = (tree: ReactNode) => classed(tree, 'div', 'border-amber-500/30').map(text);

function overallCard(tree: ReactNode): Node {
  const card = nodes(tree).find((node) => node.type === 'div' && node.props.className === 'rounded-2xl border border-border bg-surface/40 p-5');
  if (!card) throw new Error('no overall card on screen');
  return card;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  reads = [];
  audits = 0;
  h.db = withFaults(db, (table, calls) => {
    reads.push({ table, calls: calls.map((call) => [call.method, ...call.args]) });
    return faultOn?.(table, calls) ?? null;
  });
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null; h.realtime = {};
  h.timeZone = 'UTC';
  reader.locale = 'en-US';
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the experience scorecard', () => {
  it('is the page at /dashboard/experience', () => {
    expect(existsSync('app/(app)/dashboard/experience/page.tsx')).toBe(true);
    expect(readFileSync('app/(app)/dashboard/experience/page.tsx', 'utf8')).toContain('<ExperienceScorecardModule />');
  });

  describe('when the audits cannot be read', () => {
    it('CONTROL-FA7CFA4A805F the error says the scorecard could not load and its Try again button re-reads the audits and shows the scorecard', async () => {
      seedThreeSurfaces();
      faultOn = (table) => (table === 'experience_audits' ? DOWN : null);

      const broken = await show();
      // The error, in the page's own words: not the database's, and with no
      // half-drawn scorecard under it.
      expect(errorMessage(broken)).toBe(COULD_NOT_LOAD);
      expect(text(broken)).not.toContain(DOWN.message);
      expect(nodes(broken).filter((node) => node.type === 'table')).toHaveLength(0);
      expect(text(broken)).not.toContain(t('experienceScorecard.noAuditsYet'));

      // One control on the screen: the retry, a plain button with a name.
      expect(buttons(broken)).toHaveLength(1);
      const retry = byName(broken, t('states.tryAgain'), 'button');
      expect(retry).toBe(buttons(broken)[0]);
      expect(text(retry)).toBe('Try again');
      expect(retry.props.type).toBe('button');
      expect(retry.props.disabled).toBeUndefined();

      // The database is back. Nothing is re-read until the button is pressed.
      faultOn = null;
      expect(h.refreshes).toEqual(['experience_audits']);
      expect(errorMessage(again())).toBe(COULD_NOT_LOAD);
      expect(h.refreshes).toEqual(['experience_audits']);

      await click(retry);

      // One more read, made with the page's own bounded query.
      expect(h.refreshes).toEqual(['experience_audits', 'experience_audits']);
      expect(reads).toHaveLength(2);
      expect(reads[1]).toEqual({
        table: 'experience_audits',
        calls: [
          ['select', '*'],
          ['eq', 'family_id', FAMILY],
          ['gte', 'audited_on', '2025-10-13T12:00:00.000Z'],
          ['order', 'audited_on', { ascending: false }],
          ['limit', 1000],
        ],
      });
      expect(reads[1]).toEqual(reads[0]);

      // And the screen is the scorecard: no error, no retry left behind.
      const healed = again();
      expect(errorMessage(healed)).toBeUndefined();
      expect(allByName(healed, t('states.tryAgain'))).toHaveLength(0);
      expect(buttons(healed)).toHaveLength(0);
      expect(heading(healed)).toEqual([TITLE]);
      expect(surfaceRows(healed).map((row) => row[0])).toEqual(['Chores', 'Onboarding', 'Calendar']);
    });

    it('CONTROL-FA7CFA4A805F a retry that fails again leaves the error and the button, and the next retry still works', async () => {
      seedThreeSurfaces();
      faultOn = (table) => (table === 'experience_audits' ? DOWN : null);
      const broken = await show();

      await click(byName(broken, 'Try again', 'button'));

      // Asked again, refused again: the same sentence, the same way out.
      expect(h.refreshes).toEqual(['experience_audits', 'experience_audits']);
      const stillBroken = again();
      expect(errorMessage(stillBroken)).toBe(COULD_NOT_LOAD);
      expect(nodes(stillBroken).filter((node) => node.type === 'table')).toHaveLength(0);
      const retry = byName(stillBroken, 'Try again', 'button');
      expect(buttons(stillBroken)).toEqual([retry]);

      faultOn = null;
      await click(retry);

      expect(h.refreshes).toEqual(['experience_audits', 'experience_audits', 'experience_audits']);
      const healed = again();
      expect(errorMessage(healed)).toBeUndefined();
      expect(buttons(healed)).toHaveLength(0);
      expect(surfaceRows(healed)).toHaveLength(3);
    });

    it('CONTROL-FA7CFA4A805F a family with no audits that recovers from a failed read lands on the empty state, not the error', async () => {
      faultOn = () => DOWN;
      const broken = await show();
      expect(errorMessage(broken)).toBe(COULD_NOT_LOAD);

      faultOn = null;
      await click(byName(broken, 'Try again', 'button'));

      const healed = again();
      expect(errorMessage(healed)).toBeUndefined();
      expect(buttons(healed)).toHaveLength(0);
      expect(text(healed)).toContain(t('experienceScorecard.noAuditsYet'));
    });
  });

  it('shows five loading placeholders, and nothing else, until the first read answers', async () => {
    seedThreeSurfaces();
    const loading = render(h.hooks, createElement(ExperienceScorecardModule));

    const placeholders = nodes(loading).filter((node) => node.props.role === 'status');
    expect(placeholders).toHaveLength(5);
    expect(placeholders.map((node) => node.props['aria-label'])).toEqual(Array.from({ length: 5 }, () => 'Loading'));
    expect(errorMessage(loading)).toBeUndefined();
    expect(nodes(loading).filter((node) => node.type === 'table')).toHaveLength(0);
    expect(text(loading)).toBe('');

    await settle();
    const loaded = again();
    expect(nodes(loaded).filter((node) => node.props.role === 'status')).toHaveLength(0);
    expect(surfaceRows(loaded)).toHaveLength(3);
    expect(h.refreshes).toEqual(['experience_audits']);
  });

  it('tells a family with no audits that there are none yet, under the page heading and without naming a SQL file', async () => {
    const empty = await show();

    expect(errorMessage(empty)).toBeUndefined();
    expect(heading(empty)).toEqual(['Experience Scorecard']);
    expect(nodes(empty).filter((node) => node.type === 'h3').map(text)).toEqual(['No audits yet']);
    expect(text(empty)).toContain('Once surfaces are audited, this scorecard grades each one across the six premium dimensions and tracks the trend.');
    expect(text(empty)).not.toMatch(/\.sql|seed_/i);
    expect(nodes(empty).filter((node) => node.type === 'table')).toHaveLength(0);
    expect(buttons(empty)).toHaveLength(0);
  });

  it('lists each surface from its latest audit, worst first, with its grade, its movement since the audit before and its six dimensions', async () => {
    seedThreeSurfaces();
    const tree = await show();

    // Nine columns: three named ones, then one per dimension in the rubric's
    // order. A dimension column is told apart here by the full name it
    // carries; its visible head is a four-letter cut of that name, which is
    // recorded as a defect and deliberately not pinned.
    const heads = nodes(tree).filter((node) => node.type === 'th');
    expect(heads).toHaveLength(9);
    expect(heads.slice(0, 3).map(text)).toEqual(['Surface', 'Score', 'Trend']);
    expect(heads.slice(3).map((node) => node.props.title))
      .toEqual(['Empty state', 'Error recovery', 'Transitions', 'Performance', 'Accessibility', 'Consistency']);
    expect(surfaceRows(tree)).toEqual([
      ['Chores', 'module', '57 · F', '-18', '60', '40', '70', '—', '55', '65'],
      ['Onboarding', 'journey', '80 · B', 'new', '80', '80', '80', '80', '80', '80'],
      ['Calendar', 'module', '92 · A', '+12', '95', '90', '92', '88', '96', '94'],
    ]);
    // Only the surface below the bar is tinted.
    const body = nodes(tree).find((node) => node.type === 'tbody') as Node;
    expect(nodes(body.props.children as ReactNode).filter((node) => node.type === 'tr')
      .map((row) => String(row.props.className).includes('bg-rose-500/[0.03]'))).toEqual([true, false, false]);
  });

  it('sums the surfaces up: the overall score and grade, the average movement, the counts, each dimension\'s average and the weakest one', async () => {
    seedThreeSurfaces();
    const tree = await show();

    // (57 + 80 + 92) / 3 = 76, a C; the two surfaces audited twice moved +12 and -18.
    const overall = overallCard(tree);
    expect(text(overall)).toContain('Overall');
    expect(classed(overall, 'span', 'text-4xl').map(text)).toEqual(['76']);
    expect(classed(overall, 'span', 'rounded-lg border').map(text)).toEqual(['C']);
    expect(text(overall)).toContain('Since last audit: -3');
    expect(summary(tree)).toEqual(['3 surfaces · 1 below the bar']);

    // Performance is averaged over the two surfaces that measured it.
    expect(dimensionBars(tree)).toEqual([
      ['Empty state', { width: '78%' }, '78'],
      ['Error recovery', { width: '70%' }, '70'],
      ['Transitions', { width: '81%' }, '81'],
      ['Performance', { width: '84%' }, '84'],
      ['Accessibility', { width: '77%' }, '77'],
      ['Consistency', { width: '80%' }, '80'],
    ]);

    expect(warning(tree)).toEqual(['1 surface below the premium bar (score < 70). Weakest dimension overall: Error recovery.']);
  });

  it('leaves out the below-the-bar warning when every surface is at or above 70', async () => {
    db.seed('experience_audits', [
      audit('calendar', 'Calendar', 'module', '2026-10-01', [95, 90, 92, 88, 96, 94]),
      audit('onboarding', 'Onboarding', 'journey', '2026-08-15', [70, 70, 70, 70, 70, 70]),
    ]);
    const tree = await show();

    expect(surfaceRows(tree).map((row) => row.slice(0, 4))).toEqual([
      ['Onboarding', 'journey', '70 · C', 'new'],
      ['Calendar', 'module', '92 · A', 'new'],
    ]);
    expect(warning(tree)).toHaveLength(0);
    expect(summary(tree)).toEqual(['2 surfaces · 0 below the bar']);
    // No surface has an earlier audit, so there is no movement to report.
    expect(text(overallCard(tree))).toContain('Since last audit: new');
  });

  it('shows a dimension no surface measured as a dash, not as a zero', async () => {
    db.seed('experience_audits', [
      audit('calendar', 'Calendar', 'module', '2026-10-01', [90, 90, 90, null, 90, 90]),
      audit('chores', 'Chores', 'module', '2026-10-02', [80, 80, 80, null, 80, 80]),
    ]);
    const tree = await show();

    expect(dimensionBars(tree)).toEqual([
      ['Empty state', { width: '85%' }, '85'],
      ['Error recovery', { width: '85%' }, '85'],
      ['Transitions', { width: '85%' }, '85'],
      ['Performance', { width: '0%' }, '—'],
      ['Accessibility', { width: '85%' }, '85'],
      ['Consistency', { width: '85%' }, '85'],
    ]);
    expect(surfaceRows(tree).map((row) => row[7])).toEqual(['—', '—']);
  });

  it('reports no movement as a flat zero', async () => {
    db.seed('experience_audits', [
      audit('calendar', 'Calendar', 'module', '2026-07-01', [90, 90, 90, 90, 90, 90]),
      audit('calendar', 'Calendar', 'module', '2026-10-01', [90, 90, 90, 90, 90, 90]),
      audit('chores', 'Chores', 'module', '2026-07-01', [80, 80, 80, 80, 80, 80]),
      audit('chores', 'Chores', 'module', '2026-10-01', [80, 80, 80, 80, 80, 80]),
    ]);
    const tree = await show();

    expect(surfaceRows(tree).map((row) => row.slice(0, 4))).toEqual([
      ['Chores', 'module', '80 · B', '0'],
      ['Calendar', 'module', '90 · A', '0'],
    ]);
    expect(text(overallCard(tree))).toContain('Since last audit: 0');
  });

  it('counts a single audited surface as "1 surface", in the overall card and in the below-the-bar warning', async () => {
    db.seed('experience_audits', [
      audit('chores', 'Chores', 'module', '2026-09-20', [60, 40, 70, null, 55, 65]),
    ]);
    const tree = await show();

    expect(surfaceRows(tree)).toEqual([['Chores', 'module', '57 · F', 'new', '60', '40', '70', '—', '55', '65']]);
    expect(summary(tree)).toEqual(['1 surface · 1 below the bar']);
    expect(warning(tree)).toEqual(['1 surface below the premium bar (score < 70). Weakest dimension overall: Error recovery.']);
  });

  it('counts two surfaces below the bar in the plural', async () => {
    db.seed('experience_audits', [
      audit('chores', 'Chores', 'module', '2026-09-20', [60, 40, 70, null, 55, 65]),
      audit('pantry', 'Pantry', 'module', '2026-09-21', [50, 50, 50, 50, 50, 50]),
      audit('calendar', 'Calendar', 'module', '2026-10-01', [95, 90, 92, 88, 96, 94]),
    ]);
    const tree = await show();

    expect(summary(tree)).toEqual(['3 surfaces · 2 below the bar']);
    expect(warning(tree)).toEqual(['2 surfaces below the premium bar (score < 70). Weakest dimension overall: Error recovery.']);
  });

  describe('read by a German family', () => {
    it('counts one surface in the German singular, with no English word for it', async () => {
      reader.locale = 'de-DE';
      db.seed('experience_audits', [
        audit('chores', 'Chores', 'module', '2026-09-20', [60, 40, 70, null, 55, 65]),
      ]);
      const tree = await show();

      expect(heading(tree)).toEqual(['Erlebnis-Scorecard']);
      expect(summary(tree)).toEqual(['1 Oberfläche · 1 unter der Leiste']);
      expect(warning(tree)).toHaveLength(1);
      expect(warning(tree)[0].startsWith('1 Oberfläche unter der Premium-Schwelle (Wert < 70).')).toBe(true);
      expect(warning(tree)[0]).not.toMatch(/\bsurfaces?\b/i);
    });

    it('counts several surfaces in the German plural, with no English word for them', async () => {
      reader.locale = 'de-DE';
      db.seed('experience_audits', [
        audit('chores', 'Chores', 'module', '2026-09-20', [60, 40, 70, null, 55, 65]),
        audit('pantry', 'Pantry', 'module', '2026-09-21', [50, 50, 50, 50, 50, 50]),
        audit('calendar', 'Calendar', 'module', '2026-10-01', [95, 90, 92, 88, 96, 94]),
      ]);
      const tree = await show();

      expect(summary(tree)).toEqual(['3 Oberflächen · 2 unter der Leiste']);
      expect(warning(tree)).toHaveLength(1);
      expect(warning(tree)[0].startsWith('2 Oberflächen unter der Premium-Schwelle (Wert < 70).')).toBe(true);
      expect(warning(tree)[0]).not.toMatch(/\bsurfaces?\b/i);
    });

    it('still offers the retry, in German, when the audits cannot be read', async () => {
      reader.locale = 'de-DE';
      faultOn = () => DOWN;
      const broken = await show();

      expect(errorMessage(broken)).toBe('Fehler beim Laden: die Erlebnis-Scorecard. Bitte aktualisieren und erneut versuchen.');
      const retry = byName(broken, 'Erneut versuchen', 'button');
      expect(buttons(broken)).toEqual([retry]);

      faultOn = null;
      await click(retry);

      const healed = again();
      expect(errorMessage(healed)).toBeUndefined();
      expect(nodes(healed).filter((node) => node.type === 'h3').map(text)).toEqual(['Noch keine Prüfungen']);
    });
  });

  it('reads only this family\'s audits, and only the last 365 days of them', async () => {
    db.seed('experience_audits', [
      // Inside the year: counted, and the base for Calendar's movement.
      audit('calendar', 'Calendar', 'module', '2025-10-14', [70, 70, 70, 70, 70, 70]),
      audit('calendar', 'Calendar', 'module', '2026-10-01', [90, 90, 90, 90, 90, 90]),
      // Outside the year: Chores has no earlier audit left to move from, and
      // a surface last audited then is not on the scorecard at all.
      audit('chores', 'Chores', 'module', '2025-10-12', [20, 20, 20, 20, 20, 20]),
      audit('chores', 'Chores', 'module', '2026-09-01', [80, 80, 80, 80, 80, 80]),
      audit('pantry', 'Pantry', 'module', '2025-01-05', [10, 10, 10, 10, 10, 10]),
      // Another household's audit.
      audit('wallet', 'Wallet', 'module', '2026-10-02', [5, 5, 5, 5, 5, 5], OTHER_FAMILY),
    ]);
    const tree = await show();

    expect(surfaceRows(tree).map((row) => row.slice(0, 4))).toEqual([
      ['Chores', 'module', '80 · B', 'new'],
      ['Calendar', 'module', '90 · A', '+20'],
    ]);
    expect(text(tree)).not.toContain('Pantry');
    expect(text(tree)).not.toContain('Wallet');
    expect(summary(tree)).toEqual(['2 surfaces · 0 below the bar']);
    expect(reads).toEqual([{
      table: 'experience_audits',
      calls: [
        ['select', '*'],
        ['eq', 'family_id', FAMILY],
        ['gte', 'audited_on', '2025-10-13T12:00:00.000Z'],
        ['order', 'audited_on', { ascending: false }],
        ['limit', 1000],
      ],
    }]);
  });
});
