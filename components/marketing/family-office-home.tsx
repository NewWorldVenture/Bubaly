// The homepage's "family office" bands: Bubaly Bot as the family's chief of
// staff, the team around it, a sample day, and everything else it runs.
//
// Honesty rules this file keeps (tests/marketing-family-office-home.test.ts
// pins each one):
//   - Every tile in the "everything" grid names the app route that does what it
//     says (OFFICE_TILES[].evidence), and the test fails if that route is gone.
//   - A tile carries a status. "plus" means the plan gate in
//     lib/constants/plans.ts; "soon" means the code is not switched on for
//     families yet. The family phone line and its call and text screening are
//     built (lib/guardian, lib/contact-center/phone.ts) but production has no
//     phone carrier configured, so they are "soon" until it does.
//   - The personal bot for every member is built but dark-launched, so the
//     member row of the office map is badged "Coming soon".
//   - The specialists are read from lib/agents/roster.ts, so the map cannot
//     name one the app does not have.
//   - The hero mock and the sample day are labelled as illustrative samples.
//     The approval in the hero is a money change because `finances` is a
//     high-stakes domain (lib/trust/engine.ts): it always waits for a parent.
import Link from 'next/link';
import {
  ArrowRight,
  BookHeart,
  Cake,
  CalendarClock,
  Check,
  Compass,
  Crown,
  HeartPulse,
  Inbox,
  Mail,
  MessageSquareText,
  Monitor,
  Network,
  PhoneCall,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Sun,
  Ticket,
  UserRoundCheck,
  Users,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import { getTranslations } from '@/lib/i18n/server';
import { BandHeader, Container, GradientText, PrimaryLink, SampleBadge } from '@/components/marketing/visual-mocks';
import { BotSymbol } from '@/components/bots/bot-symbol';
import { DEFAULT_PERSONALIZATION, PALETTES } from '@/lib/bots/personalization';
import { AGENTS } from '@/lib/agents/roster';
import { cn } from '@/lib/utils/cn';

const BOT_NAME = DEFAULT_PERSONALIZATION.name;

type TileStatus = 'live' | 'plus' | 'soon' | 'partial';

/** The "everything" grid. `evidence` is the app route that does what the tile says. */
export const OFFICE_TILES: ReadonlyArray<{
  id: string;
  icon: LucideIcon;
  status: TileStatus;
  /** The app route that does what the tile says; null only for a tile that is "soon". */
  evidence: string | null;
  wide?: boolean;
}> = [
  { id: 'inbox', icon: Inbox, status: 'plus', evidence: 'app/(app)/dashboard/contact-center', wide: true },
  { id: 'phone', icon: PhoneCall, status: 'soon', evidence: 'app/(app)/dashboard/front-desk' },
  { id: 'memberBots', icon: BookHeart, status: 'soon', evidence: null },
  { id: 'tree', icon: Network, status: 'live', evidence: 'app/(app)/dashboard/family-tree' },
  { id: 'sitters', icon: UserRoundCheck, status: 'live', evidence: 'app/(app)/dashboard/family-access' },
  { id: 'celebrations', icon: Cake, status: 'partial', evidence: 'app/(app)/dashboard/celebrations' },
  { id: 'care', icon: HeartPulse, status: 'live', evidence: 'app/(app)/dashboard/care' },
  { id: 'sync', icon: CalendarClock, status: 'live', evidence: 'app/(app)/dashboard/sync', wide: true },
  { id: 'specialists', icon: Sparkles, status: 'live', evidence: 'app/(app)/dashboard/agents' },
  { id: 'guestPass', icon: Ticket, status: 'soon', evidence: null },
  { id: 'everyday', icon: UtensilsCrossed, status: 'live', evidence: 'app/(app)/dashboard/meals', wide: true },
  { id: 'kitchen', icon: Monitor, status: 'live', evidence: 'app/(app)/display', wide: true },
];

/** The sample day, in order. Each line is illustrative and badged as such. */
export const OFFICE_DAY = [
  { id: 'brief', icon: Sun },
  { id: 'school', icon: Mail },
  { id: 'clash', icon: CalendarClock },
  { id: 'sitter', icon: UserRoundCheck },
  { id: 'dinner', icon: UtensilsCrossed },
  { id: 'care', icon: HeartPulse },
  { id: 'ready', icon: Check },
] as const;

const SPECIALISTS = AGENTS.filter((agent) => agent.id !== 'chief_of_staff');
const MEMBERS = ['mom', 'dad', 'emma', 'leo'] as const;
const MEMBER_PALETTES = ['violet', 'blue', 'teal', 'amber'] as const;

function StatusBadge({ status, label }: { status: TileStatus; label: string }) {
  if (status === 'live') return null;
  const tone = status === 'plus'
    ? 'border-sky-300/40 text-sky-200'
    : 'border-amber-300/40 text-amber-200';
  return <span className={cn('inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold', tone)}>{label}</span>;
}

/* ───────────────────────── Hero visual ───────────────────────── */

/** The hero's right side: Bubaly Bot sorting what came in this morning. */
export async function OfficeCommandCenter({ className }: { className?: string }) {
  const t = await getTranslations();
  const incoming = [
    { id: 'school', icon: Mail },
    { id: 'chat', icon: MessageSquareText },
    { id: 'spam', icon: ShieldAlert },
  ] as const;
  return (
    <figure className={cn('relative mx-auto isolate w-full', className)}>
      <div aria-hidden="true" className="pointer-events-none absolute -inset-10 -z-10 rounded-full bg-violet-600/25 blur-[80px]" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-10 -right-6 -z-10 h-48 w-48 rounded-full bg-sky-500/20 blur-[70px]" />
      <div className="dark overflow-hidden rounded-[1.75rem] border border-white/[0.12] bg-[#080e18]/95 shadow-[0_40px_80px_rgba(0,0,0,0.6),0_0_0_1px_rgba(255,255,255,0.05)] backdrop-blur">
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <span
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full"
            style={{ background: PALETTES.violet.background, color: PALETTES.violet.foreground }}
          >
            <BotSymbol value="spark" size={24} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-white">{BOT_NAME}</p>
            <p className="flex items-center gap-1.5 text-[11px] text-white/60">
              <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-emerald-400 motion-reduce:animate-none" />
              {t('officeHome.mock.subtitle')}
            </p>
          </div>
          <SampleBadge className="ml-auto">{t('handledProof.sampleBadge')}</SampleBadge>
        </div>

        <div className="space-y-5 px-4 py-5 sm:px-5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/50">{t('officeHome.mock.incomingLabel')}</p>
            <ul className="mt-2 space-y-2">
              {incoming.map(({ id, icon: Icon }, i) => (
                <li
                  key={id}
                  className="flex animate-fade-in-up items-start gap-3 rounded-xl border border-white/10 bg-white/[0.035] px-3 py-2.5 motion-reduce:animate-none"
                  style={{ animationDelay: `${150 + i * 300}ms` }}
                >
                  <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-white/45">{t(`officeHome.mock.in.${id}.source`)}</p>
                    <p className="text-[13px] leading-5 text-white/90">{t(`officeHome.mock.in.${id}.text`)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div
            className="flex animate-fade-in items-center gap-2 text-[11px] font-semibold text-violet-200 motion-reduce:animate-none"
            style={{ animationDelay: '1050ms' }}
          >
            <span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-transparent to-violet-400/50" />
            <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
            {t('officeHome.mock.sorting')}
            <span aria-hidden="true" className="h-px flex-1 bg-gradient-to-l from-transparent to-violet-400/50" />
          </div>

          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/50">{t('officeHome.mock.doneLabel')}</p>
            <ul className="mt-2 space-y-2">
              {incoming.map(({ id }, i) => (
                <li
                  key={id}
                  className="flex animate-fade-in-up items-start gap-2.5 text-[13px] leading-5 text-white/85 motion-reduce:animate-none"
                  style={{ animationDelay: `${1300 + i * 300}ms` }}
                >
                  <span aria-hidden="true" className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-emerald-500/20 text-emerald-300">
                    <Check className="h-3 w-3" />
                  </span>
                  {t(`officeHome.mock.done.${id}`)}
                </li>
              ))}
            </ul>
          </div>

          <div
            className="animate-fade-in-up rounded-2xl border border-amber-300/30 bg-[#1d1a12] p-4 motion-reduce:animate-none"
            style={{ animationDelay: '2300ms' }}
          >
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-amber-200">
              <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
              {t('botHome.mockApprovalNote')}
            </p>
            <p className="mt-2 text-[13px] font-semibold leading-5 text-white">{t('officeHome.mock.approvalTitle')}</p>
            <div aria-hidden="true" className="mt-3 flex gap-2">
              <span className="rounded-lg bg-white px-3 py-1.5 text-[12px] font-bold text-slate-900">{t('botHome.mockApprove')}</span>
              <span className="rounded-lg border border-white/20 px-3 py-1.5 text-[12px] font-semibold text-white/80">{t('botHome.mockDecline')}</span>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-white/55">{t('botHome.mockCaption')}</figcaption>
    </figure>
  );
}

/** Four short promises under the hero. */
export async function OfficePromiseStrip() {
  const t = await getTranslations();
  const items = [
    { id: 'trial', icon: Sparkles },
    { id: 'devices', icon: Monitor },
    { id: 'switch', icon: ArrowRight },
    { id: 'parents', icon: ShieldCheck },
  ] as const;
  return (
    <Container className="max-w-[1440px] px-5 pt-12 sm:px-8 lg:px-10">
      <ul className="grid grid-cols-1 gap-3 rounded-2xl border border-white/10 bg-white/[0.025] p-4 sm:grid-cols-2 lg:grid-cols-4 lg:p-5">
        {items.map(({ id, icon: Icon }) => (
          <li key={id} className="flex min-w-0 items-center gap-3">
            <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-violet-500/15 text-violet-200">
              <Icon className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold leading-5 text-white/85">{t(`officeHome.promise.${id}`)}</span>
          </li>
        ))}
      </ul>
    </Container>
  );
}

/* ───────────────────────── The office map ───────────────────────── */

function MapNode({
  icon: Icon,
  title,
  body,
  badge,
  tone = 'default',
  children,
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  badge?: React.ReactNode;
  tone?: 'default' | 'chief';
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'relative min-w-0 rounded-2xl border p-5',
        tone === 'chief'
          ? 'border-violet-300/40 bg-gradient-to-br from-violet-600/25 via-[#0d1424] to-sky-600/15 shadow-[0_0_60px_rgba(124,58,237,0.25)]'
          : 'border-white/10 bg-white/[0.03]',
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Icon aria-hidden="true" className={cn('h-5 w-5', tone === 'chief' ? 'text-violet-200' : 'text-sky-300')} />
        <h3 className="text-base font-bold text-white">{title}</h3>
        {badge}
      </div>
      <p className="mt-2 text-sm leading-6 text-white/70">{body}</p>
      {children}
    </div>
  );
}

function Connector() {
  return (
    <div aria-hidden="true" className="flex justify-center py-1 lg:hidden">
      <span className="h-6 w-px bg-gradient-to-b from-violet-400/60 to-sky-400/40" />
    </div>
  );
}

/** How the family office is organised: the outside world, the chief of staff, parents, members and specialists. */
export async function FamilyOfficeMap() {
  const t = await getTranslations();
  const plus = t('officeHome.status.plus');
  const soon = t('officeHome.status.soon');
  return (
    <Container className="max-w-[1440px] px-5 pt-20 sm:px-8 sm:pt-24 lg:px-10">
      <section id="how-it-works" aria-labelledby="office-map-title" className="scroll-mt-24">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-xs font-bold uppercase tracking-[.17em] text-violet-300">{t('officeHome.map.eyebrow')}</p>
          <h2 id="office-map-title" className="mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-5xl">{t('officeHome.map.title')}</h2>
          <p className="mx-auto mt-4 max-w-2xl text-pretty text-base leading-7 text-white/75">{t('officeHome.map.body')}</p>
        </div>

        <div className="mt-12 grid grid-cols-1 items-stretch gap-0 lg:grid-cols-3 lg:gap-5">
          <MapNode icon={Users} title={t('officeHome.map.outsideTitle')} body={t('officeHome.map.outsideBody')}>
            <ul className="mt-4 space-y-2">
              <li className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white/85">
                <Mail aria-hidden="true" className="h-4 w-4 text-sky-300" />
                {t('officeHome.map.channelEmail')}
                <StatusBadge status="plus" label={plus} />
              </li>
              <li className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white/85">
                <PhoneCall aria-hidden="true" className="h-4 w-4 text-sky-300" />
                {t('officeHome.map.channelPhone')}
                <StatusBadge status="soon" label={soon} />
              </li>
            </ul>
          </MapNode>
          <Connector />
          <MapNode icon={Compass} tone="chief" title={t('officeHome.map.chiefTitle')} body={t('officeHome.map.chiefBody')}>
            <div className="mt-4 flex items-center gap-3 rounded-xl border border-violet-300/25 bg-black/25 px-3 py-2.5">
              <span
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full"
                style={{ background: PALETTES.violet.background, color: PALETTES.violet.foreground }}
              >
                <BotSymbol value="spark" size={20} />
              </span>
              <span className="text-sm font-semibold text-white">{BOT_NAME}</span>
            </div>
          </MapNode>
          <Connector />
          <MapNode icon={Crown} title={t('officeHome.map.parentsTitle')} body={t('officeHome.map.parentsBody')}>
            <ul className="mt-4 space-y-2 text-sm text-white/80">
              {(['approve', 'see', 'rules'] as const).map((id) => (
                <li key={id} className="flex items-start gap-2">
                  <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                  {t(`officeHome.map.parents.${id}`)}
                </li>
              ))}
            </ul>
          </MapNode>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
          <MapNode
            icon={BookHeart}
            title={t('officeHome.map.membersTitle')}
            body={t('officeHome.map.membersBody')}
            badge={<StatusBadge status="soon" label={soon} />}
          >
            <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {MEMBERS.map((member, i) => {
                const palette = PALETTES[MEMBER_PALETTES[i]];
                return (
                  <li key={member} className="flex min-w-0 flex-col items-center gap-2 rounded-xl border border-white/10 bg-black/20 p-3">
                    <span className="grid h-11 w-11 place-items-center rounded-full" style={{ background: palette.background, color: palette.foreground }}>
                      <BotSymbol value="spark" size={22} />
                    </span>
                    <span className="text-center text-xs font-semibold text-white/85">{t(`officeHome.map.member.${member}`)}</span>
                  </li>
                );
              })}
            </ul>
          </MapNode>
          <MapNode icon={Sparkles} title={t('officeHome.map.specialistsTitle')} body={t('officeHome.map.specialistsBody', { count: SPECIALISTS.length })}>
            <ul className="mt-4 flex flex-wrap gap-2">
              {SPECIALISTS.map((agent) => (
                <li key={agent.id} className="rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-white/85">
                  {t(`officeHome.agent.${agent.id}`)}
                </li>
              ))}
            </ul>
          </MapNode>
        </div>
      </section>
    </Container>
  );
}

/* ───────────────────────── A day with Bubaly ───────────────────────── */

/** A sample Tuesday, hour by hour. */
export async function DayWithBubaly() {
  const t = await getTranslations();
  return (
    <Container className="max-w-[1440px] px-5 pt-20 sm:px-8 sm:pt-24 lg:px-10">
      <section id="a-day" aria-labelledby="a-day-title" className="scroll-mt-24 grid grid-cols-1 gap-10 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <p className="text-xs font-bold uppercase tracking-[.17em] text-violet-300">{t('officeHome.day.eyebrow')}</p>
          <h2 id="a-day-title" className="mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-5xl">{t('officeHome.day.title')}</h2>
          <p className="mt-4 max-w-xl text-pretty text-base leading-7 text-white/75">{t('officeHome.day.body')}</p>
          <SampleBadge className="mt-5">{t('handledProof.sampleBadge')}</SampleBadge>
        </div>
        <ol className="relative min-w-0 space-y-4 lg:col-span-3">
          <span aria-hidden="true" className="absolute bottom-4 left-[27px] top-4 w-px bg-gradient-to-b from-violet-400/60 via-sky-400/40 to-emerald-400/50" />
          {OFFICE_DAY.map(({ id, icon: Icon }) => (
            <li key={id} className="relative flex gap-4">
              <span className="relative z-10 grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-white/15 bg-[#0c1320] text-violet-200">
                <Icon aria-hidden="true" className="h-5 w-5" />
              </span>
              <div className="showcase-card min-w-0 flex-1 p-4">
                <p className="text-xs font-bold tabular-nums text-sky-300">{t(`officeHome.day.${id}.time`)}</p>
                <h3 className="mt-1 text-base font-bold text-white">{t(`officeHome.day.${id}.title`)}</h3>
                <p className="mt-1 text-sm leading-6 text-white/70">{t(`officeHome.day.${id}.body`)}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </Container>
  );
}

/* ───────────────────────── Everything grid ───────────────────────── */

/** Everything the family office runs, each tile marked with what it needs. */
export async function OfficeEverythingGrid() {
  const t = await getTranslations();
  const labels: Record<TileStatus, string> = {
    live: '',
    plus: t('officeHome.status.plus'),
    soon: t('officeHome.status.soon'),
    partial: t('officeHome.status.rsvpSoon'),
  };
  return (
    <Container className="max-w-[1440px] px-5 pt-20 sm:px-8 sm:pt-24 lg:px-10">
      <section id="everything" aria-labelledby="everything-title" className="scroll-mt-24">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-xs font-bold uppercase tracking-[.17em] text-violet-300">{t('officeHome.grid.eyebrow')}</p>
          <h2 id="everything-title" className="mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-5xl">{t('officeHome.grid.title')}</h2>
        </div>
        <ul className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {OFFICE_TILES.map(({ id, icon: Icon, status, wide }) => (
            <li
              key={id}
              className={cn(
                'showcase-card group flex min-w-0 flex-col p-6 transition hover:-translate-y-0.5',
                wide && 'sm:col-span-2',
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <span aria-hidden="true" className="grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-violet-500/25 to-sky-500/15 text-violet-100">
                  <Icon className="h-5 w-5" />
                </span>
                <StatusBadge status={status} label={labels[status]} />
              </div>
              <h3 className="mt-5 text-lg font-bold text-white">{t(`officeHome.tile.${id}.title`)}</h3>
              <p className="mt-2 text-sm leading-6 text-white/70">{t(`officeHome.tile.${id}.body`)}</p>
            </li>
          ))}
        </ul>
        <p className="mt-5 text-center text-xs text-white/55">{t('officeHome.grid.footnote')}</p>
      </section>
    </Container>
  );
}

/* ───────────────────────── Closing call to action ───────────────────────── */

export async function OfficeFinalCta() {
  const t = await getTranslations();
  return (
    <Container className="max-w-[1440px] px-5 pb-14 pt-20 sm:px-8 sm:pb-16 sm:pt-24 lg:px-10">
      <section
        aria-labelledby="office-final-title"
        className="relative isolate overflow-hidden rounded-[2rem] border border-violet-300/25 bg-gradient-to-br from-violet-950/70 via-slate-950 to-sky-950/50 px-6 py-14 text-center sm:px-10 sm:py-20"
      >
        <div aria-hidden="true" className="pointer-events-none absolute -top-24 left-1/2 -z-10 h-72 w-[36rem] -translate-x-1/2 rounded-full bg-violet-600/30 blur-[90px]" />
        <span
          className="mx-auto grid h-16 w-16 place-items-center rounded-2xl shadow-[0_0_40px_rgba(124,58,237,0.45)]"
          style={{ background: PALETTES.violet.background, color: PALETTES.violet.foreground }}
        >
          <BotSymbol value="spark" size={34} />
        </span>
        <h2 id="office-final-title" className="mx-auto mt-6 max-w-3xl text-balance text-3xl font-extrabold tracking-tight sm:text-6xl">
          <GradientText>{t('officeHome.final.title')}</GradientText>
        </h2>
        <p className="mx-auto mt-5 max-w-xl text-pretty text-base leading-7 text-white/75 sm:text-lg">{t('officeHome.final.body')}</p>
        <div className="mt-8 flex flex-col items-stretch justify-center gap-3 xs:flex-row xs:items-center">
          <PrimaryLink href="/signup">{t('officeHome.ctaPrimary')}</PrimaryLink>
          <Link
            href="/pricing"
            className="focus-ring inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-white/15 px-7 text-sm font-semibold text-white transition hover:bg-white/[0.07]"
          >
            {t('officeHome.final.pricing')} <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </div>
        <p className="mt-5 text-sm text-white/60">{t('officeHome.final.fine')}</p>
      </section>
    </Container>
  );
}
