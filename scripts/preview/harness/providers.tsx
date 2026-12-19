// The providers every signed-in screen expects, with fixture values: the en-US
// catalogue (the real one, so text reads as it will in production) and toasts.
// A screen that needs more (AppProvider, a family zone) wraps its own element.
import type { ReactNode } from 'react';
import { LocaleProvider } from '@/components/i18n/locale-provider';
import { ToastProvider } from '@/components/ui/toast';
import { localeOrDefault } from '@/lib/i18n/locales';
import messages from '@/lib/i18n/messages/en-US.json';

const enUS = localeOrDefault('en-US');

export function PreviewProviders({ children, timeZone = 'America/New_York' }: { children: ReactNode; timeZone?: string }) {
  return (
    <LocaleProvider locale={enUS} source="default" messages={messages as Record<string, string>} timeZone={timeZone}>
      <ToastProvider>{children}</ToastProvider>
    </LocaleProvider>
  );
}
