import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AlertTriangle } from 'lucide-react';
import { createServiceClient } from '@/lib/supabase/server';
import { getTranslations } from '@/lib/i18n/server';
import { getFormat } from '@/lib/utils/format-server';
import { loadCapacity } from '@/lib/admin/service-capacity/collect';
import { levelRank } from '@/lib/admin/service-capacity/forecast';
import { headline, type T } from '@/lib/admin/service-capacity/present';
import { cn } from '@/lib/utils/cn';

/**
 * The early-warning strip at the top of every admin page. Works from the
 * stored readings only, so it calls no provider and costs one small read. It
 * shows nothing while every service is under its limits, and never breaks the
 * page: any failure renders nothing.
 */
export async function CapacityBanner() {
  try {
    const t = (await getTranslations()) as T;
    const fmt = await getFormat('America/New_York');
    const capacity = await loadCapacity(createServiceClient() as unknown as SupabaseClient, { live: false });
    const flagged = capacity.views
      .filter((v) => v.assessment && v.assessment.level !== 'ok')
      .sort((a, b) => levelRank(b.assessment!.level) - levelRank(a.assessment!.level)
        || (b.assessment!.fraction ?? 0) - (a.assessment!.fraction ?? 0));
    if (flagged.length === 0) return null;
    const act = flagged[0].assessment!.level === 'act';
    const more = flagged.length - 1;
    return (
      <div
        role="status"
        className={cn(
          'mb-4 flex flex-col gap-2 rounded-xl border p-3 text-sm sm:flex-row sm:items-center sm:justify-between',
          act ? 'border-danger/40 bg-danger/10' : 'border-warning/40 bg-warning/10',
        )}
      >
        <p className="flex items-start gap-2">
          <AlertTriangle className={cn('mt-0.5 h-4 w-4 shrink-0', act ? 'text-danger' : 'text-warning')} />
          <span>
            {headline(t, fmt, flagged[0])}
            {more > 0 ? <span className="text-muted"> {t('serviceGrowth.bannerMore', { count: more })}</span> : null}
          </span>
        </p>
        <Link href="/admin/growth" className="inline-flex min-h-11 shrink-0 items-center font-semibold text-brand-text hover:underline">
          {t('serviceGrowth.bannerCta')}
        </Link>
      </div>
    );
  } catch {
    return null;
  }
}
