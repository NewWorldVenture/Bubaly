// The helper pass surface (/h/<token>) sits outside every route group, so it
// declares what its client components need. Only the helper copy: the page
// shows no navigation, no family chrome and nothing a helper cannot see.
// See lib/i18n/scopes.ts.
import { ScopedLocaleProvider } from '@/components/i18n/scoped-locale-provider';
import { HELPER_PASS_SCOPE } from '@/lib/i18n/scopes';

export default function Layout({ children }: { children: React.ReactNode }) {
  return <ScopedLocaleProvider namespaces={HELPER_PASS_SCOPE}>{children}</ScopedLocaleProvider>;
}
