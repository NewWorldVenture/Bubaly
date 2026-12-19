// The top of /home: Bubaly, the greeting, one line on what needs you, and the
// conversation with the composer already focused.
//
// Presentational: every word arrives translated from the server (BubalyHome),
// so this renders the same on the server and in a test.
import { Sparkles } from 'lucide-react';
import type { BubalyEngine } from '@/lib/bubaly-bot/types';
import type { HomeSuggestion } from '@/lib/bubaly-home/compose';
import { cn } from '@/lib/utils/cn';
import { HeroConversation } from './hero-conversation';

export type BubalyHeroProps = {
  greeting: string;
  statusLine: string;
  engine: BubalyEngine;
  /** "Your own bot" / "Family assistant" / "Offline", already translated. */
  engineLabel: string;
  memberName: string | null;
  suggestions: HomeSuggestion[];
  /** Phone-only status chips, drawn under the greeting. */
  chips?: React.ReactNode;
  className?: string;
};

export function BubalyHero({ greeting, statusLine, engine, engineLabel, memberName, suggestions, chips, className }: BubalyHeroProps) {
  return (
    <section aria-labelledby="bubaly-home-greeting" className={cn('relative isolate min-w-0', className)}>
      {/* Soft light behind the orb; decorative, and still under reduced motion.
          It reaches into the page's side padding (0.75rem at least, so nothing
          scrolls sideways) and fades out before its own edges, so a narrow
          column never shows the box's straight sides. */}
      <div aria-hidden className="ai-hero-glow pointer-events-none absolute -inset-x-3 -top-24 -z-10 h-[26rem] opacity-90 [mask-image:radial-gradient(farthest-side_at_50%_0%,#000_45%,transparent)]" />
      <div className="flex flex-col items-center text-center">
        <div className="ai-orb h-16 w-16 sm:h-20 sm:w-20" aria-hidden>
          <Sparkles className="h-7 w-7 text-brand-text sm:h-8 sm:w-8" />
        </div>
        <p className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-border bg-surface/50 px-2.5 py-1 text-xs font-medium text-muted">
          <span
            aria-hidden
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              engine === 'offline' ? 'bg-muted' : 'bg-emerald-400 motion-safe:animate-pulse-soft',
            )}
          />
          {engineLabel}
        </p>
        <h1 id="bubaly-home-greeting" className="mt-3 text-balance text-2xl font-black tracking-tight sm:text-4xl">
          {greeting}
        </h1>
        <p className="mt-2 max-w-xl text-pretty text-sm text-muted sm:text-base" data-testid="bubaly-home-status">
          {statusLine}
        </p>
      </div>
      {chips && <div className="mt-5 lg:hidden">{chips}</div>}
      <div className="mt-6 sm:mt-8">
        <HeroConversation engine={engine} memberName={memberName} suggestions={suggestions} />
      </div>
    </section>
  );
}
