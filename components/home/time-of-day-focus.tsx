// Time-of-day "Focus now" strip for Home (Friction Backlog #7). Renders the
// phase-appropriate shortcuts from lib/home/time-of-day — morning surfaces the
// schedule/weather/school, night surfaces tomorrow/prep/reflect — so Home leads
// with "what matters now" instead of the same static grid all day. A server
// render off the current time and the site's Tier & Features switches; additive
// (sits above the Home grid).
import Link from 'next/link';
import {
  CalendarClock, CalendarDays, CloudSun, GraduationCap, ListChecks, MessageCircle,
  ShoppingCart, UtensilsCrossed, Sparkles, BookOpen, Sunrise, Sun, Sunset, Moon,
} from 'lucide-react';
import { dayPhase, phaseBlurb, focusForPhase, type DayPhase } from '@/lib/home/time-of-day';
import { roleSurface, focusHeadline, focusChipClasses } from '@/lib/ui/role-surface';
import type { MemberRole } from '@/lib/constants/roles';
import { cn } from '@/lib/utils/cn';
import { getTranslations } from '@/lib/i18n/server';
import { createServer } from '@/lib/supabase/server';
import { getFeatureTiersByHref } from '@/lib/server/feature-tiers';
import type { FeatureTier } from '@/lib/constants/feature-catalog';

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  CalendarClock, CalendarDays, CloudSun, GraduationCap, ListChecks, MessageCircle,
  ShoppingCart, UtensilsCrossed, Sparkles, BookOpen,
};

const PHASE_ICON: Record<DayPhase, React.ComponentType<{ className?: string }>> = {
  morning: Sunrise, midday: Sun, evening: Sunset, night: Moon,
};

/**
 * The site's Tier & Features switches, by route. A feature switched Off is
 * taken out of the sidebar (resolveItems, components/app/nav-shared.tsx) and
 * its page answers 404 (requireFeature), so a chip to it was a dead end: with
 * Journal off, the night strip still offered "Reflect".
 *
 * This decides what is SHOWN, not what is allowed, so a read that fails
 * answers the catalogue defaults (inside getFeatureTiersByHref) and a render
 * with no request to read from answers no switches: every chip stays, as
 * before, rather than Home losing its strip to a settings outage. A super
 * administrator previews an Off feature from the sidebar, not from here.
 */
async function featureSwitches(): Promise<Record<string, FeatureTier>> {
  try {
    return await getFeatureTiersByHref(await createServer());
  } catch (error) {
    console.error('[time-of-day-focus] feature switches could not be read; showing every shortcut', error);
    return {};
  }
}

export async function TimeOfDayFocus({ now = new Date(), role = null, timezone }: { now?: Date; role?: MemberRole | null; timezone: string }) {
  const [t, tiers] = await Promise.all([getTranslations(), featureSwitches()]);
  const phase = dayPhase(now, timezone);
  // Role-tailored (Friction #8): kids/guests get a shorter, simpler focus set,
  // the heading language matches who's reading, and the chips scale to the
  // reader's density (bigger, more tappable for kids). The role's cap counts
  // the chips that are offered, so an Off feature does not use up a place.
  // A feature above the family's plan keeps its chip: its page sends the
  // family to the upgrade screen, which is an answer.
  const items = focusForPhase(phase, Number.POSITIVE_INFINITY)
    .filter((it) => tiers[it.href] !== 'off')
    .slice(0, roleSurface(role).focusMax);
  if (items.length === 0) return null;
  const sizing = focusChipClasses(role);
  const PhaseIcon = PHASE_ICON[phase];

  return (
    <section className="rounded-2xl border border-brand/15 bg-gradient-to-br from-brand/[0.07] via-surface/40 to-surface/40 p-4">
      <div className="mb-3 flex items-center gap-2">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-text">
          <PhaseIcon className="h-4 w-4" />
        </span>
        <p className="text-sm font-semibold">{focusHeadline(role, t)} <span className="font-normal text-muted">· {phaseBlurb(phase, t)}</span></p>
      </div>
      <div className="flex flex-wrap gap-2">
        {items.map((it) => {
          const Icon = ICONS[it.icon] ?? Sparkles;
          return (
            <Link
              key={it.key}
              href={it.href}
              className={cn(
                'inline-flex items-center border border-border bg-surface/60 font-medium transition hover:bg-elevated hover:text-brand-text',
                sizing.chip,
              )}
            >
              <Icon className={cn('text-brand-text', sizing.icon)} /> {t(it.labelKey)}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
