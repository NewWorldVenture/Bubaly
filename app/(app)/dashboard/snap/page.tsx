// /dashboard/snap — one big button that opens the rear camera. Snap a flyer, a
// permission slip, a bill, a receipt or a schedule and Bubaly files it, puts
// dates on the calendar, sets reminders, and asks a parent on an approval card
// for anything that spends money, needs a signature or touches health.
//
// The installed app's home-screen shortcut ("Snap it" in app/manifest.ts) lands
// here, so a parent standing at the fridge is one long-press and one tap from
// the camera.
import type { Metadata } from 'next';
import { getTranslations } from '@/lib/i18n/server';
import { requireFeature } from '@/lib/supabase/auth';
import { requireAal2 } from '@/lib/auth/require-aal2';
import { PageHeader } from '@/components/app/page-header';
import { SnapButton } from '@/components/snap/snap-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('snap.pageTitle') };
}
export const dynamic = 'force-dynamic';

export default async function SnapPage() {
  // Same gate as the Paperwork inbox: a snap is a family document.
  const ctx = await requireFeature('/dashboard/documents');
  await requireAal2(ctx, 'documents', '/dashboard/snap');
  return (
    <div className="mx-auto w-full max-w-xl space-y-5">
      <PageHeader title="Snap it" description="Take a photo of anything on paper. Bubaly reads it and takes care of it." />
      <SnapButton variant="hero" />
      <ul className="space-y-2 text-sm text-muted">
        <li>School flyers and sports schedules go on the calendar with a reminder.</li>
        <li>Bills get a reminder before they&apos;re due. Receipts are logged as expenses.</li>
        <li>Shopping lists and empty boxes go on the grocery list. Whiteboard to-dos go to the right person.</li>
        <li>Anything that costs money, needs a signature or is about health waits for a parent on an approval card.</li>
      </ul>
    </div>
  );
}
