import type { Metadata } from 'next';
import { getTranslations } from '@/lib/i18n/server';
import { RelatedOutcomes } from '@/components/outcomes/related-outcomes';
import { requireFeature } from '@/lib/supabase/auth';
import { SchoolModule } from '@/components/modules/school-module';
import { SchoolCalendarFinder } from '@/components/school/school-calendar-finder';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.schoolHub') };
}

export default async function SchoolPage() {
  await requireFeature('/dashboard/school');
  // The school calendar finder sits under the module, not in the global nav:
  // it is a school task, shown to the parents and adults who can subscribe.
  return <><RelatedOutcomes href="/dashboard/school" /><SchoolModule /><SchoolCalendarFinder /></>;
}
