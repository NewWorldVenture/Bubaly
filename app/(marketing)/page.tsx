import { Compass } from 'lucide-react';
import {
  Container,
  GradientText,
  PageWrap,
  Pill,
  PlatformBadges,
  PrimaryLink,
  WatchDemoLink,
} from '@/components/marketing/visual-mocks';
import { TryBubalySection } from '@/components/marketing/try-bubaly';
import { SiteStructuredData } from '@/components/marketing/structured-data';
import { MarketingAeoSection } from '@/components/marketing/marketing-aeo-section';
import { HeroOutcomes } from '@/components/marketing/hero-outcomes';
import { DecisionsBand } from '@/components/marketing/decisions-band';
import { SwitchingBand } from '@/components/marketing/switching-band';
import { SocialProofBand } from '@/components/marketing/social-proof-band';
import { BotChatMockup, BotHowItWorks } from '@/components/marketing/bubaly-bot-home';
import {
  DayWithBubaly,
  FamilyOfficeMap,
  OfficeEverythingGrid,
  OfficeFinalCta,
  OfficeOrbit,
  OfficePromiseStrip,
} from '@/components/marketing/family-office-home';
import type { Metadata } from 'next';
import { resolveMarketingMetadata } from '@/lib/marketing/seo';
import { getTranslations } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return resolveMarketingMetadata('/', {
    title: t('officeHome.metaTitle'),
    description: t('officeHome.metaDescription'),
  });
}

// The homepage sells the family office: Bubaly Bot as the family's chief of
// staff. Section order: the hero with everything the family juggles around one
// chief of staff →
// four promises → how the office is organised (outside world, chief of staff,
// parents, a bot per member, specialists) → a sample day → everything it runs,
// each tile marked with what it needs → what it does alone and what always
// waits for a parent (DecisionsBand, read from the trust engine) → just ask
// (three steps beside a sample conversation) → the six tools to explore →
// switching from Cozi and the rest → real families (hidden until something is
// published, and reading account counts only) → the closing call to action →
// answers. Nothing on this page reads public_handled_stats().
export default async function HomePage() {
  const t = await getTranslations();
  return (
    <PageWrap>
      <SiteStructuredData />
      {/* ── 1. Hero: everything the family juggles, handled in one place ── */}
      <Container className="max-w-[1440px] px-5 pb-0 pt-10 sm:px-8 sm:pt-12 lg:px-10 lg:pt-10">
        <section className="grid grid-cols-1 items-center gap-12 lg:min-h-[640px] lg:grid-cols-2 lg:gap-10">
          <div className="order-1 text-center lg:text-left">
            <Pill icon={Compass}>{t('officeHome.pill')}</Pill>

            <h1 className="mt-6 text-[clamp(2.6rem,9vw,4.25rem)] font-extrabold leading-[1.02] tracking-[-0.04em] lg:text-[4.6rem]">
              {t('officeHome.titleLine1')}<br />
              <GradientText>{t('officeHome.titleAccent')}</GradientText>
            </h1>

            <p className="mx-auto mt-6 max-w-[580px] text-base leading-7 text-white/75 sm:text-lg sm:leading-8 lg:mx-0">{t('officeHome.body')}</p>

            <div className="mt-8 flex flex-col items-stretch gap-3 xs:flex-row xs:items-center xs:justify-center lg:justify-start">
              <PrimaryLink href="/signup">{t('officeHome.ctaPrimary')}</PrimaryLink>
              <WatchDemoLink href="#a-day">{t('officeHome.ctaSecondary')}</WatchDemoLink>
            </div>
            <p className="mx-auto mt-4 max-w-[540px] text-xs leading-5 text-white/60 lg:mx-0">{t('officeHome.trialNote')}</p>
            <div className="mt-6 flex justify-center lg:justify-start">
              <PlatformBadges />
            </div>
          </div>

          <div className="order-2 flex justify-center">
            <OfficeOrbit className="max-w-[520px]" />
          </div>
        </section>
      </Container>

      {/* ── 2. Four promises ── */}
      <OfficePromiseStrip />

      {/* ── 3. How the family office works ── */}
      <FamilyOfficeMap />

      {/* ── 4. A day with Bubaly ── */}
      <DayWithBubaly />

      {/* ── 5. Everything it runs ── */}
      <OfficeEverythingGrid />

      {/* ── 6. Handles the routine, asks about the rest ── */}
      <DecisionsBand />

      {/* ── 7. Just ask ── */}
      <Container className="max-w-[1440px] px-5 pt-20 sm:px-8 sm:pt-24 lg:px-10">
        <section aria-labelledby="just-ask-title" className="grid grid-cols-1 items-center gap-10 lg:grid-cols-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.17em] text-violet-300">{t('officeHome.ask.eyebrow')}</p>
            <h2 id="just-ask-title" className="mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-5xl">{t('officeHome.ask.title')}</h2>
            <p className="mt-4 max-w-xl text-pretty text-base leading-7 text-white/75">{t('officeHome.ask.body')}</p>
          </div>
          <div className="flex justify-center lg:justify-end">
            <BotChatMockup className="max-w-[440px]" />
          </div>
        </section>
      </Container>
      <BotHowItWorks />

      {/* ── 7b. Try Bubaly now: a real result before signup ── */}
      <Container className="max-w-[1440px] px-5 pt-16 sm:px-8 sm:pt-20 lg:px-10">
        <TryBubalySection />
      </Container>

      {/* ── 8. Six tools to explore ── */}
      <HeroOutcomes />

      {/* ── 9. Switching ── */}
      <SwitchingBand />

      {/* ── 10. Real families (renders nothing until something is published) ── */}
      <SocialProofBand />

      {/* ── 11. Closing call to action ── */}
      <OfficeFinalCta />

      {/* ── 12. Answers + structured data ── */}
      <MarketingAeoSection
        path="/"
        name="Bubaly"
        description={t('officeHome.metaDescription')}
      />
    </PageWrap>
  );
}
