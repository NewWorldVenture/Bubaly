// Stand-in for components/app/app-context inside the preview harness (swapped
// in by shoot.mjs's module mocks). useApp() answers from the screen's fixture
// value instead of the server's session, Supabase and realtime.
import { createContext, useContext, type ReactNode } from 'react';
import { FamilyTimeZoneProvider } from '@/components/i18n/locale-provider';
import type { AppContextValue } from '@/components/app/app-context';
import { fixtureApp } from '../fixtures/app';

export type { AppContextValue, FamilyOption } from '@/components/app/app-context';

const FixtureAppContext = createContext<AppContextValue>(fixtureApp);

export function FixtureAppProvider({ value, children }: { value: AppContextValue; children: ReactNode }) {
  return (
    <FixtureAppContext.Provider value={value}>
      <FamilyTimeZoneProvider timeZone={value.family.timezone}>{children}</FamilyTimeZoneProvider>
    </FixtureAppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  return useContext(FixtureAppContext);
}

/** The app's provider renders its children unchanged here; the harness has
 *  already supplied the fixture value above it. */
export function AppProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
