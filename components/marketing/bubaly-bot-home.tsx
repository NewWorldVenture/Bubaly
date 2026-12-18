// The homepage bands that put Bubaly Bot first.
//
// Every capability named here is a tool the assistant really has: each card
// lists the registry names it rests on (lib/ai/tools/*), and
// tests/marketing-bubaly-bot-home.test.ts fails if one of them disappears. The
// approval in the hero mock is a budget change because `finances` is a
// high-stakes domain (lib/trust/engine.ts), so it waits for a parent whatever
// the family's dial says — the mock shows what the engine enforces, not a
// promise layered on top of it.
//
// The personal bot and Bot Studio are built but not yet switched on for
// families (lib/bubaly-runtime/personal-server.ts needs the runtime env and an
// admission row), so the studio band carries a "coming soon" badge until that
// changes.
import Link from 'next/link';
import {
  ArrowRight,
  BellRing,
  Brain,
  CalendarDays,
  CheckSquare2,
  FileText,
  MessageSquareText,
  PiggyBank,
  Plane,
  Send,
  ShieldCheck,
  Sparkles,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import { getTranslations } from '@/lib/i18n/server';
import { BandHeader, Container, GradientText, PrimaryLink } from '@/components/marketing/visual-mocks';
import { BotSymbol } from '@/components/bots/bot-symbol';
import { DEFAULT_PERSONALIZATION, PALETTES, SYMBOLS, type PaletteChoice } from '@/lib/bots/personalization';
import { STUDIO_COPY } from '@/lib/bots/studio-copy';
import { cn } from '@/lib/utils/cn';

const BOT_NAME = DEFAULT_PERSONALIZATION.name;

/** Each card, the copy keys it renders and the assistant tools it describes. */
export const BOT_CAPABILITIES: ReadonlyArray<{
  id: string;
  icon: LucideIcon;
  tools: readonly string[];
}> = [
  { id: 'calendar', icon: CalendarDays, tools: ['calendar.createEvent', 'calendar.rescheduleEvent', 'calendar.deleteEvent', 'calendar.findConflicts', 'calendar.findFreeSlots', 'calendar.rsvp'] },
  { id: 'meals', icon: UtensilsCrossed, tools: ['meals.planWeek', 'groceries.addFromMealPlan', 'groceries.addItems', 'groceries.checkItem'] },
  { id: 'chores', icon: CheckSquare2, tools: ['tasks.createChore', 'tasks.createTodo', 'tasks.assignChore', 'tasks.assignTodo', 'tasks.completeChore', 'tasks.completeTodo'] },
  { id: 'reminders', icon: BellRing, tools: ['reminders.create', 'reminders.snooze', 'routines.create', 'routines.previewSchedule'] },
  { id: 'money', icon: PiggyBank, tools: ['finances.spendingByCategory', 'finances.budgetVsActual', 'finances.unusualTransactions'] },
  { id: 'documents', icon: FileText, tools: ['documents.expiringBefore', 'documents.readDocument'] },
  { id: 'trips', icon: Plane, tools: ['trips.buildPlan', 'trips.createPackingList', 'trips.computeReadiness', 'trips.syncToCalendar'] },
  { id: 'memory', icon: Brain, tools: ['memory.remember', 'memory.forget', 'messages.sendFamilyMessage', 'messages.createAnnouncement'] },
];

/** The hero's right side: a sample conversation with Bubaly Bot. */
export async function BotChatMockup({ className }: { className?: string }) {
  const t = await getTranslations();
  return (
    <figure className={cn('relative mx-auto isolate w-full', className)}>
      <div aria-hidden="true" className="pointer-events-none absolute -inset-12 -z-10 rounded-full bg-violet-600/25 blur-[70px]" />
      <div className="dark overflow-hidden rounded-[2rem] border border-white/[0.12] bg-[#080e18] shadow-[0_40px_80px_rgba(0,0,0,0.65),0_0_0_1px_rgba(255,255,255,0.06)]">
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-white/8 px-5 py-4">
          <span
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full"
            style={{ background: PALETTES.violet.background, color: PALETTES.violet.foreground }}
          >
            <BotSymbol value="spark" size={24} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-white">{BOT_NAME}</p>
            <p className="flex items-center gap-1.5 text-[11px] text-white/60">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {t('botHome.mockSubtitle')}
            </p>
          </div>
          <span className="ml-auto shrink-0 rounded-full border border-violet-300/40 px-2.5 py-1 text-[10px] font-bold text-violet-200">
            {t('botHome.mockLabel')}
          </span>
        </div>

        {/* Conversation */}
        <ol className="space-y-3 px-4 py-5 sm:px-5" aria-label={t('botHome.mockLabel')}>
          <li className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2.5 text-[13px] leading-5 text-white">
            {t('botHome.mockAsk1')}
          </li>
          <li className="w-fit max-w-[92%] rounded-2xl rounded-bl-md border border-violet-300/15 bg-[#172231] px-4 py-2.5 text-[13px] leading-5 text-white/90">
            {t('botHome.mockReply1')}
          </li>
          <li className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2.5 text-[13px] leading-5 text-white">
            {t('botHome.mockAsk2')}
          </li>
          <li className="max-w-[92%] rounded-2xl rounded-bl-md border border-amber-300/30 bg-[#1d1a12] p-4">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-amber-200">
              <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
              {t('botHome.mockApprovalNote')}
            </p>
            <p className="mt-2 text-[13px] font-semibold leading-5 text-white">{t('botHome.mockApprovalTitle')}</p>
            <div aria-hidden="true" className="mt-3 flex gap-2">
              <span className="rounded-lg bg-white px-3 py-1.5 text-[12px] font-bold text-slate-900">{t('botHome.mockApprove')}</span>
              <span className="rounded-lg border border-white/20 px-3 py-1.5 text-[12px] font-semibold text-white/80">{t('botHome.mockDecline')}</span>
            </div>
          </li>
        </ol>

        {/* Composer (decorative) */}
        <div aria-hidden="true" className="mx-4 mb-4 flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-2 pl-4 pr-2 sm:mx-5">
          <span className="flex-1 truncate text-[12px] text-white/55">{t('botHome.mockInput')}</span>
          <span className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-r from-blue-600 to-violet-600 text-white">
            <Send className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-white/55">{t('botHome.mockCaption')}</figcaption>
    </figure>
  );
}

/** "What Bubaly Bot does" — one card per area of family life it can act on. */
export async function BotCapabilities() {
  const t = await getTranslations();
  return (
    <Container className="max-w-[1440px] px-5 pt-16 sm:px-8 sm:pt-20 lg:px-10">
      <section id="what-bubaly-bot-does" aria-labelledby="what-bubaly-bot-does-title" className="scroll-mt-24">
        <div className="max-w-3xl">
          <p className="text-xs font-bold uppercase tracking-[.17em] text-violet-300">{t('botHome.capsEyebrow')}</p>
          <h2 id="what-bubaly-bot-does-title" className="mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-5xl">{t('botHome.capsTitle')}</h2>
          <p className="mt-4 max-w-2xl text-pretty text-base leading-7 text-white/75">{t('botHome.capsIntro')}</p>
        </div>
        <ul className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {BOT_CAPABILITIES.map(({ id, icon: Icon }) => (
            <li key={id} className="showcase-card min-w-0 p-5">
              <span aria-hidden="true" className="grid h-10 w-10 place-items-center rounded-xl bg-violet-500/[0.12] text-violet-300">
                <Icon className="h-5 w-5" />
              </span>
              <h3 className="mt-4 text-base font-bold text-white">{t(`botHome.cap.${id}.title`)}</h3>
              <p className="mt-2 text-sm leading-6 text-white/70">{t(`botHome.cap.${id}.body`)}</p>
            </li>
          ))}
        </ul>
        <div className="mt-8 flex flex-col items-start gap-3 xs:flex-row xs:items-center">
          <Link href="/ai" className="focus-ring inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm font-semibold text-violet-300 underline-offset-4 transition hover:underline">
            {t('botHome.capsMore')} <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </div>
      </section>
    </Container>
  );
}

/** Three steps from the homepage to a first answer. */
export async function BotHowItWorks() {
  const t = await getTranslations();
  const steps = [
    { n: 1, icon: Sparkles, key: 'start' },
    { n: 2, icon: MessageSquareText, key: 'ask' },
    { n: 3, icon: CheckSquare2, key: 'act' },
  ] as const;
  return (
    <Container className="max-w-[1440px] px-5 pt-16 sm:px-8 sm:pt-20 lg:px-10">
      <section>
        <BandHeader eyebrow={t('botHome.howEyebrow')} title={t('botHome.howTitle')} align="center" />
        <ol className="mx-auto mt-10 grid max-w-5xl grid-cols-1 gap-4 md:grid-cols-3">
          {steps.map(({ n, icon: Icon, key }) => (
            <li key={key} className="showcase-card min-w-0 p-6">
              <span className="inline-flex items-center gap-2 text-violet-200">
                <span className="grid h-7 w-7 place-items-center rounded-full bg-violet-500/20 text-xs font-bold">{n}</span>
                <Icon aria-hidden="true" className="h-5 w-5" />
              </span>
              <h3 className="mt-4 text-lg font-bold text-white">{t(`botHome.step.${key}.title`)}</h3>
              <p className="mt-2 text-sm leading-6 text-white/70">{t(`botHome.step.${key}.body`)}</p>
            </li>
          ))}
        </ol>
      </section>
    </Container>
  );
}

const STUDIO_SAMPLES: ReadonlyArray<{ symbol: typeof SYMBOLS[number]; palette: PaletteChoice; name: string }> = SYMBOLS.map((symbol, i) => ({
  symbol,
  palette: (Object.keys(PALETTES) as PaletteChoice[])[i % Object.keys(PALETTES).length],
  name: STUDIO_COPY.nameIdeas[i % STUDIO_COPY.nameIdeas.length],
}));

/** Bot Studio: the personal bot's name and look. Built, not yet switched on. */
export async function BotStudioBand() {
  const t = await getTranslations();
  return (
    <Container className="max-w-[1440px] px-5 pt-16 sm:px-8 sm:pt-20 lg:px-10">
      <section aria-labelledby="bot-studio-title" className="grid grid-cols-1 items-center gap-10 rounded-3xl border border-white/10 bg-white/[0.03] p-6 sm:p-10 lg:grid-cols-2">
        <div>
          <span className="inline-block rounded-full border border-amber-300/40 px-3 py-1 text-xs font-bold text-amber-200">{t('botHome.studioBadge')}</span>
          <p className="mt-4 text-xs font-bold uppercase tracking-[.17em] text-violet-300">{t('botHome.studioEyebrow')}</p>
          <h2 id="bot-studio-title" className="mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-4xl">{t('botHome.studioTitle')}</h2>
          <p className="mt-4 max-w-xl text-pretty text-base leading-7 text-white/75">{t('botHome.studioBody')}</p>
        </div>
        <ul aria-label={t('botHome.studioSamples')} className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
          {STUDIO_SAMPLES.map(({ symbol, palette, name }) => (
            <li key={symbol} className="flex flex-col items-center gap-3 rounded-2xl border border-white/10 bg-black/20 p-4">
              <span
                className="grid h-16 w-16 place-items-center rounded-2xl"
                style={{ background: PALETTES[palette].background, color: PALETTES[palette].foreground }}
              >
                <BotSymbol value={symbol} size={36} />
              </span>
              <span className="text-sm font-semibold text-white">{name}</span>
            </li>
          ))}
        </ul>
      </section>
    </Container>
  );
}

/** The closing call to action, with the pricing line the page always ended on. */
export async function BotFinalCta() {
  const t = await getTranslations();
  return (
    <Container className="max-w-[1440px] px-5 pb-14 pt-16 sm:px-8 sm:pb-16 sm:pt-20 lg:px-10">
      <section aria-labelledby="bot-final-cta-title" className="rounded-3xl border border-violet-300/25 bg-gradient-to-br from-violet-950/60 via-slate-950 to-slate-950 px-6 py-12 text-center sm:px-10">
        <h2 id="bot-final-cta-title" className="text-balance text-3xl font-extrabold tracking-tight sm:text-5xl">
          <GradientText>{t('botHome.finalTitle')}</GradientText>
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-pretty text-base leading-7 text-white/75">{t('botHome.finalBody')}</p>
        <div className="mt-7 flex justify-center">
          <PrimaryLink href="/signup">{t('botHome.ctaPrimary')}</PrimaryLink>
        </div>
        <p className="mt-6 text-sm font-semibold text-white/75">{t('homeHero.pricingTeaser')}</p>
        <Link href="/pricing" className="focus-ring mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-violet-300 underline-offset-4 transition hover:underline">
          {t('homeHero.seePricing')} →
        </Link>
      </section>
    </Container>
  );
}
