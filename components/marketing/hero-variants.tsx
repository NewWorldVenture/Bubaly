// PREVIEW ONLY. Two alternative hero directions for Daniel to compare with the
// main one (?hero=b, ?hero=c on the preview). This file lives on the
// homepage/hero-options branch and is not meant to merge: the chosen direction
// gets rebuilt properly, with translated copy, on homepage/world-class.
import {
  CalendarClock,
  Cake,
  Check,
  HeartPulse,
  Inbox,
  Mail,
  MessageSquareText,
  Network,
  PiggyBank,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserRoundCheck,
  UtensilsCrossed,
} from 'lucide-react';
import { Container, GradientText, Pill, PlatformBadges, PrimaryLink, SampleBadge, WatchDemoLink } from '@/components/marketing/visual-mocks';
import { BotSymbol } from '@/components/bots/bot-symbol';
import { PALETTES } from '@/lib/bots/personalization';

const ORBIT = [
  { label: 'Family inbox', icon: Inbox },
  { label: 'Calendar', icon: CalendarClock },
  { label: 'Meals & groceries', icon: UtensilsCrossed },
  { label: 'Budgets', icon: PiggyBank },
  { label: 'Sitters', icon: UserRoundCheck },
  { label: 'Care check-ins', icon: HeartPulse },
  { label: 'Birthdays', icon: Cake },
  { label: 'Family tree', icon: Network },
] as const;

/** Direction B: "everything orbits one chief of staff". */
export function HeroOrbit() {
  return (
    <Container className="max-w-[1440px] px-5 pb-0 pt-10 sm:px-8 sm:pt-12 lg:px-10">
      <section className="grid grid-cols-1 items-center gap-12 lg:min-h-[640px] lg:grid-cols-2 lg:gap-10">
        <div className="text-center lg:text-left">
          <Pill icon={Sparkles}>The family office in your pocket</Pill>
          <h1 className="mt-6 text-[clamp(2.6rem,9vw,4.25rem)] font-extrabold leading-[1.02] tracking-[-0.04em] lg:text-[4.6rem]">
            Everything your family juggles.<br />
            <GradientText>Handled in one place.</GradientText>
          </h1>
          <p className="mx-auto mt-6 max-w-[580px] text-base leading-7 text-white/75 sm:text-lg sm:leading-8 lg:mx-0">
            School emails, practice times, dinner, chores, the sitter, Grandpa&apos;s check-in. Bubaly Bot keeps all of it in one place, does the routine work and asks a parent before anything about money, health or safety.
          </p>
          <div className="mt-8 flex flex-col items-stretch gap-3 xs:flex-row xs:items-center xs:justify-center lg:justify-start">
            <PrimaryLink href="/signup">Start your free trial</PrimaryLink>
            <WatchDemoLink href="#a-day">See a day with Bubaly</WatchDemoLink>
          </div>
          <p className="mt-4 text-xs text-white/60">Five days of full Family Basic, free. No card needed.</p>
          <div className="mt-6 flex justify-center lg:justify-start"><PlatformBadges /></div>
        </div>
        {/* Phone: the bot with its areas as a tidy grid of chips. */}
        <div className="sm:hidden">
          <div className="mx-auto flex w-fit flex-col items-center gap-2">
            <span className="grid h-20 w-20 place-items-center rounded-[1.5rem] shadow-[0_0_50px_rgba(124,58,237,0.55)]" style={{ background: PALETTES.violet.background, color: PALETTES.violet.foreground }}>
              <BotSymbol value="spark" size={44} />
            </span>
            <span className="text-sm font-bold text-white">Bubaly Bot, chief of staff</span>
          </div>
          <ul className="mt-5 grid grid-cols-2 gap-2">
            {ORBIT.map(({ label, icon: Icon }, i) => (
              <li key={label} className="flex min-w-0 animate-fade-in items-center gap-2 rounded-xl border border-white/15 bg-[#0b1220]/90 px-3 py-2.5 text-xs font-semibold text-white/90 motion-reduce:animate-none" style={{ animationDelay: `${100 * i}ms` }}>
                <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-sky-300" />
                <span className="truncate">{label}</span>
              </li>
            ))}
          </ul>
        </div>
        {/* Tablet and up: the areas orbit the bot. */}
        <div className="relative mx-auto hidden aspect-square w-full max-w-[520px] sm:block">
          <div aria-hidden="true" className="absolute inset-[12%] rounded-full border border-dashed border-violet-300/30" />
          <div aria-hidden="true" className="absolute inset-[28%] rounded-full border border-white/10" />
          <div aria-hidden="true" className="absolute inset-[30%] rounded-full bg-violet-600/30 blur-[60px]" />
          <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2">
            <span className="grid h-24 w-24 place-items-center rounded-[1.75rem] shadow-[0_0_60px_rgba(124,58,237,0.55)]" style={{ background: PALETTES.violet.background, color: PALETTES.violet.foreground }}>
              <BotSymbol value="spark" size={52} />
            </span>
            <span className="text-sm font-bold text-white">Bubaly Bot</span>
            <span className="text-[11px] text-white/60">Chief of staff</span>
          </div>
          {ORBIT.map(({ label, icon: Icon }, i) => {
            const angle = (i / ORBIT.length) * 2 * Math.PI - Math.PI / 2;
            const x = 50 + 36 * Math.cos(angle);
            const y = 50 + 38 * Math.sin(angle);
            return (
              <div
                key={label}
                className="absolute flex -translate-x-1/2 -translate-y-1/2 animate-fade-in items-center gap-2 whitespace-nowrap rounded-full border border-white/15 bg-[#0b1220]/90 px-3 py-2 text-xs font-semibold text-white/90 shadow-lg motion-reduce:animate-none"
                style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${150 * i}ms` }}
              >
                <Icon aria-hidden="true" className="h-4 w-4 text-sky-300" />
                {label}
              </div>
            );
          })}
        </div>
      </section>
    </Container>
  );
}

/** Direction C: centred statement over a wide "came in → handled" board. */
export function HeroFlow() {
  const rows = [
    { icon: Mail, source: 'Family inbox', text: 'Lincoln Elementary: field trip Friday, $45 fee due Wednesday', done: 'Added to Friday, permission slip saved to Documents' },
    { icon: MessageSquareText, source: 'Family chat', text: "Dad: Soccer moved to 4:30 Thursday, and we're out of milk", done: 'Practice moved, milk on the grocery list' },
    { icon: ShieldAlert, source: 'Family inbox', text: '"Your account is locked. Click here to verify."', done: 'Set aside as spam, so nobody clicks it' },
  ];
  return (
    <Container className="max-w-[1440px] px-5 pb-0 pt-12 sm:px-8 sm:pt-16 lg:px-10">
      <section className="mx-auto max-w-5xl text-center">
        <Pill icon={Sparkles}>One family. One AI family office.</Pill>
        <h1 className="mx-auto mt-6 max-w-4xl text-[clamp(2.6rem,9vw,4.5rem)] font-extrabold leading-[1.02] tracking-[-0.04em] lg:text-[5.2rem]">
          The chief of staff<br />
          <GradientText>your family never had.</GradientText>
        </h1>
        <p className="mx-auto mt-6 max-w-[640px] text-base leading-7 text-white/75 sm:text-lg sm:leading-8">
          Bubaly Bot reads what comes in, does the routine work and brings you only what needs a decision.
        </p>
        <div className="mt-8 flex flex-col items-stretch justify-center gap-3 xs:flex-row xs:items-center">
          <PrimaryLink href="/signup">Start your free trial</PrimaryLink>
          <WatchDemoLink href="#a-day">See a day with Bubaly</WatchDemoLink>
        </div>
        <p className="mt-4 text-xs text-white/60">Five days of full Family Basic, free. No card needed.</p>

        <div className="relative mt-12 text-left">
          <div aria-hidden="true" className="pointer-events-none absolute -inset-8 -z-10 rounded-[3rem] bg-violet-600/20 blur-[80px]" />
          <div className="overflow-hidden rounded-[1.75rem] border border-white/[0.12] bg-[#080e18]/95 shadow-[0_40px_80px_rgba(0,0,0,0.6)]">
            <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
              <span className="grid h-9 w-9 place-items-center rounded-full" style={{ background: PALETTES.violet.background, color: PALETTES.violet.foreground }}>
                <BotSymbol value="spark" size={20} />
              </span>
              <p className="text-sm font-bold text-white">Bubaly Bot <span className="font-normal text-white/55">sorting this morning</span></p>
              <SampleBadge className="ml-auto">Illustrative sample</SampleBadge>
            </div>
            <div className="hidden grid-cols-2 gap-4 px-5 pt-4 text-[11px] font-bold uppercase tracking-[0.16em] text-white/50 md:grid">
              <span>Came in</span><span>Handled</span>
            </div>
            <ul className="divide-y divide-white/10">
              {rows.map(({ icon: Icon, source, text, done }, i) => (
                <li key={source + i} className="grid grid-cols-1 gap-3 px-5 py-4 md:grid-cols-2 md:gap-6">
                  <div className="flex animate-fade-in-up items-start gap-3 motion-reduce:animate-none" style={{ animationDelay: `${200 + i * 300}ms` }}>
                    <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
                    <div><p className="text-[10px] font-semibold uppercase tracking-wider text-white/45">{source}</p><p className="text-sm text-white/90">{text}</p></div>
                  </div>
                  <div className="flex animate-fade-in-up items-start gap-2.5 text-sm text-white/85 motion-reduce:animate-none" style={{ animationDelay: `${1200 + i * 300}ms` }}>
                    <span aria-hidden="true" className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-emerald-500/20 text-emerald-300"><Check className="h-3 w-3" /></span>
                    {done}
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex flex-col gap-3 border-t border-amber-300/25 bg-[#1d1a12] px-5 py-4 sm:flex-row sm:items-center">
              <p className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck aria-hidden="true" className="h-4 w-4 text-amber-200" />
                Waiting for a parent: record the $45 field trip fee in this month&apos;s budget?
              </p>
              <div aria-hidden="true" className="flex gap-2 sm:ml-auto">
                <span className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-slate-900">Approve</span>
                <span className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-white/80">Not now</span>
              </div>
            </div>
          </div>
        </div>
      </section>
    </Container>
  );
}
