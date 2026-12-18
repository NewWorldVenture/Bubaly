import Link from 'next/link';
import { ArrowRight, Bot } from 'lucide-react';
import { getMyBotAction } from '@/app/(app)/family/bot-actions';
import { getTranslations } from '@/lib/i18n/server';

// The standing reminder to set up your own Bubaly.
//
// Every member gets a bot the moment their membership row is made, but the
// member's own first-time setup (its name, how it talks, what it helps with)
// is theirs to do. Onboarding, joining by invite and the kid sign-in each send
// them through /bot-setup once; a person who skipped it, closed the tab, or
// came in some other way is asked again here, on every visit, until the bot
// records that they did it (lib/member-bots/policy.ts → needsOwnSetup).
//
// It is a nudge, not a gate: any failure (no family yet, a read that did not
// come back, a retired bot) renders nothing, and the page under it is never
// held up or broken by it.

/** `next` as /bot-setup will accept it: one of our own paths, or the home. */
function ownPath(next: string): string {
  return next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') ? next : '/home';
}

export async function BotSetupPrompt({ next }: { next: string }) {
  let needsSetup = false;
  try {
    const mine = await getMyBotAction();
    needsSetup = mine.ok && mine.needsSetup;
  } catch (error) {
    // requireUserContext may redirect a signed-out visitor; the page beneath
    // makes that call itself and redirects them. Here it is only "no prompt".
    console.warn('[bot-setup-prompt] own bot read failed', error);
    return null;
  }
  if (!needsSetup) return null;

  let t: Awaited<ReturnType<typeof getTranslations>>;
  try {
    t = await getTranslations();
  } catch {
    return null;
  }
  const href = `/bot-setup?next=${encodeURIComponent(ownPath(next))}`;
  return (
    <section
      data-testid="bot-setup-prompt"
      aria-labelledby="bot-setup-prompt-title"
      className="mb-4 flex items-center gap-3 rounded-2xl border border-brand/30 bg-brand/5 p-4"
    >
      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-text">
        <Bot className="h-5 w-5" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <h2 id="bot-setup-prompt-title" className="text-sm font-semibold">{t('botSetupPrompt.title')}</h2>
        <p className="text-xs text-muted">{t('botSetupPrompt.body')}</p>
      </div>
      <Link
        href={href}
        className="focus-ring inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-brand px-3 text-sm font-semibold text-brand-fg transition hover:brightness-95"
      >
        {t('botSetupPrompt.action')} <ArrowRight className="h-4 w-4" aria-hidden />
      </Link>
    </section>
  );
}
