'use client';

// A world-class "back to top" affordance for the long marketing pages. Appears
// only after the visitor has scrolled past the fold, sits bottom-right, and
// smooth-scrolls to the top (instant when the visitor prefers reduced motion).
// Accessible: real <button> with an aria-label, focus-visible ring, min 44px
// tap target, removed from the tab order while hidden, and it restores focus to
// the top of <main> for keyboard / screen-reader users. Uses theme tokens so it
// looks right in both light and dark, and sits above the one-time cookie notice
// (bottom-right on desktop) for as long as that is on screen, so the two never
// overlap.

import { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useTranslations } from '@/components/i18n/locale-provider';

export function BackToTop({ threshold = 400 }: { threshold?: number }) {
  const t = useTranslations();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > threshold);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [threshold]);

  const toTop = () => {
    const reduce = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    // Restore focus to the top of the page for keyboard / screen-reader users.
    const main = document.getElementById('main-content');
    if (main) {
      main.setAttribute('tabindex', '-1');
      main.focus({ preventScroll: true });
    }
  };

  return (
    <button
      type="button"
      onClick={toTop}
      aria-label={t('backToTop.backToTop')}
      title={t('backToTop.backToTop')}
      tabIndex={visible ? 0 : -1}
      aria-hidden={!visible}
      className={cn(
        'group fixed right-5 z-40 grid h-11 w-11 place-items-center rounded-full',
        'border border-border bg-surface/85 text-fg shadow-lg backdrop-blur',
        'transition-all duration-300 ease-out',
        'hover:-translate-y-0.5 hover:border-brand/50 hover:bg-elevated hover:text-brand-text',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-bg',
        'motion-reduce:transition-none motion-reduce:hover:translate-y-0',
        visible ? 'pointer-events-auto translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0',
      )}
      // While the cookie banner is on screen ConsentManager publishes the space
      // it takes as --consent-banner-space on <html>, and removes it when the
      // banner closes; the button sits just above that, and 1.5rem from the
      // corner otherwise. CSS reads it, not state: this used to re-read the
      // saved cookie choice on each scroll, so after the banner was answered
      // the button hung 7rem up until the next scroll, and a choice saved from
      // another tab dropped it under a banner still showing in this one.
      style={{ marginBottom: 'env(safe-area-inset-bottom)', bottom: 'var(--consent-banner-space, 1.5rem)' }}
    >
      <ArrowUp className="h-5 w-5 transition-transform duration-300 group-hover:-translate-y-0.5" aria-hidden />
    </button>
  );
}
