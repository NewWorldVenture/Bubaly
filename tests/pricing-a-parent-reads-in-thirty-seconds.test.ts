// /pricing for a busy parent: the two paid plans in six plain rows, the ~60-row
// matrix behind "See every feature", a short list of promises the code keeps,
// and one story about the trial on every screen that starts it.
//
// Pinned here:
//   * the six rows come from the feature catalogue and the admin's resolved
//     tiers (lib/marketing/plan-difference.ts), not from hand-typed checks;
//   * the full matrix is inside a closed <details>, still in the markup;
//   * /welcome, /signup and /pricing all describe a 5-day free trial with no
//     card, and none of them says "free to start" (there is no free plan for a
//     new family: an expired trial locks, lib/server/entitlement.ts).
import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '@/components/i18n/locale-provider';
import { getMessages, getRawMessages } from '@/lib/i18n/messages';
import { localeOrDefault, type LocaleCode } from '@/lib/i18n/locales';
import { FEATURE_CATALOG, FEATURE_CATALOG_BY_KEY, type FeatureTier } from '@/lib/constants/feature-catalog';
import {
  PLAN_DIFFERENCE_MAX_ROWS,
  PLAN_DIFFERENCE_ROWS,
  planDifferenceRows,
  planIncludes,
} from '@/lib/marketing/plan-difference';
import { computeEntitlement } from '@/lib/server/entitlement';
import { at } from './helpers/source-order';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const { PricingContent } = await import('@/app/(marketing)/pricing/pricing-content');

const BASE_LOCALES: LocaleCode[] = ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'];
const en = getRawMessages('en-US') as Record<string, string>;
const RANK: Record<string, number> = { free: 0, basic: 1, plus: 2 };

/** Catalogue defaults, as getPricingFeatureTiers() resolves them with no admin overrides. */
const defaults = (): Record<string, FeatureTier> =>
  Object.fromEntries(FEATURE_CATALOG.map((f) => [f.key, f.defaultTier]));

function render(locale: LocaleCode, node: ReactElement): string {
  return renderToStaticMarkup(createElement(LocaleProvider, {
    locale: localeOrDefault(locale), source: 'cookie', messages: getMessages(locale),
  } as Parameters<typeof LocaleProvider>[0], node));
}

describe('"What\'s the difference?" comes from the plan data', () => {
  it('stays short and names only features the catalogue has', () => {
    expect(PLAN_DIFFERENCE_ROWS.length).toBeGreaterThan(0);
    expect(PLAN_DIFFERENCE_ROWS.length).toBeLessThanOrEqual(PLAN_DIFFERENCE_MAX_ROWS);
    expect(PLAN_DIFFERENCE_MAX_ROWS).toBeLessThanOrEqual(6);
    for (const row of PLAN_DIFFERENCE_ROWS) {
      expect(row.features.length, row.key).toBeGreaterThan(0);
      for (const feature of row.features) expect(FEATURE_CATALOG_BY_KEY[feature], `${row.key}: ${feature}`).toBeTruthy();
    }
  });

  it('puts each row on the highest tier of the features it stands for', () => {
    const rows = planDifferenceRows(defaults());
    expect(rows).toHaveLength(PLAN_DIFFERENCE_ROWS.length);
    for (const row of rows) {
      const def = PLAN_DIFFERENCE_ROWS.find((r) => r.key === row.key)!;
      const highest = Math.max(...def.features.map((f) => RANK[FEATURE_CATALOG_BY_KEY[f].defaultTier]));
      expect([row.key, RANK[row.tier]]).toEqual([row.key, highest]);
    }
    // A comparison that shows no difference, or nothing in common, says nothing.
    expect(rows.some((r) => planIncludes('basic', r.tier))).toBe(true);
    expect(rows.some((r) => !planIncludes('basic', r.tier) && planIncludes('plus', r.tier))).toBe(true);
    // Family+ includes everything Family Basic does.
    for (const row of rows) if (planIncludes('basic', row.tier)) expect(planIncludes('plus', row.tier)).toBe(true);
  });

  it('follows the admin\'s tier overrides, and drops a row whose feature is switched off', () => {
    const moved = planDifferenceRows({ ...defaults(), kitchen: 'plus' });
    expect(moved.find((r) => r.key === 'kitchen')?.tier).toBe('plus');
    const off = planDifferenceRows({ ...defaults(), 'daily-briefing': 'off' });
    expect(off.map((r) => r.key)).not.toContain('briefings');
  });

  it('is built on the server from the same resolved tiers as the full matrix', () => {
    const page = readFileSync('app/(marketing)/pricing/page.tsx', 'utf8');
    expect(page).toContain('planDifference={planDifferenceRows(resolved)}');
    expect(page).toContain('getPricingFeatureTiers()');
  });

  it('has every row translated in every base catalogue', () => {
    const keys = [...PLAN_DIFFERENCE_ROWS.map((r) => r.labelKey), 'pricingContent.differenceTitle', 'pricingContent.seeEveryFeature'];
    for (const locale of BASE_LOCALES) {
      const messages = getRawMessages(locale) as Record<string, string>;
      for (const key of keys) {
        expect(messages[key], `${locale} ${key}`).toBeTruthy();
        if (locale !== 'en-US') expect(messages[key], `${locale} ${key} is translated`).not.toBe(en[key]);
      }
    }
  });
});

describe('the full matrix sits behind "See every feature"', () => {
  const matrix = [
    { section: 'Suggested', items: [{ label: 'Calendar', tier: 'free' as const }, { label: 'Daily Briefing', tier: 'plus' as const }] },
  ];
  const html = render('en-US', createElement(PricingContent, { featureMatrix: matrix, planDifference: planDifferenceRows(defaults()) }));

  it('renders the six-row summary above a closed disclosure', () => {
    const summaryAt = at(html, 'data-testid="pricing-plan-difference"');
    const detailsAt = at(html, '<details');
    expect(detailsAt).toBeGreaterThan(summaryAt);
    for (const row of PLAN_DIFFERENCE_ROWS) expect(html).toContain(en[row.labelKey].replace(/'/g, '&#x27;'));
    // Closed by default: no `open` attribute on the <details>.
    const detailsTag = html.slice(detailsAt, html.indexOf('>', detailsAt) + 1);
    expect(detailsTag).not.toMatch(/\bopen\b/);
    expect(html.slice(detailsAt)).toContain('<summary');
  });

  it('keeps the table in the markup, inside the disclosure', () => {
    const detailsAt = at(html, '<details');
    const closeAt = html.indexOf('</details>', detailsAt);
    expect(closeAt).toBeGreaterThan(detailsAt);
    const inside = html.slice(detailsAt, closeAt);
    expect(inside).toContain('<table');
    expect(inside).toContain('Daily Briefing');
    expect(inside).toContain('See every feature (2)');
  });

  it('adds no button: every button on /pricing still changes the billing period', () => {
    const source = readFileSync('app/(marketing)/pricing/pricing-content.tsx', 'utf8');
    expect((source.match(/<button\b/g) ?? []).length).toBe((source.match(/setPeriod\('/g) ?? []).length);
  });

  it('shows the promises next to the plan cards', () => {
    const promisesAt = at(html, 'data-testid="pricing-promises"');
    const plusCardAt = at(html, '/signup?plan=plus');
    const differenceAt = at(html, 'data-testid="pricing-plan-difference"');
    expect(promisesAt).toBeGreaterThan(plusCardAt);
    expect(promisesAt).toBeLessThan(differenceAt);
    for (const key of ['promiseNoCardTitle', 'promiseAfterTrialTitle', 'promiseCancelTitle', 'promiseExportTitle']) {
      expect(html).toContain(en[`pricingContent.${key}`].replace(/'/g, '&#x27;'));
    }
  });
});

describe('the promises say only what the code does', () => {
  it('an expired, unpaid trial locks rather than charging or deleting', () => {
    const ent = computeEntitlement({ paidLevel: 0, trialEndsAt: '2026-01-01T00:00:00Z', closedAt: null, now: new Date('2026-01-10T00:00:00Z') });
    expect(ent).toMatchObject({ locked: true, inTrial: false, effectiveLevel: 0 });
    expect(en['pricingContent.promiseAfterTrialBody']).toMatch(/locks until you pick a plan/i);
    expect(en['pricingContent.promiseAfterTrialBody']).toMatch(/nothing is charged/i);
    expect(en['pricingContent.yourAccountLocksLogBack']).toMatch(/nothing is charged/i);
  });

  it('the trial is a database default, not a checkout: no card is taken to start it', () => {
    const migration = readFileSync('supabase/migrations/0164_family_trial_and_close.sql', 'utf8');
    expect(migration).toMatch(/trial_ends_at SET DEFAULT \(now\(\) \+ interval '5 days'\)/);
    // Signing up never reaches the billing routes; a card is only taken by
    // Stripe Checkout once a plan is chosen.
    const form = readFileSync('components/auth/signup-form.tsx', 'utf8');
    expect(form).not.toMatch(/api\/billing|stripe/i);
  });

  it('the export promise is scoped to what the file holds and where it is reached', () => {
    const body = en['pricingContent.promiseExportBody'];
    expect(body).toMatch(/while your account is open/i);
    expect(body).toContain(`${en['navLabel.settings']} › ${en['settingsModule.tabPrivacy']}`);
    expect(body).not.toMatch(/anytime|all your|everything/i);
    const exportSource = readFileSync('lib/privacy/export.ts', 'utf8');
    for (const section of ['calendar', 'todos', 'groceries', 'trips', 'school', 'sports']) {
      expect(exportSource).toContain(`{ key: '${section}'`);
    }
  });

  it('cancelling runs to the end of the paid period, as the copy says', () => {
    const cancel = readFileSync('app/api/billing/cancel/route.ts', 'utf8');
    expect(cancel).toContain('cancel_at_period_end');
    expect(en['pricingContent.promiseCancelBody']).toMatch(/end of the period you paid for/i);
  });
});

describe('every screen that starts the trial tells the same story', () => {
  const SURFACES: Record<string, string> = {
    welcome: 'app/(auth)/welcome/page.tsx',
    signup: 'components/auth/signup-form.tsx',
    pricing: 'app/(marketing)/pricing/pricing-content.tsx',
  };
  /** The catalogue keys a surface's source names. */
  const keysOf = (file: string) =>
    [...readFileSync(file, 'utf8').matchAll(/'([a-zA-Z][\w]*\.[\w]+)'/g)].map((m) => m[1]).filter((k) => k in en);

  it.each(Object.entries(SURFACES))('%s never says "free to start" (there is no free plan)', (_name, file) => {
    const keys = keysOf(file);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(en[key], key).not.toMatch(/free to start|free plan/i);
  });

  it('welcome and signup say "five days free, no card", like /pricing', () => {
    for (const key of ['welcome.freeToStartNoCredit', 'signup.freeToStartNoCreditCard']) {
      expect(en[key]).toMatch(/five days free|5-day free trial/i);
      expect(en[key]).toMatch(/no (?:credit )?card/i);
    }
    expect(en['pricingPricingContent.getFullFamilyBasicAccessFree']).toMatch(/free for 5 days — no credit card/i);
    for (const locale of BASE_LOCALES) {
      const messages = getRawMessages(locale) as Record<string, string>;
      for (const key of ['welcome.freeToStartNoCredit', 'signup.freeToStartNoCreditCard', 'pricingContent.promiseNoCardBody']) {
        expect(messages[key], `${locale} ${key} names the 5 days`).toMatch(/5|five|fünf|cinco|cinq|cinque|vijf/i);
      }
    }
  });

  it('the screens still render those keys', () => {
    expect(keysOf(SURFACES.welcome)).toContain('welcome.freeToStartNoCredit');
    expect(keysOf(SURFACES.signup)).toContain('signup.freeToStartNoCreditCard');
  });
});
