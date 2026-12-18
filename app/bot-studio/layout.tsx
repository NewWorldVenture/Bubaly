import { ScopedLocaleProvider } from '@/components/i18n/scoped-locale-provider';

export default function BotStudioLayout({ children }: { children: React.ReactNode }) {
  // Bot Studio is a signed-in page reached from onboarding, so it keeps the
  // whole catalogue as onboarding does.
  return <ScopedLocaleProvider namespaces="all">{children}</ScopedLocaleProvider>;
}
