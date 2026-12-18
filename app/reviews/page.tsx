import type { Metadata } from 'next';
import Link from 'next/link';
import { Star } from 'lucide-react';
import { createServiceClient } from '@/lib/supabase/server';
import { settleAll } from '@/lib/supabase/settle';
import { PUBLIC_STATUSES, stars } from '@/lib/marketing/reviews';
import { getTranslations } from '@/lib/i18n/server';

// The tab title is copy like any other: it was English in every locale.
// Audit C1-S9-100.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('pageTitle.reviews') };
}
export const dynamic = 'force-dynamic';

export default async function ReviewsWallPage() {
  const t = await getTranslations();
  const supabase = createServiceClient();
  // The headline is over EVERY public review: one exact count per star (a
  // rating is 1-5, 0041), so the total and the average are the whole set's.
  // It was computed from the 200 cards listed below — featured first, then
  // newest — so past 200 the page said "from 200 reviews", and which reviews a
  // moderator featured decided the published average.
  const starCounts = settleAll([1, 2, 3, 4, 5].map((star) => supabase
    .from('reviews')
    .select('id', { count: 'exact', head: true })
    .in('status', PUBLIC_STATUSES)
    .is('deleted_at', null)
    .eq('rating', star)));
  // `ratingStats` is computed from this list, so a refused read did not just
  // hide the reviews — it published a rating derived from none of them on the
  // page whose whole job is social proof. Audit C1-S9-45.
  const { data: reviews, error: reviewsError } = await supabase
    .from('reviews')
    .select('id, rating, title, body, author_name, reply, submitted_at, status')
    .in('status', PUBLIC_STATUSES)
    .is('deleted_at', null)
    .order('status', { ascending: false }) // 'featured' before 'approved'
    .order('submitted_at', { ascending: false })
    .limit(200);

  if (reviewsError) {
    console.error('[reviews] review read failed', { error: reviewsError.message });
    return (
      <main className="mx-auto flex min-h-[100dvh] max-w-xl flex-col items-center justify-center gap-3 px-5 py-10 text-center">
        <h1 className="text-xl font-bold">{t('reviews.weCouldNotLoadReviews')}</h1>
        <p className="text-sm text-muted">{t('reviews.pleaseRefreshInAMoment')}</p>
      </main>
    );
  }

  const rows = reviews ?? [];
  // A count that did not come back costs the headline, not the page: no
  // rating is shown rather than one taken from part of the set.
  const counted = await starCounts;
  const countFailed = counted.find((r) => r.error || typeof r.count !== 'number');
  if (countFailed) console.error('[reviews] rating count failed', { error: countFailed.error?.message ?? 'no count returned' });
  const total = countFailed ? 0 : counted.reduce((n, r) => n + (r.count ?? 0), 0);
  const sum = countFailed ? 0 : counted.reduce((n, r, i) => n + (i + 1) * (r.count ?? 0), 0);
  const s = { total, average: total > 0 ? Math.round((sum / total) * 10) / 10 : 0 };

  return (
    <main className="mx-auto max-w-3xl px-5 py-12">
      <div className="text-center">
        <p className="text-lg font-bold tracking-tight">{t('reviews.bubaly')}</p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight">{t('reviews.whatFamiliesSay')}</h1>
        {s.total > 0 && (
          <div className="mt-2 flex items-center justify-center gap-2 text-amber-400">
            <span className="text-lg" aria-hidden>{stars(s.average)}</span>
            <span className="text-sm text-muted">{s.average} from {s.total} review{s.total === 1 ? '' : 's'}</span>
          </div>
        )}
        <Link href="/reviews/new" className="mt-4 inline-flex h-10 items-center rounded-xl bg-brand px-4 text-sm font-semibold text-brand-fg coarse:min-h-11">{t('reviews.writeAReview')}</Link>
      </div>

      {rows.length === 0 ? (
        <p className="mt-10 text-center text-sm text-muted">{t('reviews.noReviewsYetBeTheFirst')}</p>
      ) : (
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {rows.map((r) => (
            <div key={r.id} className="glass-card p-4">
              <div className="flex items-center gap-1 text-amber-400" aria-label={r.rating === 1 ? t('rating.starsOne') : t('rating.starsMany', { n: r.rating })}>
                {[1, 2, 3, 4, 5].map((v) => <Star key={v} className={`h-4 w-4 ${v <= r.rating ? 'fill-amber-400' : 'text-border'}`} />)}
              </div>
              {r.title && <p className="mt-2 font-semibold">{r.title}</p>}
              {r.body && <p className="mt-1 text-sm text-muted">{r.body}</p>}
              <p className="mt-2 text-xs text-muted">— {r.author_name || 'A Bubaly family'}</p>
              {r.reply && (
                <div className="mt-3 rounded-lg border border-border bg-elevated/50 p-2 text-xs">
                  <p className="font-medium text-brand-text">{t('reviews.bubalyReplied')}</p>
                  <p className="mt-0.5 text-muted">{r.reply}</p>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
