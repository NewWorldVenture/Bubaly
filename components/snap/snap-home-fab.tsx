'use client';

// The camera button on the dashboard home. It lives in the dashboard layout
// (not the home page) so every home view — the bot-first home, the AI home and
// the personal and family dashboards — gets it without each one wiring it in,
// and it stays off every other dashboard page, where the quick-add button and
// the assistant orb already share the corner.
import { usePathname } from 'next/navigation';
import { SnapButton } from './snap-button';

export function SnapHomeFab() {
  const pathname = usePathname();
  if (pathname !== '/dashboard') return null;
  return <SnapButton variant="fab" />;
}
