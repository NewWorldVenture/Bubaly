import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AskBubaly } from '@/components/concierge/ask-bubaly';
import { assertAIAccess } from '@/lib/server/ai-access';
import { createServer } from '@/lib/supabase/server';
import { getUserContext } from '@/lib/supabase/auth';
import { getTranslations } from '@/lib/i18n/server';
import { RelatedOutcomes } from '@/components/outcomes/related-outcomes';
import { CalendarModule } from '@/components/modules/calendar-module';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.calendar') };
}

export default function CalendarPage() {
  return (
    <>
      <Suspense fallback={null}><CalendarAsk /></Suspense>
      <RelatedOutcomes href="/dashboard/calendar" />
      <CalendarModule />
    </>
  );
}

// The concierge is optional here: an unavailable gate must not hide manual controls.
async function CalendarAsk() {
  try {
    const ctx = await getUserContext();
    if (!ctx || 'needsFamily' in ctx) return null;
    const access = await assertAIAccess(ctx, { db: await createServer() });
    return access.ok ? <AskBubaly variant="compact" /> : null;
  } catch {
    return null;
  }
}
