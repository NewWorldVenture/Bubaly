import type { Metadata } from 'next';
import { LEGAL_REVISED } from '@/lib/marketing/content-revisions';
import { getTranslations } from '@/lib/i18n/server';
import { LegalPage, type LegalSection } from '@/components/marketing/legal';
import { CTASection } from '@/components/marketing/cta';
import { resolveMarketingMetadata } from '@/lib/marketing/seo';

export async function generateMetadata(): Promise<Metadata> {
  // The browser tab title is copy too — a French visitor should not get an
  // English <title> above a French page.
  const t = await getTranslations();
  return resolveMarketingMetadata('/privacy', {
  title: t('privacy.privacyPolicy'),
  description:
    "How Bubaly collects, uses, and protects your family's information — including children's data, calendars, and Bubaly Bot.",
  });
}

const SECTIONS: LegalSection[] = [
  {
    id: 'overview',
    heading: 'privacy.ourCommitmentToYourFamily',
    body: [
      'privacy.bubalyIsAFamilyOrganizer',
      'privacy.theShortVersionWeCollect',
    ],
  },
  {
    id: 'information-we-collect',
    heading: 'privacy.informationWeCollect',
    body: [
      'privacy.weCollectInformationInThree',
      'privacy.informationYouProvide',
      [
        'privacy.accountDetailsYourNameEmail',
        'privacy.familyContentCalendarEventsTo',
        'privacy.familyMemberProfilesNamesRoles',
        'privacy.paymentInformationIfYouSubscribe',
      ],
      'privacy.informationCreatedThroughUse',
      'privacy.informationCollectedAutomaticallyBasicDevice',
    ],
  },
  {
    id: 'children',
    heading: 'privacy.childrensPrivacy',
    body: [
      'privacy.bubalyIsDesignedForFamilies',
      'privacy.weCollectChildrenSInformation',
      'privacy.aParentOrGuardianCan',
    ],
  },
  {
    id: 'how-we-use',
    heading: 'privacy.howWeUseInformation',
    body: [
      'privacy.weUseTheInformationWe',
      [
        'privacy.provideAndOperateBubalyStore',
        'privacy.powerFeaturesYouAskFor',
        'privacy.sendNotificationsAndRemindersYou',
        'privacy.keepBubalySecureDetectAnd',
        'privacy.improveTheProductUnderstandWhich',
        'privacy.communicateWithYouRespondTo',
      ],
    ],
  },
  {
    id: 'ai',
    heading: 'privacy.howTheAiAssistantUses',
    body: [
      'privacy.whenYouUseTheAi',
      'privacy.weDoNotAllowYour',
    ],
  },
  {
    // Google's OAuth verification requires the policy to say, on bubaly.com,
    // what each Google permission is for, how the data is used, shared, kept
    // and deleted, and that its use follows the Google API Services User Data
    // Policy's Limited Use rules (the {googlePolicy} link is drawn by LegalPage).
    id: 'connected-accounts',
    heading: 'privacy.connectedAccountsHeading',
    body: [
      'privacy.connectedAccountsIntro',
      [
        'privacy.connectedCalendarRead',
        'privacy.connectedCalendarSync',
        'privacy.connectedEmailRead',
        'privacy.connectedIdentity',
      ],
      'privacy.connectedAccountsUse',
      'privacy.connectedAccountsStorage',
      'privacy.googleLimitedUse',
    ],
  },
  {
    id: 'sharing',
    heading: 'privacy.howInformationIsShared',
    body: [
      'privacy.weDoNotSellYour',
      [
        'privacy.withinYourFamilyContentYou',
        'privacy.serviceProvidersTrustedVendorsWho',
        'privacy.legalReasonsWhenRequiredBy',
        'privacy.businessTransfersIfBubalyIs',
      ],
    ],
  },
  {
    id: 'security',
    heading: 'privacy.howWeProtectYourInformation',
    body: [
      'privacy.securityIsBuiltIntoBubaly',
      [
        'privacy.rowLevelSecurityEveryDatabase',
        'privacy.encryptionDataIsEncryptedIn',
        'privacy.privateDocumentsFilesAreStored',
        'privacy.accessControlsInternalAccessTo',
      ],
      'privacy.noSystemIsPerfectlySecure',
    ],
  },
  {
    id: 'your-rights',
    heading: 'privacy.yourRightsAndChoices',
    body: [
      'privacy.youAreInControlOf',
      [
        'privacy.accessAndEditViewAnd',
        'privacy.exportRequestACopyOf',
        'privacy.deleteDeleteIndividualItemsA',
        'privacy.manageNotificationsChangeOrTurn',
      ],
      'privacy.dependingOnWhereYouLive',
    ],
  },
  {
    id: 'retention',
    heading: 'privacy.dataRetention',
    body: [
      'privacy.weKeepYourInformationFor',
    ],
  },
  {
    id: 'changes',
    heading: 'privacy.changesToThisPolicy',
    body: [
      'privacy.weMayUpdateThisPrivacy',
    ],
  },
];

export default async function PrivacyPage() {
  const t = await getTranslations();
  return (
    <>
      <LegalPage
        title={t('privacy.privacyPolicy')}
        summary={t('privacy.whatWeCollectWhyAnd')}
        lastUpdated={LEGAL_REVISED['/privacy']}
        path="/privacy"
        sections={SECTIONS}
      />
      <CTASection />
    </>
  );
}
