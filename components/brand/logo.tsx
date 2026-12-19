'use client';

// Client for the same reason as `components/a11y/skip-link.tsx`: it calls
// `useTranslations()` for the link's accessible name and is rendered from the
// server layouts under `app/(app)/kids` and `app/(auth)`.
import Image from 'next/image';
import { useTranslations } from '@/components/i18n/locale-provider';
import { IntentLink } from '@/components/ui/intent-link';
import { cn } from '@/lib/utils/cn';

export function LogoMark({
  className,
  variant: _variant = 'family',
}: {
  className?: string;
  variant?: 'family' | 'home';
}) {
  return (
    <span
      className={cn('relative inline-block shrink-0', className)}
      aria-hidden="true"
    >
      <Image
        src="/brand/bubaly-mark.png"
        alt=""
        fill
        sizes="96px"
        className="object-contain"
      />
    </span>
  );
}

export function Logo({
  href = '/',
  documentNavigation = false,
  className,
  showText = true,
  markVariant = 'family',
}: {
  href?: string;
  documentNavigation?: boolean;
  className?: string;
  showText?: boolean;
  markVariant?: 'family' | 'home';
}) {
  const t = useTranslations();
  // The logo is on screen on every page of the layout that draws it, and is
  // seldom what someone follows: it prefetches its page on intent, not on sight.
  const HomeLink = documentNavigation ? 'a' : IntentLink;
  return (
    <HomeLink
      href={href}
      aria-label={t('logo.bubalyHome')}
      className={cn('inline-flex shrink-0 items-center', className)}
    >
      {showText ? (
        <Image
          src="/brand/bubaly-logo.png"
          alt={t('logo.bubaly')}
          width={1143}
          height={618}
          // Drawn 56px tall (about 104px wide): without sizes the browser picks
          // the 2x of the 1143px source, a 3840px file, on every page (M-046).
          sizes="128px"
          priority
          className="h-14 w-auto object-contain"
        />
      ) : (
        <LogoMark className="h-8 w-14" variant={markVariant} />
      )}
    </HomeLink>
  );
}
