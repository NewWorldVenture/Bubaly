'use client';

// A single "All Services" category page: the category's features. One plan
// includes everything, so every feature links straight through; Off features
// are hidden entirely (a Super Admin still sees them, to preview).
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { resolveItems, NavEntry } from '@/components/app/nav-shared';
import { SERVICE_CATEGORY_BY_ID, navItemsForHrefs } from '@/lib/constants/service-categories';
import { cn } from '@/lib/utils/cn';
import { useTranslations } from '@/components/i18n/locale-provider';

export function ServiceCategoryView({ categoryId }: { categoryId: string }) {
  const t = useTranslations();
  const { isSuperAdmin, featureTiers } = useApp();

  const category = SERVICE_CATEGORY_BY_ID[categoryId];
  if (!category) return notFound();

  const items = resolveItems(navItemsForHrefs(category.hrefs), featureTiers, isSuperAdmin);
  const Icon = category.icon;

  return (
    <div className="mx-auto w-full max-w-3xl">
      {/* Header */}
      <div className="mb-6 flex items-center gap-3">
        <Link
          href="/services"
          aria-label={t('serviceCategory.backToAllServices')}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-elevated hover:text-fg coarse:min-h-11 coarse:min-w-11"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <span className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-xl', category.tint)}>
          <Icon className="h-6 w-6" />
        </span>
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight">{t(category.labelKey)}</h1>
          <p className="text-xs text-muted">{t(category.descriptionKey)}</p>
        </div>
      </div>

      {items.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface/40 p-8 text-center text-sm text-muted">
          {t('serviceCategory.nothingHereYetForYourPlan')}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {items.map(({ item }) => (
            <NavEntry key={item.href} item={item} variant="grid" />
          ))}
        </div>
      )}
    </div>
  );
}
