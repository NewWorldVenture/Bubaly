import type { Metadata } from 'next';
import Link from 'next/link';
import { LEGAL_REVISED } from '@/lib/marketing/content-revisions';
import { getTranslations } from '@/lib/i18n/server';
import { LegalPage, type LegalSection } from '@/components/marketing/legal';
import { Section } from '@/components/marketing/sections';
import { CTASection } from '@/components/marketing/cta';
import { resolveMarketingMetadata } from '@/lib/marketing/seo';

// The guest pass program terms. Deliberately STATIC: marketing pages are
// cached, and the pass count and free days are admin settings that can change
// at any time, so this page states no number and reads no setting. It points
// the reader at their own Bubaly settings, which show the numbers that apply
// when they share.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return resolveMarketingMetadata('/terms/guest-passes', {
    title: t('guestPassTerms.guestPassTerms'),
    description: t('guestPassTerms.theRulesForSharingAndUsing'),
  });
}

const SECTIONS: LegalSection[] = [
  {
    id: 'what-is-a-guest-pass',
    heading: 'guestPassTerms.whatAGuestPassIs',
    body: [
      'guestPassTerms.aGuestPassLetsYourFamily',
      'guestPassTerms.theNumberOfFreeDaysIsShown',
    ],
  },
  {
    id: 'who-can-use-one',
    heading: 'guestPassTerms.whoCanUseAGuestPass',
    body: [
      'guestPassTerms.aGuestPassCanOnlyBeUsedBy',
      [
        'guestPassTerms.isSigningUpForTheFirstTime',
        'guestPassTerms.isStillInItsFirstFreeTrial',
        'guestPassTerms.isNotAlreadyOnAPaidPlan',
      ],
      'guestPassTerms.oneGuestPassPerFamilyAndPerAccount',
      'guestPassTerms.notForYourOwnHousehold',
    ],
  },
  {
    id: 'how-many',
    heading: 'guestPassTerms.howManyPassesYouGet',
    body: [
      'guestPassTerms.eachFamilyCanGiveALimitedNumber',
      'guestPassTerms.whenYourPassesAreUsedUp',
      'guestPassTerms.weMayChangeTheNumber',
    ],
  },
  {
    id: 'reward',
    heading: 'guestPassTerms.yourReward',
    body: [
      'guestPassTerms.ifAFamilyYouInvitedStartsAPaidPlan',
      'guestPassTerms.theRewardIsAddedAsCredit',
      'guestPassTerms.creditHasNoCashValue',
    ],
  },
  {
    id: 'sharing',
    heading: 'guestPassTerms.sharingYourLinkFairly',
    body: [
      'guestPassTerms.shareYourGuestPassesWithPeopleYouKnow',
      [
        'guestPassTerms.sendSpam',
        'guestPassTerms.buyAdsOnBrandTerms',
        'guestPassTerms.postOnCouponSites',
        'guestPassTerms.createFakeAccounts',
      ],
    ],
  },
  {
    id: 'changes-and-misuse',
    heading: 'guestPassTerms.changesAndMisuse',
    body: [
      'guestPassTerms.weMayChangeOrEndTheProgram',
      'guestPassTerms.ifAPassOrRewardWasObtainedThroughMisuse',
    ],
  },
  {
    id: 'terms-of-service',
    heading: 'guestPassTerms.howTheseTermsFitWithOurTerms',
    body: [
      'guestPassTerms.theseTermsAddToOurTermsOfService',
      'guestPassTerms.everythingElseIsCoveredByTheTerms',
    ],
  },
];

export default async function GuestPassTermsPage() {
  const t = await getTranslations();
  return (
    <>
      <LegalPage
        title={t('guestPassTerms.guestPassTerms')}
        summary={t('guestPassTerms.howGuestPassesWork')}
        lastUpdated={LEGAL_REVISED['/terms/guest-passes']}
        path="/terms/guest-passes"
        sections={SECTIONS}
      />
      <Section className="pt-0 text-center">
        <Link href="/terms" className="text-sm font-medium text-brand-text hover:underline">
          {t('guestPassTerms.readTheFullTermsOfService')}
        </Link>
      </Section>
      <CTASection />
    </>
  );
}
