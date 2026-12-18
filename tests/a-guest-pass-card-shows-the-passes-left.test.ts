// A guest-pass card shows the passes left.
//
// The card (components/referrals/guest-pass-card.tsx) draws one ticket per pass,
// solid while it is left and dashed once used, and announces the count in words
// for a screen reader. It promises the sharer a reward only when the referral
// program really pays one, and always links the guest-pass terms. The server
// section around it (guest-pass-section.tsx) shows nothing when the program is
// off or a read fails: the card decorates a page and gates nothing.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { LocaleProvider } from '@/components/i18n/locale-provider';
import { ToastProvider } from '@/components/ui/toast';
import { getMessages } from '@/lib/i18n/messages';
import { localeOrDefault } from '@/lib/i18n/locales';
import { GuestPassCard, type GuestPassCardProps } from '@/components/referrals/guest-pass-card';
import { GuestPassSection } from '@/components/referrals/guest-pass-section';
import { DEFAULT_GUEST_PASS_CONFIG } from '@/lib/referrals/guest-passes-core';
import { DEFAULT_REFERRAL_CONFIG } from '@/lib/referrals/core';

const mocks = vi.hoisted(() => ({
  getGuestPassSummary: vi.fn(),
  getOrCreateReferralCode: vi.fn(),
  getReferralConfigResult: vi.fn(),
}));

vi.mock('@/lib/referrals/guest-passes', () => ({ getGuestPassSummary: mocks.getGuestPassSummary }));
vi.mock('@/lib/referrals/server', () => ({
  getOrCreateReferralCode: mocks.getOrCreateReferralCode,
  getReferralConfigResult: mocks.getReferralConfigResult,
}));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => ({}) }));

function render(node: React.ReactNode): string {
  return renderToStaticMarkup(createElement(
    LocaleProvider,
    { locale: localeOrDefault('en-US'), source: 'cookie', messages: getMessages('en-US') } as Parameters<typeof LocaleProvider>[0],
    createElement(ToastProvider, null, node as React.ReactElement),
  ));
}

function card(props: Partial<GuestPassCardProps> = {}): string {
  return render(createElement(GuestPassCard, {
    link: 'https://www.bubaly.com/signup?ref=SMITH-7K4Q',
    trialDays: 3,
    slots: [true, true, false],
    left: 2,
    rewardLabel: '$10 credit',
    ...props,
  }));
}

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe('the guest-pass card', () => {
  it('draws one ticket per pass, solid for the ones left and dashed for the used ones', () => {
    const html = card();
    expect(count(html, 'data-pass="left"')).toBe(2);
    expect(count(html, 'data-pass="used"')).toBe(1);
    expect(count(html, 'stroke-dasharray="3 2"')).toBe(1);
  });

  it('announces how many passes are left in words', () => {
    expect(card()).toContain('2 of 3 guest passes left');
    expect(card({ slots: [true], left: 1 })).toContain('1 of 1 guest pass left');
  });

  it('names the trial length, singular and plural', () => {
    const html = card();
    expect(html).toContain('Give friends 3 free days');
    expect(html).toContain('Each guest pass adds 3 free days of Family Basic');
    expect(card({ trialDays: 1 })).toContain('Give friends 1 free day<');
  });

  it('promises a reward only when there is one', () => {
    expect(card()).toContain('If they subscribe, you&#x27;ll get $10 credit.');
    const none = card({ rewardLabel: null });
    expect(none).not.toContain('If they subscribe');
    expect(none).not.toContain('$10');
  });

  it('links the guest-pass terms', () => {
    expect(card()).toMatch(/<a[^>]*href="\/terms\/guest-passes"[^>]*>Terms apply<\/a>/);
  });

  it('keeps the link copyable and says so when every pass is used', () => {
    const html = card({ slots: [false, false, false], left: 0 });
    expect(count(html, 'data-pass="used"')).toBe(3);
    expect(html).toContain('0 of 3 guest passes left');
    expect(html).toContain('data-testid="guest-pass-all-used"');
    expect(html).toContain('https://www.bubaly.com/signup?ref=SMITH-7K4Q');
    expect(html).toContain('Copy link');
    expect(card()).not.toContain('guest-pass-all-used');
  });

  it('renders no catalogue key raw', () => {
    expect(card()).not.toMatch(/guestPassCard\./);
    expect(card({ slots: [false], left: 0, trialDays: 1, rewardLabel: null })).not.toMatch(/guestPassCard\./);
  });
});

describe('the guest-pass section', () => {
  const props = { familyId: 'fam-1', familyName: 'Smith', userId: 'user-1' };
  const on = { ...DEFAULT_GUEST_PASS_CONFIG, enabled: true, passesPerFamily: 3, trialDays: 3 };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getGuestPassSummary.mockResolvedValue({ config: on, used: 1, left: 2 });
    mocks.getOrCreateReferralCode.mockResolvedValue('SMITH-7K4Q');
    mocks.getReferralConfigResult.mockResolvedValue({
      config: { ...DEFAULT_REFERRAL_CONFIG, enabled: true, referrerRewardCents: 1000, rewardLabel: '$10 credit' },
      error: null,
    });
  });

  it('shows the family its link and passes', async () => {
    const html = render(await GuestPassSection(props));
    expect(html).toContain('https://www.bubaly.com/signup?ref=SMITH-7K4Q');
    expect(html).toContain('2 of 3 guest passes left');
    expect(html).toContain('$10 credit');
    expect(mocks.getOrCreateReferralCode).toHaveBeenCalledWith('fam-1', { familyName: 'Smith', userId: 'user-1' });
  });

  it('shows nothing while the program is off', async () => {
    mocks.getGuestPassSummary.mockResolvedValue({ config: { ...on, enabled: false }, used: 0, left: 3 });
    expect(await GuestPassSection(props)).toBeNull();
    expect(mocks.getOrCreateReferralCode).not.toHaveBeenCalled();
  });

  it('shows nothing when the pass count cannot be read', async () => {
    mocks.getGuestPassSummary.mockRejectedValue(new Error('Guest pass count read failed'));
    expect(await GuestPassSection(props)).toBeNull();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[guest-passes]'), expect.anything());
  });

  it('shows nothing when the referral code cannot be had', async () => {
    mocks.getOrCreateReferralCode.mockRejectedValue(new Error('no code'));
    expect(await GuestPassSection(props)).toBeNull();
  });

  it('promises no reward when the reward cannot be read, is off, or is zero', async () => {
    for (const result of [
      { config: DEFAULT_REFERRAL_CONFIG, error: new Error('Referral program settings read failed') },
      { config: { ...DEFAULT_REFERRAL_CONFIG, enabled: false, referrerRewardCents: 1000 }, error: null },
      { config: { ...DEFAULT_REFERRAL_CONFIG, enabled: true, referrerRewardCents: 0 }, error: null },
    ]) {
      mocks.getReferralConfigResult.mockResolvedValueOnce(result);
      const html = render(await GuestPassSection(props));
      expect(html).toContain('2 of 3 guest passes left');
      expect(html).not.toContain('If they subscribe');
    }
  });
});

describe('the guest-pass card is on the pages that share the link', () => {
  for (const page of ['app/(app)/referrals/page.tsx', 'app/(app)/dashboard/settings/page.tsx']) {
    it(page, () => {
      const source = readFileSync(page, 'utf8');
      expect(source).toContain("import { GuestPassSection } from '@/components/referrals/guest-pass-section';");
      // Awaited in the page and placed as `{guestPasses}`, so the page still
      // renders in one pass (tests render pages with renderToStaticMarkup).
      expect(source).toMatch(/guestPasses\s*(?::[^=]+)?=\s*await GuestPassSection\(\{/);
      expect(source).toContain('{guestPasses}');
    });
  }

  it('sits above the referral panel on the referrals page', () => {
    const source = readFileSync('app/(app)/referrals/page.tsx', 'utf8');
    expect(source.indexOf('{guestPasses}')).toBeGreaterThan(-1);
    expect(source.indexOf('{guestPasses}')).toBeLessThan(source.indexOf('<ReferralPanel'));
  });
});
