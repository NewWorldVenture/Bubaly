// Guest passes, the pure half: the settings an admin saves, the pass count a
// family sees, the trial end a pass produces, and how the database's answer is
// read. Every number is a setting, so a malformed or out-of-range one must fall
// back to the (switched-off) defaults rather than hand out free access.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GUEST_PASS_CONFIG, GUEST_PASS_SETTINGS_KEY, MAX_GUEST_PASSES_PER_FAMILY, MAX_GUEST_PASS_TRIAL_DAYS,
  guestPassSlots, guestPassTrialEnd, guestPassesLeft, parseGuestPassRedemption, resolveGuestPassConfig, wholeNumberFromField,
} from '@/lib/referrals/guest-passes-core';

const DAY = 24 * 60 * 60 * 1000;

describe('defaults', () => {
  it('are off, 3 passes of 3 days, stored under guest_passes', () => {
    expect(GUEST_PASS_SETTINGS_KEY).toBe('guest_passes');
    expect(DEFAULT_GUEST_PASS_CONFIG).toEqual({ enabled: false, passesPerFamily: 3, trialDays: 3 });
    expect(MAX_GUEST_PASSES_PER_FAMILY).toBe(20);
    expect(MAX_GUEST_PASS_TRIAL_DAYS).toBe(30);
  });
});

describe('resolveGuestPassConfig', () => {
  it('reads a well-formed stored config as is', () => {
    expect(resolveGuestPassConfig({ enabled: true, passesPerFamily: 5, trialDays: 7 })).toEqual({ enabled: true, passesPerFamily: 5, trialDays: 7 });
  });

  it('accepts the bounds themselves', () => {
    expect(resolveGuestPassConfig({ enabled: true, passesPerFamily: 0, trialDays: 1 })).toEqual({ enabled: true, passesPerFamily: 0, trialDays: 1 });
    expect(resolveGuestPassConfig({ enabled: true, passesPerFamily: 20, trialDays: 30 })).toEqual({ enabled: true, passesPerFamily: 20, trialDays: 30 });
  });

  it.each([null, undefined, 'on', 42, true, [], [{ enabled: true }]])('falls back to the defaults for a non-object (%j)', (raw) => {
    expect(resolveGuestPassConfig(raw)).toEqual(DEFAULT_GUEST_PASS_CONFIG);
  });

  it('fills a partial config from the defaults', () => {
    expect(resolveGuestPassConfig({ enabled: true })).toEqual({ enabled: true, passesPerFamily: 3, trialDays: 3 });
    expect(resolveGuestPassConfig({ trialDays: 10 })).toEqual({ enabled: false, passesPerFamily: 3, trialDays: 10 });
  });

  it('never reads a truthy non-boolean as switched on', () => {
    for (const enabled of ['true', 1, 'yes', {}, null]) {
      expect(resolveGuestPassConfig({ enabled }).enabled).toBe(false);
    }
  });

  it('refuses out-of-range, fractional, non-numeric and non-finite numbers (default, never clamped)', () => {
    const bad = [-1, 21, 2.5, '5', NaN, Infinity, -Infinity, null, 1e9];
    for (const passesPerFamily of bad) {
      expect(resolveGuestPassConfig({ enabled: true, passesPerFamily }).passesPerFamily, String(passesPerFamily)).toBe(3);
    }
    const badDays = [0, -3, 31, 365, 3.5, '7', NaN, Infinity, null];
    for (const trialDays of badDays) {
      expect(resolveGuestPassConfig({ enabled: true, trialDays }).trialDays, String(trialDays)).toBe(3);
    }
  });
});

describe('wholeNumberFromField', () => {
  it('reads a whole number inside the range, trimming spaces', () => {
    expect(wholeNumberFromField('3', 1, 30)).toBe(3);
    expect(wholeNumberFromField(' 30 ', 1, 30)).toBe(30);
    expect(wholeNumberFromField('0', 0, 20)).toBe(0);
    expect(wholeNumberFromField('007', 1, 30)).toBe(7);
  });

  it.each(['', '   ', '-1', '+3', '2.5', '3e1', '0x10', 'abc', '3 days', '1,000', '12345', 'Infinity', 'NaN'])('refuses %j', (raw) => {
    expect(wholeNumberFromField(raw, 0, 9999)).toBeNull();
  });

  it('refuses numbers outside the range rather than clamping them', () => {
    expect(wholeNumberFromField('0', 1, 30)).toBeNull();
    expect(wholeNumberFromField('31', 1, 30)).toBeNull();
    expect(wholeNumberFromField('21', 0, 20)).toBeNull();
  });
});

describe('guestPassesLeft and guestPassSlots', () => {
  const config = { passesPerFamily: 3 };

  it('counts down from the allowance', () => {
    expect(guestPassesLeft(config, 0)).toBe(3);
    expect(guestPassesLeft(config, 1)).toBe(2);
    expect(guestPassesLeft(config, 3)).toBe(0);
  });

  it('is never negative, and reads a nonsense count as none used', () => {
    expect(guestPassesLeft(config, 10)).toBe(0);
    expect(guestPassesLeft(config, -5)).toBe(3);
    expect(guestPassesLeft(config, NaN)).toBe(3);
    expect(guestPassesLeft(config, Infinity)).toBe(3);
    expect(guestPassesLeft(config, 1.9)).toBe(2);
    expect(guestPassesLeft({ passesPerFamily: 0 }, 0)).toBe(0);
  });

  it('draws one slot per pass, available ones first', () => {
    expect(guestPassSlots(config, 0)).toEqual([true, true, true]);
    expect(guestPassSlots(config, 1)).toEqual([true, true, false]);
    expect(guestPassSlots(config, 3)).toEqual([false, false, false]);
    expect(guestPassSlots(config, 99)).toEqual([false, false, false]);
    expect(guestPassSlots(config, -1)).toEqual([true, true, true]);
    expect(guestPassSlots({ passesPerFamily: 0 }, 0)).toEqual([]);
  });
});

describe('guestPassTrialEnd', () => {
  const now = new Date('2026-12-18T12:00:00.000Z');

  it('adds the days to the trial the family already has', () => {
    const current = '2026-12-25T12:00:00.000Z';
    expect(guestPassTrialEnd(current, 3, now).toISOString()).toBe('2026-12-28T12:00:00.000Z');
    expect(guestPassTrialEnd(current, 3, now).getTime() - Date.parse(current)).toBe(3 * DAY);
  });

  it('counts from now when the stored end is in the past', () => {
    expect(guestPassTrialEnd('2026-12-01T00:00:00.000Z', 3, now).toISOString()).toBe('2026-12-21T12:00:00.000Z');
  });

  it('counts from now when there is no stored end or it is not a date', () => {
    expect(guestPassTrialEnd(null, 3, now).toISOString()).toBe('2026-12-21T12:00:00.000Z');
    expect(guestPassTrialEnd('not a date', 3, now).toISOString()).toBe('2026-12-21T12:00:00.000Z');
  });
});

describe('parseGuestPassRedemption', () => {
  it('reads a grant', () => {
    expect(parseGuestPassRedemption({ ok: true, trial_ends_at: '2026-12-28T12:00:00+00:00', passes_left: 2 }))
      .toEqual({ ok: true, trialEndsAt: '2026-12-28T12:00:00+00:00', passesLeft: 2 });
  });

  it('never reports a negative or fractional pass count', () => {
    expect(parseGuestPassRedemption({ ok: true, trial_ends_at: 'x', passes_left: -4 })).toMatchObject({ ok: true, passesLeft: 0 });
    expect(parseGuestPassRedemption({ ok: true, trial_ends_at: 'x', passes_left: 1.7 })).toMatchObject({ ok: true, passesLeft: 1 });
  });

  it.each(['off', 'no_referral', 'already_used', 'account_already_used', 'same_household', 'not_new', 'trial_over', 'no_passes_left', 'failed'])(
    'reads the refusal %s', (reason) => {
      expect(parseGuestPassRedemption({ ok: false, reason })).toEqual({ ok: false, reason });
    },
  );

  it.each([
    null, undefined, 'ok', true, 1, [], [{ ok: true }], {},
    { ok: 'true', trial_ends_at: '2026-12-28', passes_left: 1 },
    { ok: 1, trial_ends_at: '2026-12-28', passes_left: 1 },
    { ok: true },
    { ok: true, trial_ends_at: '2026-12-28' },
    { ok: true, passes_left: 1 },
    { ok: true, trial_ends_at: 123, passes_left: 1 },
    { ok: true, trial_ends_at: '2026-12-28', passes_left: '1' },
    { ok: false },
    { ok: false, reason: 'something_new' },
    { ok: false, reason: 7 },
    { reason: 'off' },
  ])('never reads garbage as a grant (%j)', (data) => {
    expect(parseGuestPassRedemption(data)).toEqual({ ok: false, reason: 'failed' });
  });
});
