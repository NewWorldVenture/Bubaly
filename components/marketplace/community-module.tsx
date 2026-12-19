'use client';

// Community Circles — the cross-family marketplace surface (backlog #21 v1).
// Mobile-first: create/join by invite code, pick a circle, share your own
// available listings into it, and browse what other families shared. Reads are
// server-loaded (RLS does the cross-family work); writes go through the
// circle actions and revalidate.
import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import {
  Users, Plus, LogOut, Copy, Loader2, Share2, X, HandHeart, Sparkles, AlertTriangle,
} from 'lucide-react';
import {
  buildCircleFeed, circleStats, formatJoinCode, shareableListings,
  type CircleLite, type CircleMemberLite, type ShareLite, type SharedListingLite,
} from '@/lib/marketplace/community';
import {
  createCircleAction, joinCircleAction, leaveCircleAction,
  shareListingAction, unshareListingAction,
} from '@/app/(app)/marketplace/community/actions';
import { KIND_LABELS, CONDITION_LABELS, CATEGORY_LABELS, priceLabel, type ListingKind, type ListingCategory, type ListingCondition, type RentPeriod } from '@/lib/marketplace/listings';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { cn } from '@/lib/utils/cn';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';

export function CommunityModule({
  migrated, familyId, canManage = false, circles, members, shares, sharedListings, myListings, readWarnings = [],
}: {
  migrated: boolean;
  familyId: string;
  /** A parent or adult: only they dissolve a circle their family founded (leaveCircleAction). */
  canManage?: boolean;
  circles: CircleLite[];
  members: CircleMemberLite[];
  shares: ShareLite[];
  sharedListings: SharedListingLite[];
  myListings: SharedListingLite[];
  readWarnings?: string[];
}) {
  const t = useTranslations();
  // Price chips are in the READER's notation — priceLabel requires their locale.
  const locale = useLocale();
  const { success, error: toastError } = useToast();
  const askConfirm = useConfirm();
  const [selected, setSelected] = useState<string | null>(circles[0]?.id ?? null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [shareId, setShareId] = useState('');
  const [pending, startTransition] = useTransition();

  const circle = circles.find((c) => c.id === selected) ?? null;
  const feed = useMemo(
    () => (circle ? buildCircleFeed(circle.id, shares, sharedListings, members, familyId) : []),
    [circle, shares, sharedListings, members, familyId],
  );
  const stats = circle ? circleStats(circle.id, members, feed) : null;
  const myRole = circle ? members.find((m) => m.circle_id === circle.id && m.family_id === familyId)?.role : null;
  const shareable = circle ? shareableListings(myListings, familyId, circle.id, shares) : [];

  // `onOk` runs only once the action succeeded: a refused create, join, share
  // or leave keeps what the person typed, picked or was looking at.
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string, onOk?: () => void) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) { success(okMsg); onOk?.(); }
      else toastError((res as { error: string }).error);
    });

  const copyCode = async (c: string) => {
    try { await navigator.clipboard.writeText(formatJoinCode(c)); success(t('communityModule.inviteCodeCopied')); }
    catch { toastError(t('communityModule.couldNotCopy')); }
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-black sm:text-3xl">
          <Users className="h-6 w-6 text-brand-text" /> {t('community.communityCircles')}
        </h1>
        <p className="mt-1 max-w-xl text-sm text-muted">{t('communityModule.shareListingsBeyondYourHousehold')}</p>
      </header>

      {readWarnings.length > 0 && (
        <div
          role="status"
          aria-label={t('community.communityDataHealth')}
          className="mt-4 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning"
        >
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" /> {t('community.someCircleDataIsTemporarilyUnavailable')}</p>
          <p className="mt-1 text-xs">{t('community.thePageIsStillUsableBut')}</p>
          <p className="mt-1 text-xs">Unavailable: {readWarnings.join(', ')}.</p>
        </div>
      )}

      {!migrated && (
        <p className="mt-4 rounded-2xl border border-amber-400/30 bg-amber-500/[0.06] p-4 text-xs text-amber-300">
          {t('community.circlesArenAposTEnabledOn')} <code>0176_marketplace_circles.sql</code> {t('community.andRefresh')}
        </p>
      )}

      {/* Create + join */}
      <section className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <form
          className="flex items-center gap-2 rounded-2xl border border-border bg-surface p-3"
          onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(() => createCircleAction(name), 'Circle created — share the invite code', () => setName('')); }}
        >
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            placeholder={t('community.startACircleEGMaple')}
            className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 text-sm outline-none focus:border-brand"
          />
          <button type="submit" disabled={pending || !migrated}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-brand px-3.5 text-sm font-bold text-brand-fg transition hover:brightness-95 disabled:opacity-50 coarse:min-h-11">
            <Plus className="h-4 w-4" /> {t('community.create')}
          </button>
        </form>
        <form
          className="flex items-center gap-2 rounded-2xl border border-border bg-surface p-3"
          onSubmit={(e) => { e.preventDefault(); if (code.trim()) run(() => joinCircleAction(code), 'Joined the circle 🎉', () => setCode('')); }}
        >
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={9}
            placeholder={t('community.joinWithACodeAbcdEfgh')}
            className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 font-mono text-sm uppercase outline-none focus:border-brand"
          />
          <button type="submit" disabled={pending || !migrated}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-brand/40 px-3.5 text-sm font-bold text-brand-text transition hover:bg-brand/10 disabled:opacity-50 coarse:min-h-11">
            {t('community.join')}
          </button>
        </form>
      </section>

      {/* Circle picker */}
      {circles.length > 0 && (
        <nav className="mt-5 flex flex-wrap gap-2">
          {circles.map((c) => (
            <button
              key={c.id}
              onClick={() => setSelected(c.id)}
              className={cn(
                'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition coarse:min-h-11',
                selected === c.id ? 'border-brand bg-brand/15 text-brand-text' : 'border-border text-muted hover:bg-elevated',
              )}
            >
              <span aria-hidden>{c.emoji}</span> {c.name}
            </button>
          ))}
        </nav>
      )}

      {/* Selected circle */}
      {circle && stats ? (
        <section className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface p-4">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">{circle.emoji} {circle.name}</p>
              <p className="text-xs text-muted">
                {stats.families} famil{stats.families === 1 ? 'y' : 'ies'} · {stats.shared} {t('community.sharedItem')}{stats.shared === 1 ? '' : 's'} · {stats.fromOthers} {t('community.fromOthers')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copyCode(circle.join_code)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border px-3 font-mono text-xs font-bold transition hover:bg-elevated coarse:min-h-11"
              title={t('community.copyTheInviteCode')}
            >
              <Copy className="h-3.5 w-3.5" /> {formatJoinCode(circle.join_code)}
            </button>
            {/* Leaving a circle the family founded dissolves it for every
                household in it, which is a parent's or an adult's call. */}
            {(myRole !== 'owner' || canManage) && (
              <button
                type="button"
                onClick={() => {
                  const owner = myRole === 'owner';
                  if (confirm(owner ? 'You founded this circle — leaving dissolves it for everyone. Continue?' : `Leave ${circle.name}?`)) {
                    run(() => leaveCircleAction(circle.id), owner ? 'Circle dissolved' : 'Left the circle', () => setSelected(null));
                  }
                }}
                disabled={pending}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-muted transition hover:text-rose-400 disabled:opacity-50 coarse:min-h-11"
              >
                <LogOut className="h-3.5 w-3.5" /> {myRole === 'owner' ? 'Dissolve' : 'Leave'}
              </button>
            )}
          </div>

          {/* Share picker */}
          <div className="flex flex-col gap-2 rounded-2xl border border-brand/25 bg-brand/[0.04] p-3 sm:flex-row sm:items-center">
            <Share2 className="hidden h-4 w-4 shrink-0 text-brand-text sm:block" />
            <select
              value={shareId}
              onChange={(e) => setShareId(e.target.value)}
              aria-label={t('community.pickOneOfYourListingsTo')}
              className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 text-sm outline-none focus:border-brand"
            >
              <option value="">{t('community.shareOneOfYourListingsInto')}</option>
              {shareable.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}{l.price_cents ? ` — ${priceLabel(l.kind as ListingKind, l.price_cents, (l.rent_period ?? null) as RentPeriod | null, locale.code, t)}` : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={pending || !shareId}
              onClick={() => run(() => shareListingAction(shareId, circle.id), 'Shared with the circle', () => setShareId(''))}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-bold text-brand-fg transition hover:brightness-95 disabled:opacity-50 coarse:min-h-11"
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />} {t('community.share')}
            </button>
          </div>

          {/* Feed */}
          {feed.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border p-8 text-center">
              <HandHeart className="mx-auto h-8 w-8 text-muted" />
              <p className="mt-2 text-sm font-semibold">{t('community.nothingSharedYet')}</p>
              <p className="mt-1 text-xs text-muted">{t('community.shareTheFirstItemAboveOr')}</p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {feed.map((f) => (
                <article key={`${f.circleId}-${f.listing.id}`} className="rounded-2xl border border-border bg-surface p-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md bg-brand/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand-text">
                      {KIND_LABELS[f.listing.kind as ListingKind] ?? f.listing.kind}
                    </span>
                    <span className="rounded-full bg-elevated px-2 py-0.5 text-[10px] font-bold text-muted">
                      {CATEGORY_LABELS[f.listing.category as ListingCategory] ?? f.listing.category}
                    </span>
                    {f.listing.condition && (
                      <span className="text-[10px] text-muted">{CONDITION_LABELS[f.listing.condition as ListingCondition] ?? f.listing.condition}</span>
                    )}
                  </div>
                  {/* The listing page serves another family's shared listing too
                      (lib/marketplace/circle-reads.ts readListingDetail): bids,
                      offers, questions and reports start there. */}
                  <Link href={`/marketplace/item/${f.listing.id}`} className="mt-1.5 block text-sm font-bold leading-snug hover:text-brand-text">
                    {f.listing.title}
                  </Link>
                  <p className="mt-0.5 text-sm font-semibold text-brand-text">
                    {priceLabel(f.listing.kind as ListingKind, f.listing.price_cents ?? 0, (f.listing.rent_period ?? null) as RentPeriod | null, locale.code, t) || '—'}
                  </p>
                  <div className="mt-2 flex items-center gap-2 border-t border-border/50 pt-2">
                    <p className="min-w-0 flex-1 truncate text-[11px] text-muted">
                      {f.isMine ? t('communityModule.sharedByYourFamily') : <>{t('communityModule.from')}{' '}<span className="font-semibold text-fg">{f.fromFamily}</span>{' '}{t('communityModule.messageThemToArrangeIt')}</>}
                    </p>
                    {f.isMine && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!(await askConfirm({ title: t('confirm.removeNamed', { name: f.listing.title }) }))) return;
                          run(() => unshareListingAction(f.listing.id, f.circleId), 'Removed from the circle');
                        }}
                        disabled={pending}
                        title={t('communityModule.stopSharing')}
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted transition hover:text-rose-400 disabled:opacity-50 coarse:min-h-11 coarse:min-w-11"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : (
        migrated && circles.length === 0 && (
          <div className="mt-6 rounded-2xl border border-dashed border-border p-8 text-center">
            <Sparkles className="mx-auto h-8 w-8 text-brand-text/60" />
            <p className="mt-2 text-sm font-semibold">{t('community.yourFamilyIsnAposTIn')}</p>
            <p className="mx-auto mt-1 max-w-sm text-xs text-muted">
              {t('community.startOneForYourStreetClass')}
            </p>
          </div>
        )
      )}
    </div>
  );
}
