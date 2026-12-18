import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AskBubaly } from '@/components/concierge/ask-bubaly';
import { assertAIAccess } from '@/lib/server/ai-access';
import { createServer } from '@/lib/supabase/server';
import { getTranslations } from '@/lib/i18n/server';
import { requireFeature, type UserContext } from '@/lib/supabase/auth';
import { ShoppingModule } from '@/components/modules/shopping-module';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('trustDomain.shopping') };
}

export default async function GroceryPage() {
  // Same tier the sidebar shows for Groceries (see the recipes page).
  const ctx = await requireFeature('/dashboard/grocery');
  const t = await getTranslations();
  // The lists module has no page title of its own (its headings are the list
  // sidebar and the open list); the route's h1 lives here, for screen readers.
  return (
    <>
      <h1 className="sr-only">{t('grocery.groceries')}</h1>
      <Suspense fallback={null}><GroceryAsk ctx={ctx} /></Suspense>
      <ShoppingModule />
    </>
  );
}

// The concierge is optional here: an unavailable gate must not hide manual controls.
async function GroceryAsk({ ctx }: { ctx: UserContext }) {
  try {
    const access = await assertAIAccess(ctx, { db: await createServer() });
    return access.ok ? <AskBubaly variant="compact" /> : null;
  } catch {
    return null;
  }
}
