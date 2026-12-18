// The Services & Growth screen's rules, pinned.
//
//   • `assess` turns a reading into ok / watch / act: 70 % used is "watch",
//     90 % is "act", and a trend that reaches the ceiling within 14 days is
//     "act" even below 90 %. A daily count never projects (it resets tonight).
//   • `alertDecision` is the early warning's "once a day at most" promise: a new
//     rise alerts at once, a rise from watch to act alerts at once, the same
//     level never repeats within 24 hours, act reminds daily, watch weekly.
//   • The catalog only ever sends the owner to the provider's own https billing
//     page, every key it names is in the English catalogue, and every upgrade
//     step lands on a plan the screen knows the limits of.
//   • Nothing in the upgrade path can spend money on its own: the only API
//     upgrade is Supabase compute, and the action re-reads the offer and refuses
//     when it changed since the owner confirmed it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assess, projectHit, slopePerDay, worstLevel } from '@/lib/admin/service-capacity/forecast';
import { alertDecision, alertKey, alertDay } from '@/lib/admin/service-capacity/alerts';
import { SERVICES, knownPlans, limitFor, serviceById } from '@/lib/admin/service-capacity/catalog';
import { fmtPct, fmtUsage } from '@/lib/admin/service-capacity/format';
import { priceText, usd } from '@/lib/admin/service-capacity/present';
import { createFormat } from '@/lib/utils/format';
import { at } from './helpers/source-order';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-18T15:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);

describe('assess', () => {
  it('is ok under 70 % with no trend', () => {
    expect(assess({ kind: 'cumulative', used: 60, limit: 100, now }).level).toBe('ok');
  });

  it('watches at 70 % and acts at 90 %', () => {
    expect(assess({ kind: 'cumulative', used: 70, limit: 100, now })).toMatchObject({ level: 'watch', reason: 'pct_watch' });
    expect(assess({ kind: 'cumulative', used: 90, limit: 100, now })).toMatchObject({ level: 'act', reason: 'pct_act' });
    expect(assess({ kind: 'cumulative', used: 120, limit: 100, now })).toMatchObject({ level: 'act', reason: 'over' });
  });

  it('acts below 90 % when the trend reaches the ceiling within 14 days', () => {
    // 410 MB of 500, growing 10 MB a day: full in 9 days.
    const history = [0, 1, 2, 3, 4].map((d) => ({ at: daysAgo(5 - d), used: 360 + d * 10 }));
    const a = assess({ kind: 'cumulative', used: 410, limit: 500, now, history });
    expect(a.level).toBe('act');
    expect(a.reason).toBe('soon');
    expect(a.daysLeft).toBe(9);
  });

  it('keeps watch when the trend is far off', () => {
    const history = [{ at: daysAgo(10), used: 400 }];
    const a = assess({ kind: 'cumulative', used: 410, limit: 500, now, history });
    expect(a.daysLeft).toBe(90);
    expect(a.level).toBe('watch');
  });

  it('has no level and no projection without a ceiling', () => {
    expect(assess({ kind: 'cumulative', used: 1e12, limit: null, now })).toMatchObject({ level: 'ok', reason: 'no_limit', fraction: null });
  });

  it('never projects a daily count', () => {
    expect(projectHit('daily', 40, 50, now, [{ at: daysAgo(1), used: 1 }])).toBeNull();
  });

  it('projects a monthly count by its pace and only within the month', () => {
    // 18 Dec 15:00: 17.6 days into the month. 1,500 of 2,000 minutes, so the pace hits 2,000 around 24 Dec.
    const at = projectHit('monthly', 1500, 2000, now, []);
    expect(at).not.toBeNull();
    expect(at!.getUTCDate()).toBe(24);
    // A slow pace that would need until next month never warns.
    expect(projectHit('monthly', 100, 2000, now, [])).toBeNull();
  });

  it('needs readings at least a few hours apart for a slope', () => {
    expect(slopePerDay([{ at: now, used: 1 }])).toBeNull();
    expect(slopePerDay([{ at: new Date(now.getTime() - 60_000), used: 1 }, { at: now, used: 2 }])).toBeNull();
    expect(slopePerDay([{ at: daysAgo(1), used: 1 }, { at: now, used: 3 }])).toBeCloseTo(2);
  });

  it('ranks the worst level first', () => {
    expect(worstLevel(['ok', 'watch', 'ok'])).toBe('watch');
    expect(worstLevel(['watch', 'act'])).toBe('act');
    expect(worstLevel([])).toBe('ok');
  });
});

describe('alertDecision', () => {
  it('never alerts on ok', () => {
    expect(alertDecision({ level: 'act', lastSentAt: daysAgo(10) }, 'ok', now)).toEqual({ send: false, why: 'ok' });
  });

  it('alerts at once on a new rise', () => {
    expect(alertDecision(null, 'watch', now)).toEqual({ send: true, why: 'new' });
    expect(alertDecision({ level: 'ok', lastSentAt: new Date(now.getTime() - 1000) }, 'act', now)).toEqual({ send: true, why: 'new' });
  });

  it('alerts at once when watch becomes act, even the same day', () => {
    expect(alertDecision({ level: 'watch', lastSentAt: new Date(now.getTime() - 60_000) }, 'act', now)).toEqual({ send: true, why: 'worse' });
  });

  it('never repeats the same level within a day', () => {
    expect(alertDecision({ level: 'act', lastSentAt: new Date(now.getTime() - 23 * 60 * 60 * 1000) }, 'act', now).send).toBe(false);
    expect(alertDecision({ level: 'act', lastSentAt: daysAgo(1) }, 'watch', now).send).toBe(false);
  });

  it('reminds daily at act and weekly at watch', () => {
    expect(alertDecision({ level: 'act', lastSentAt: daysAgo(1) }, 'act', now)).toEqual({ send: true, why: 'reminder' });
    expect(alertDecision({ level: 'watch', lastSentAt: daysAgo(3) }, 'watch', now)).toEqual({ send: false, why: 'not_due' });
    expect(alertDecision({ level: 'watch', lastSentAt: daysAgo(7) }, 'watch', now)).toEqual({ send: true, why: 'reminder' });
  });

  it('keys match the table check and the day is the UTC date', () => {
    for (const s of SERVICES) {
      for (const m of s.metrics) expect(alertKey(s.id, m.id)).toMatch(/^[a-z_]{2,40}:[a-z_]{2,40}$/);
    }
    expect(alertDay(now)).toBe('2026-12-18');
  });
});

describe('catalog', () => {
  const en = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;

  it('sends the owner only to the provider’s own https billing page', () => {
    const hosts: Record<string, RegExp> = {
      supabase_main: /^supabase\.com$/,
      supabase_bot: /^supabase\.com$/,
      vercel: /^vercel\.com$/,
      github: /^github\.com$/,
      openrouter: /^openrouter\.ai$/,
      oracle: /^cloud\.oracle\.com$/,
      resend: /^resend\.com$/,
      twilio: /(^|\.)twilio\.com$/,
      stripe: /^dashboard\.stripe\.com$/,
      google_oauth: /^console\.cloud\.google\.com$/,
    };
    for (const s of SERVICES) {
      const url = new URL(s.upgrade.url);
      expect(url.protocol, s.id).toBe('https:');
      expect(url.host, s.id).toMatch(hosts[s.id]);
    }
  });

  it('has exactly one API upgrade, and it is Supabase compute', () => {
    expect(SERVICES.filter((s) => s.upgrade.mode === 'api').map((s) => s.id).sort()).toEqual(
      SERVICES.filter((s) => s.id.startsWith('supabase_') && s.upgrade.mode === 'api').map((s) => s.id).sort(),
    );
  });

  it('names only keys that are in the English catalogue', () => {
    for (const s of SERVICES) {
      expect(en[s.roleKey], s.roleKey).toBeTruthy();
      for (const m of s.metrics) expect(en[m.labelKey], m.labelKey).toBeTruthy();
      for (const step of Object.values(s.upgrade.next)) {
        expect(en[step.toPlanKey], step.toPlanKey).toBeTruthy();
        expect(en[step.gainKey], step.gainKey).toBeTruthy();
      }
    }
  });

  it('every upgrade step lands on a plan the screen knows', () => {
    for (const s of SERVICES) {
      const plans = knownPlans(s);
      expect(plans).toContain(s.defaultPlan);
      for (const step of Object.values(s.upgrade.next)) expect(plans).toContain(step.toPlan);
    }
  });

  it('a paid step never lowers a limit', () => {
    for (const s of SERVICES) {
      for (const [from, step] of Object.entries(s.upgrade.next)) {
        for (const m of s.metrics) {
          const before = limitFor(m, from);
          const after = limitFor(m, step.toPlan);
          if (before !== null && after !== null) expect(after, `${s.id}.${m.id}`).toBeGreaterThanOrEqual(before);
        }
      }
    }
  });

  it('never reads a token from a public env var', () => {
    for (const s of SERVICES) for (const v of s.envVars) expect(v.startsWith('NEXT_PUBLIC_'), v).toBe(false);
  });

  it('knows the main database is on Free with 500 MB', () => {
    const main = serviceById('supabase_main')!;
    expect(main.defaultPlan).toBe('free');
    expect(limitFor(main.metrics.find((m) => m.id === 'db_size')!, 'free')).toBe(500 * 1024 * 1024);
  });
});

describe('format', () => {
  const n = (x: number) => String(x);
  it('shows bytes in MB and GB', () => {
    expect(fmtUsage('bytes', 410 * 1024 * 1024, n)).toBe('410 MB');
    expect(fmtUsage('bytes', 1.5 * 1024 ** 3, n)).toBe('1.5 GB');
    expect(fmtUsage('count', 41.6, n)).toBe('42');
  });
  it('never rounds to 100 % below the ceiling', () => {
    expect(fmtPct(0.999)).toBe(99);
    expect(fmtPct(1)).toBe(100);
    expect(fmtPct(0.82)).toBe(82);
  });
  it('prints list prices in dollars the way the reader writes money', () => {
    const t = (k: string, p?: Record<string, string | number>) => `${k}:${p?.price ?? ''}`;
    const enFmt = createFormat('en-US', t);
    const deFmt = createFormat('de-DE', t);
    expect(usd(enFmt, 25)).toMatch(/^\$25(\.00)?$/);
    expect(usd(deFmt, 25)).toMatch(/25,00\s?\$/);
    expect(priceText(t, enFmt, { toPlan: 'pro', toPlanKey: 'x', monthlyUsd: 25, gainKey: 'y' })).toMatch(/^serviceGrowth\.priceMonthly:\$25/);
  });
});

describe('upgrade actions', () => {
  const src = readFileSync('app/(app)/admin/growth/actions.ts', 'utf8');
  it('gates every action on the super-admin check', () => {
    // The local gate() wraps superAdminGate(); every exported action opens with it.
    expect(src).toMatch(/async function gate\(\)[\s\S]*?await superAdminGate\(\)/);
    const bodies = src.split(/export async function /).slice(1);
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      expect(body.slice(at(body, 'await ')).startsWith('await gate()'), body.slice(0, 40)).toBe(true);
    }
  });
  it('re-reads the compute offer and refuses a changed one before applying', () => {
    const body = src.slice(at(src, 'export async function applySupabaseComputeAction'));
    expect(at(body, 'readComputeOffer')).toBeLessThan(at(body, 'applySupabaseCompute('));
    expect(body).toContain('serviceGrowth.computeChanged');
  });
});
