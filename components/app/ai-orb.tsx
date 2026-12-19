'use client';

import { usePathname } from 'next/navigation';
import { Sparkles } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useAskBubaly } from '@/components/bubaly-bot/ask-bubaly-provider';

/**
 * Floating "Ask Bubaly" button for large screens. It opens the Ask Bubaly sheet
 * over the page you are on (components/bubaly-bot/ask-bubaly-provider.tsx), so
 * you never lose your place.
 *
 * Phones and tablets do not get it: the raised Bubaly button in the bottom tab
 * bar does the same job without covering the page (or a chat composer). It is
 * also left off where a Bubaly conversation already fills the page: Bubaly's
 * home and the classic assistant.
 */
export function AIOrb() {
  const t = useTranslations();
  const pathname = usePathname() ?? '';
  const { open, isOpen } = useAskBubaly();

  if (pathname === '/home' || pathname.startsWith('/dashboard/assistant')) return null;

  return (
    <button
      type="button"
      onClick={() => open()}
      aria-label={t('bubalyShell.askBubaly')}
      title={t('bubalyShell.askBubaly')}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      className="app-fab fixed bottom-24 right-6 z-40 hidden h-14 w-14 place-items-center rounded-full bg-gradient-to-br from-brand to-accent text-white shadow-glow transition hover:brightness-110 active:scale-95 focus-ring motion-reduce:transform-none lg:grid"
    >
      <Sparkles className="h-6 w-6" />
    </button>
  );
}
