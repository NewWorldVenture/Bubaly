'use client';

// Dark/Light segmented control. Lives in the sidebar account card and the avatar
// menu, so it's reachable globally. Resolves "system" to the OS preference for the
// active state once mounted (avoids a hydration mismatch).
//
// Both copies are on screen at once on desktop, and each useTheme() keeps its own
// state, so a choice in one is broadcast to the other (THEME_CHANGED) to keep the
// pressed mark on the theme actually in force.
import { useEffect, useState } from 'react';
import { Moon, SunMedium } from 'lucide-react';
import { useTheme, type Theme } from '@/components/theme/use-theme';
import { cn } from '@/lib/utils/cn';
import { useTranslations } from '@/components/i18n/locale-provider';

const THEME_CHANGED = 'bubaly:theme-switch';

export function ThemeSwitch() {
  const t = useTranslations();
  const { theme: own, setTheme: applyTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [shared, setShared] = useState<Theme | null>(null);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const onChange = (event: Event) => setShared((event as CustomEvent).detail as Theme);
    window.addEventListener(THEME_CHANGED, onChange);
    return () => window.removeEventListener(THEME_CHANGED, onChange);
  }, []);

  const setTheme = (next: Theme) => {
    applyTheme(next);
    setShared(next);
    window.dispatchEvent(new CustomEvent(THEME_CHANGED, { detail: next }));
  };

  const theme = shared ?? own;
  const resolved = !mounted
    ? null
    : theme === 'system'
      ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
      : theme;

  return (
    <div className="grid grid-cols-2 rounded-xl border border-border bg-surface/40 p-1 text-sm">
      <button
        type="button"
        onClick={() => setTheme('dark')}
        aria-pressed={resolved === 'dark'}
        className={cn(
          'flex items-center justify-center gap-2 rounded-lg py-2.5 transition',
          resolved === 'dark' ? 'bg-brand/15 font-semibold text-brand-text' : 'text-muted hover:text-fg',
        )}
      >
        <Moon className="h-4 w-4" /> {t('themeSwitch.dark')}
      </button>
      <button
        type="button"
        onClick={() => setTheme('light')}
        aria-pressed={resolved === 'light'}
        className={cn(
          'flex items-center justify-center gap-2 rounded-lg py-2.5 transition',
          resolved === 'light' ? 'bg-brand/15 font-semibold text-brand-text' : 'text-muted hover:text-fg',
        )}
      >
        <SunMedium className="h-4 w-4" /> {t('themeSwitch.light')}
      </button>
    </div>
  );
}
