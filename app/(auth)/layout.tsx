import { getTranslations } from '@/lib/i18n/server';
import { Logo } from '@/components/brand/logo';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { LanguageBar } from '@/components/i18n/language-picker';
import { ScopedLocaleProvider } from '@/components/i18n/scoped-locale-provider';
import { AUTH_SCOPE } from '@/lib/i18n/scopes';

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations();
  return (
    <ScopedLocaleProvider namespaces={AUTH_SCOPE}>
    <div className="flex min-h-dvh flex-col">
      {/* Safe-area padded for the same reason as the marketing header and
          `.app-topbar`: with viewport-fit=cover and a black-translucent status
          bar, the top of the viewport is underneath the iOS status bar, so an
          unpadded header renders its logo behind the clock. This one does not
          stick, but it is the first thing on the page, so it is exactly what
          lands there. */}
      <header className="flex items-center justify-between px-5 py-5 pt-[calc(1.25rem+var(--safe-top))] sm:px-8">
        <Logo documentNavigation />
        <ThemeToggle />
      </header>
      <main className="flex flex-1 items-center justify-center px-5 py-8">
        <div className="w-full max-w-md">{children}</div>
      </main>
      <footer className="flex flex-col items-center gap-4 px-5 py-6 text-center text-xs text-muted">
        <LanguageBar />
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Auth return links require document navigation to avoid the observed aborted RSC lifecycle. */}
        <a href="/" className="inline-flex items-center hover:text-fg coarse:min-h-11">{t('app.backToHome')}</a>
      </footer>
    </div>
    </ScopedLocaleProvider>
  );
}
