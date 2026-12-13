import { CalendarClock, Mail, Sparkles } from 'lucide-react';
import { Container } from '@/components/marketing/visual-mocks';
import { getLocaleContext } from '@/lib/i18n/server';
import { familyOfBotsCopy } from '@/lib/marketing/family-of-bots-copy';

export async function FamilyOfBots() {
  const { locale } = await getLocaleContext();
  const [eyebrow, title, intro, sample, story, desk, deskBody, calendar, calendarBody, bubaly, bubalyBody, payoff, disclosure] = familyOfBotsCopy(locale.code);
  const steps = [[Mail, desk, deskBody], [CalendarClock, calendar, calendarBody], [Sparkles, bubaly, bubalyBody]] as const;
  return (
    <Container className="max-w-[1440px] px-5 pt-14 sm:px-8 lg:px-10">
      <section id="family-of-bots" aria-labelledby="family-of-bots-title" className="scroll-mt-24 rounded-3xl border border-violet-300/25 bg-gradient-to-br from-violet-950/60 via-slate-950 to-slate-950 p-6 sm:p-10">
        <div className="max-w-3xl">
          <p className="text-xs font-bold uppercase tracking-[.17em] text-violet-300">{eyebrow}</p>
          <h2 id="family-of-bots-title" className="mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-5xl">{title}</h2>
          <p className="mt-4 max-w-2xl text-pretty text-base leading-7 text-white/75">{intro}</p>
        </div>
        <figure className="mt-8 rounded-2xl border border-white/15 bg-black/25 p-4 sm:p-6" aria-describedby="family-of-bots-disclosure">
          <figcaption>
            <span className="inline-block rounded-full border border-violet-300/40 px-3 py-1 text-xs font-bold text-violet-200">{sample}</span>
            <p className="mt-3 text-xl font-semibold sm:text-2xl">{story}</p>
          </figcaption>
          <ol className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
            {steps.map(([Icon, label, body], i) => (
              <li key={label} className="min-w-0 rounded-xl border border-white/15 bg-white/[0.05] p-4">
                <span className="inline-flex items-center gap-2 text-violet-200" aria-hidden><Icon className="h-5 w-5" />{String(i + 1).padStart(2, '0')}</span>
                <h3 className="mt-2 font-bold text-white">{label}</h3>
                <p className="mt-1 text-sm leading-6 text-white/75">{body}</p>
              </li>
            ))}
          </ol>
          <p id="family-of-bots-disclosure" className="mt-4 text-xs leading-5 text-white/65">{disclosure}</p>
        </figure>
        <p className="mt-5 text-pretty font-medium text-violet-200">{payoff}</p>
      </section>
    </Container>
  );
}
