import Link from 'next/link';
import { Bot, Sparkles } from 'lucide-react';
import {
  Container,
  GradientText,
  PageWrap,
  Pill,
  PlatformBadges,
  PrimaryLink,
} from '@/components/marketing/visual-mocks';
import { TryBubalySection } from '@/components/marketing/try-bubaly';
import { SiteStructuredData } from '@/components/marketing/structured-data';
import { MarketingAeoSection } from '@/components/marketing/marketing-aeo-section';
import { FamilyOfBots } from '@/components/marketing/family-of-bots';
import { HandledLedger } from '@/components/marketing/handled-ledger';
import { HeroOutcomes } from '@/components/marketing/hero-outcomes';
import { DecisionsBand } from '@/components/marketing/decisions-band';
import { KitchenModeBand } from '@/components/marketing/kitchen-mode-band';
import { SwitchingBand } from '@/components/marketing/switching-band';
import { SocialProofBand } from '@/components/marketing/social-proof-band';
import {
  BotCapabilities,
  BotChatMockup,
  BotFinalCta,
  BotHowItWorks,
  BotStudioBand,
} from '@/components/marketing/bubaly-bot-home';
import type { Metadata } from 'next';
import { resolveMarketingMetadata } from '@/lib/marketing/seo';
import { getTranslations } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return resolveMarketingMetadata('/', {
    title: t('root.metaTitleBot'),
    description: t('root.metaDescriptionBot'),
  });
}

// Bubaly Bot leads. Section order: the bot hero with a sample conversation →
// "Try Bubaly now" (#try-bubaly: paste a week or a school email and see what
// Bubaly would do, in the browser, before any signup; the hero's second button
// jumps here) → what it can do (one card per area, each backed by real assistant tools) →
// three steps to a first answer → what it does alone and what always waits
// for a parent (DecisionsBand, read from the trust engine) → the Family of
// Bots story and the handled-week proof → Bot Studio (built, not yet switched
// on, so badged) → the six outcomes → Kitchen Mode → switching → real families
// (hidden until something is published) → closing call to action with the
// pricing line → answers. The first-brief band, manifesto and phone mockup
// still exist for the pages that use them; the homepage no longer does.
export default async function HomePage() {
  const t = await getTranslations();
  return (
    <PageWrap>
      <SiteStructuredData />
      {/* ── 1. Hero: Bubaly Bot ── */}
      <Container className="max-w-[1440px] px-5 pb-0 pt-10 sm:px-8 sm:pt-12 lg:px-10 lg:pt-8">
        <section className="grid items-center gap-12 lg:min-h-[620px] lg:grid-cols-[1.05fr_.95fr] lg:gap-10">
          <div className="order-1 text-center lg:text-left">
            <Pill icon={Bot}>{t('botHome.pill')}</Pill>

            <h1 className="mt-6 text-[clamp(2.5rem,9vw,4rem)] font-extrabold leading-[1.04] tracking-[-0.038em] lg:text-[4.1rem]">
              {t('botHome.titleLine1')}<br />
              <GradientText>{t('botHome.titleAccent')}</GradientText>
            </h1>

            <p className="mx-auto mt-5 max-w-[560px] text-[15px] leading-6 text-white/75 sm:text-base sm:leading-7 lg:mx-0">{t('botHome.body')}</p>

            <div className="mt-7 flex flex-col items-stretch gap-3 xs:flex-row xs:items-center xs:justify-center lg:justify-start">
              <PrimaryLink href="/signup">{t('botHome.ctaPrimary')}</PrimaryLink>
              <Link
                href="#try-bubaly"
                className="inline-flex h-12 items-center justify-center gap-2.5 rounded-lg border border-white/15 bg-white/[0.025] px-7 text-sm font-semibold text-white transition hover:bg-white/[0.07]"
              >
                <Sparkles aria-hidden="true" className="h-5 w-5" />
                {t('botHome.ctaTry')}
              </Link>
            </div>
            <p className="mx-auto mt-4 max-w-[540px] text-xs leading-5 text-white/60 lg:mx-0">{t('botHome.trialNote')}</p>
            <div className="mt-6 flex justify-center lg:justify-start">
              <PlatformBadges />
            </div>
          </div>

          <div className="order-2 flex justify-center lg:justify-end">
            <BotChatMockup className="max-w-[440px]" />
          </div>
        </section>
      </Container>

      {/* ── 2. Try Bubaly now: a real result before signup ── */}
      <Container className="max-w-[1440px] px-5 pt-16 sm:px-8 sm:pt-20 lg:px-10">
        <TryBubalySection />
      </Container>

      {/* ── 3. What Bubaly Bot does ── */}
      <BotCapabilities />

      {/* ── 4. How it works ── */}
      <BotHowItWorks />

      {/* ── 5. Handles the routine, asks about the rest ── */}
      <DecisionsBand />

      {/* ── 6. Family of Bots story + handled-week proof ── */}
      <FamilyOfBots />
      <HandledLedger />

      {/* ── 7. Bot Studio ── */}
      <BotStudioBand />

      {/* ── 8. Six outcomes ── */}
      <HeroOutcomes />

      {/* ── 9. Kitchen Mode ── */}
      <KitchenModeBand />

      {/* ── 10. Switching ── */}
      <SwitchingBand />

      {/* ── 11. Real families (renders nothing until something is published) ── */}
      <SocialProofBand />

      {/* ── 12. Closing call to action + pricing line ── */}
      <BotFinalCta />

      {/* ── 13. Answers + structured data ── */}
      <MarketingAeoSection
        path="/"
        name="Bubaly"
        description={t('root.metaDescriptionBot')}
      />
    </PageWrap>
  );
}
