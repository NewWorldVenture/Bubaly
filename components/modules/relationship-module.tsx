'use client';

import { Fragment, useLayoutEffect, useMemo, useState } from 'react';
import {
  Heart, Cake, Sparkles, Wine, Star, CalendarDays, Gift, Plus, Pencil, Trash2,
  ExternalLink, Bell, Wand2, Loader2, SlidersHorizontal, MapPin, Check, ShoppingBag,
  CalendarPlus, CalendarCheck,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { toggleDateOnCalendarAction, syncDateOnCalendarAction, removeRelationshipDateAction } from '@/app/(app)/dashboard/relationship/actions';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { PageHeader } from '@/components/app/page-header';
import { cn } from '@/lib/utils/cn';
import {
  upcomingDates, formatCountdown, milestoneLabel, type RelDate,
} from '@/lib/relationship/dates';
import { dayKeyIn } from '@/lib/time/zoned';
import { createRelationshipDigestRequestScope, suggestGiftsFromWishlist, summarizeGifts, type WishItemLite, type RelationshipDigest } from '@/lib/relationship/gifts';
import type { Tables, RelationshipDateKind, RelationshipDateStatus, RelationshipGiftStatus } from '@/lib/database.types';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import { formatCents } from '@/lib/wallet/ledger';
import type { Format } from '@/lib/utils/format';
import { useConfirm } from '@/components/ui/confirm';
import { safeWebLink } from '@/lib/utils/safe-link';

type RDate = Tables<'relationship_dates'>;
type Gift_ = Tables<'relationship_gift_ideas'>;
type Profile = Tables<'relationship_profile'>;
type Wish = Tables<'wishlist_items'>;

const KIND_META: Record<RelationshipDateKind, { labelKey: string; icon: typeof Heart; cls: string }> = {
  anniversary: { labelKey: 'relationshipModule.kind.anniversary', icon: Heart, cls: 'text-rose-300 bg-rose-500/10 border-rose-500/30' },
  birthday: { labelKey: 'relationshipModule.kind.birthday', icon: Cake, cls: 'text-amber-300 bg-amber-500/10 border-amber-500/30' },
  first_date: { labelKey: 'relationshipModule.kind.firstDate', icon: Sparkles, cls: 'text-fuchsia-300 bg-fuchsia-500/10 border-fuchsia-500/30' },
  date_night: { labelKey: 'relationshipModule.kind.dateNight', icon: Wine, cls: 'text-violet-300 bg-violet-500/10 border-violet-500/30' },
  milestone: { labelKey: 'relationshipModule.kind.milestone', icon: Star, cls: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30' },
  custom: { labelKey: 'relationshipModule.kind.custom', icon: CalendarDays, cls: 'text-slate-300 bg-slate-500/10 border-slate-500/30' },
};

const GIFT_STATUS: { value: RelationshipGiftStatus; labelKey: string }[] = [
  { value: 'idea', labelKey: 'relationshipModule.giftStatus.idea' },
  { value: 'saved', labelKey: 'relationshipModule.giftStatus.saved' },
  { value: 'ordered', labelKey: 'relationshipModule.giftStatus.ordered' },
  { value: 'purchased', labelKey: 'relationshipModule.giftStatus.purchased' },
  { value: 'given', labelKey: 'relationshipModule.giftStatus.given' },
];

const RECURRING_KINDS: RelationshipDateKind[] = ['anniversary', 'birthday', 'first_date'];
const blankDate = {
  id: '', kind: 'anniversary' as RelationshipDateKind, title: '', eventDate: '', recursAnnually: true,
  reminderDaysBefore: '14', memberId: '', location: '', notes: '', status: 'upcoming',
};
const blankGift = { id: '', title: '', url: '', price: '', occasion: '', forName: '', reason: '', status: 'idea' as RelationshipGiftStatus };
const fmtDateIn = (f: Format) => (iso: string) => f.fmtDate(`${iso}T00:00:00`, 'MMMM d, yyyy');
// relationship_gift_ideas.price_cents and relationship_profile.gift_budget_cents
// have no currency column, the forms take dollars ("Approx. price ($)"), and a
// wishlist price is dollars too — so the money is USD. The reader's locale decides
// only where the symbol goes and how the digits group (I18N-003).
const CURRENCY = 'USD';

export function RelationshipModule() {
  const t = useTranslations();
  const askConfirm = useConfirm();
  // Dates follow the reader, not the browser (I18N-002).
  const fmtDate = fmtDateIn(useFormat());
  // So does money: the reader's locale places the symbol and groups the digits.
  const locale = useLocale();
  const money = (cents: number) => formatCents(cents, CURRENCY, locale.code);
  const { familyId, userId, members, selfMember, family } = useApp();
  const { success, error: toastError } = useToast();

  const { data: dates, loading: dl, error: de, setData: setDates } = useRealtimeQuery<RDate>({
    table: 'relationship_dates', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('relationship_dates').select('*').eq('family_id', familyId),
  });
  const { data: gifts, loading: giftsLoading, error: giftsError, setData: setGifts } = useRealtimeQuery<Gift_>({
    table: 'relationship_gift_ideas', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('relationship_gift_ideas').select('*').eq('family_id', familyId),
  });
  const { data: profileRows, loading: profileLoading, error: profileError, stale: profileStale } = useRealtimeQuery<Profile>({
    table: 'relationship_profile', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('relationship_profile').select('*').eq('family_id', familyId),
  });
  const { data: wishes, loading: wishesLoading, error: wishesError } = useRealtimeQuery<Wish>({
    table: 'wishlist_items', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('wishlist_items').select('*').eq('family_id', familyId),
  });
  const profile = profileRows?.find((row) => row.family_id === familyId) ?? null;
  const digestMemberId = selfMember?.family_id === familyId ? selfMember.id : null;
  const digestPartnerId = profile?.partner_member_id ?? null;
  const digestPartnerName = profile?.partner_name ?? null;
  const digestScope = useMemo(() => createRelationshipDigestRequestScope({
    familyId, userId, memberId: digestMemberId,
    partnerMemberId: digestPartnerId, partnerName: digestPartnerName,
  }), [familyId, userId, digestMemberId, digestPartnerId, digestPartnerName]);

  const [dateModal, setDateModal] = useState(false);
  const [dateForm, setDateForm] = useState(blankDate);
  const [giftModal, setGiftModal] = useState(false);
  const [giftForm, setGiftForm] = useState(blankGift);
  const [profileModal, setProfileModal] = useState(false);
  const [wishModal, setWishModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiLoadingScope, setAiLoadingScope] = useState<typeof digestScope | null>(null);
  const [digestResult, setDigestResult] = useState<{
    scope: typeof digestScope;
    request: ReturnType<typeof digestScope.begin>;
    digest: RelationshipDigest;
  } | null>(null);
  const aiLoading = aiLoadingScope === digestScope;
  // The render guard hides old history before context-change effects run.
  const digest = digestResult && digestResult.scope === digestScope && digestScope.isCurrent(digestResult.request)
    ? digestResult.digest : null;
  useLayoutEffect(() => {
    setDigestResult(null);
    setAiLoadingScope(null);
    return () => digestScope.invalidate();
  }, [digestScope]);
  const [giftFilter, setGiftFilter] = useState<'all' | RelationshipGiftStatus>('all');

  // The partner the gifts are FOR does not read the gifts being planned for
  // them: only the ones they recorded themselves. Everyone else in the family
  // reads the list as before (00980's policy is family-wide, so this is the
  // screen's half; the database half is recorded with the audit).
  //
  // Which of the two the viewer is comes from the profile, and the four reads
  // land independently. A profile still loading (or failed) is not "not the
  // recipient": read that way, gifts arriving first showed the recipient the
  // whole plan until the profile caught up. So nothing that depends on it —
  // the gift list and its totals, the wish-list candidates, the AI digest —
  // renders until the profile has answered without an error, together with
  // the gifts and wishes it filters. A viewer whose own member row is not known
  // yet is held to their own gifts until it is.
  //
  // "Answered" means answered by the database in this visit. Inside the cache
  // boundary the hook first paints this device's cached rows as loaded (and
  // stale): a profile cached before this viewer was named the partner reads
  // "not the recipient", and fresh gifts landing before the fresh profile
  // would show them the plan again. A stale profile waits like a loading one;
  // offline costs nothing, since a failed refresh is already an error.
  const recipientKnown = !profileLoading && !profileStale && !profileError
    && !giftsLoading && !giftsError && !wishesLoading && !wishesError;
  const viewerIsRecipient = !!profile?.partner_member_id && (!selfMember || profile.partner_member_id === selfMember.id);
  const readableGifts = useMemo(
    () => (recipientKnown ? (gifts ?? []).filter((g) => !viewerIsRecipient || g.created_by === userId) : []),
    [recipientKnown, gifts, viewerIsRecipient, userId],
  );
  const giftSummary = useMemo(() => summarizeGifts(readableGifts.map((g) => ({ status: g.status, price_cents: g.price_cents }))), [readableGifts]);
  const visibleGifts = useMemo(() => readableGifts.filter((g) => giftFilter === 'all' || g.status === giftFilter), [readableGifts, giftFilter]);

  // The FAMILY's day, not this device's — the same answer the server-rendered
  // home dashboard gives for the same anniversary, and the right one for a
  // partner reading this from another timezone.
  const todayKey = useMemo(
    () => dayKeyIn(new Date(), family?.timezone || 'UTC'),
    [family?.timezone],
  );
  const upcoming = useMemo(() => upcomingDates(
    (dates ?? []).map((d): RelDate => ({
      id: d.id, kind: d.kind, title: d.title, eventDate: d.event_date,
      recursAnnually: d.recurs_annually, reminderDaysBefore: d.reminder_days_before, status: d.status,
    })),
    todayKey,
    { withinDays: 365 },
  ), [dates, todayKey]);

  const partnerName = profile?.partner_name?.trim()
    || (profile?.partner_member_id ? members.find((m) => m.id === profile.partner_member_id)?.display_name : null)
    || 'your partner';
  // Never built from the viewer's OWN wishes: the candidates leave out what is
  // already claimed or bought, so the partner reading them could see which of
  // their wishes someone is getting them.
  const partnerWishes = useMemo(
    () => (recipientKnown && !viewerIsRecipient
      ? (wishes ?? []).filter((w) => profile?.partner_member_id && w.member_id === profile.partner_member_id && w.member_id !== selfMember?.id)
      : []),
    [recipientKnown, viewerIsRecipient, wishes, profile?.partner_member_id, selfMember?.id],
  );
  const wishSuggestions = useMemo(
    () => suggestGiftsFromWishlist(partnerWishes as unknown as WishItemLite[], { maxBudgetCents: profile?.gift_budget_cents ?? null, limit: 12 }),
    [partnerWishes, profile?.gift_budget_cents],
  );

  // ── Dates CRUD ──
  function openNewDate(kind: RelationshipDateKind = 'anniversary') {
    setDateForm({ ...blankDate, kind, recursAnnually: RECURRING_KINDS.includes(kind), status: kind === 'date_night' ? 'planned' : 'upcoming' });
    setDateModal(true);
  }
  function openEditDate(d: RDate) {
    setDateForm({
      id: d.id, kind: d.kind, title: d.title, eventDate: d.event_date, recursAnnually: d.recurs_annually,
      reminderDaysBefore: String(d.reminder_days_before), memberId: d.member_id ?? '', location: d.location ?? '',
      notes: d.notes ?? '', status: d.status,
    });
    setDateModal(true);
  }
  async function saveDate(e: React.FormEvent) {
    e.preventDefault();
    if (!dateForm.title.trim()) { toastError(t('relationshipModule.giveThisDateAName')); return; }
    if (!dateForm.eventDate) { toastError(t('relationshipModule.pickADate')); return; }
    setSaving(true);
    const sb = createClient();
    // 0 is "remind me on the day", which the form offers and the column allows;
    // `Number(x) || 14` turned it into two weeks. Only an empty or unreadable
    // field falls back to the default.
    const reminderDays = Number(dateForm.reminderDaysBefore);
    const fields = {
      kind: dateForm.kind, title: dateForm.title.trim(), event_date: dateForm.eventDate,
      recurs_annually: dateForm.recursAnnually,
      reminder_days_before: dateForm.reminderDaysBefore.trim() === '' || !Number.isFinite(reminderDays)
        ? 14 : Math.min(365, Math.max(0, Math.trunc(reminderDays))),
      member_id: dateForm.memberId || null, location: dateForm.location.trim() || null,
      notes: dateForm.notes.trim() || null, status: dateForm.status as RelationshipDateStatus,
    };
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-81.
    const { data: saved2, error: err } = dateForm.id
      ? await sb.from('relationship_dates').update(fields).eq('id', dateForm.id).select('id')
      : await sb.from('relationship_dates').insert({ ...fields, family_id: familyId, created_by: userId }).select('id');
    if (err) { setSaving(false); toastError(describeDbError(err)); return; }
    if (wroteNoRows(saved2)) { setSaving(false); toastError(t('errors.thatChangeWasNotSaved')); return; }
    // An edited date that is on the calendar takes its event with it: the
    // update above changed only the date row, and the calendar kept the old day.
    const linked = dateForm.id ? (dates ?? []).find((d) => d.id === dateForm.id)?.calendar_event_id : null;
    if (linked) {
      const synced = await syncDateOnCalendarAction(dateForm.id);
      if (!synced.ok) { setSaving(false); toastError(synced.error); return; }
    }
    setSaving(false);
    success(dateForm.id ? 'Date updated' : 'Date added');
    setDateModal(false);
  }
  async function removeDate(d: RDate) {
    if (!(await askConfirm({ title: t('confirm.removeNamed', { name: d.title }), body: t('confirm.cannotBeUndone') }))) return;
    // Through the server, which takes the date's calendar event with it: a
    // direct delete left a yearly event on the family calendar that nothing
    // pointed at any more.
    const result = await removeRelationshipDateAction(d.id);
    if (!result.ok) { toastError(result.error); return; }
    // The family_id-filtered channel never hears a DELETE on this table
    // (DELETE_BLIND_ACCEPTED): the confirmed removal drops the date from the
    // screen here, or it stays under the "Removed" toast until a reload.
    setDates((rows) => rows.filter((row) => row.id !== d.id));
    success(t('relationshipModule.removed'));
  }
  async function toggleCalendar(d: RDate) {
    // Both halves in one call. This used to delete the event and then clear
    // `calendar_event_id` REGARDLESS — the delete's result was discarded — so a
    // failed delete left the date saying "not on your calendar" while the event
    // sat there with nothing linking them. The action clears the link only once
    // the event is actually gone.
    const result = await toggleDateOnCalendarAction(d.id);
    if (!result.ok) { toastError(result.error); return; }
    success(result.onCalendar ? 'Added to your family calendar 📅' : 'Removed from calendar');
  }

  // ── Gifts CRUD ──
  function openNewGift() { setGiftForm({ ...blankGift, forName: partnerName === 'your partner' ? '' : partnerName }); setGiftModal(true); }
  function openEditGift(g: Gift_) {
    setGiftForm({
      id: g.id, title: g.title, url: g.url ?? '', price: g.price_cents != null ? String(g.price_cents / 100) : '',
      occasion: g.occasion ?? '', forName: g.for_name ?? '', reason: g.reason ?? '', status: g.status,
    });
    setGiftModal(true);
  }
  async function saveGift(e: React.FormEvent) {
    e.preventDefault();
    if (!giftForm.title.trim()) { toastError(t('relationshipModule.whatSTheGift')); return; }
    setSaving(true);
    const fields = {
      title: giftForm.title.trim(), url: giftForm.url.trim() || null,
      price_cents: giftForm.price ? Math.round(Number(giftForm.price) * 100) : null,
      occasion: giftForm.occasion.trim() || null, for_name: giftForm.forName.trim() || null,
      reason: giftForm.reason.trim() || null, status: giftForm.status,
    };
    const sb = createClient();
    const { data: saved3, error: err } = giftForm.id
      ? await sb.from('relationship_gift_ideas').update(fields).eq('id', giftForm.id).select('id')
      : await sb.from('relationship_gift_ideas').insert({ ...fields, family_id: familyId, created_by: userId, source: 'manual' }).select('id');
    setSaving(false);
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(saved3)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    success(giftForm.id ? 'Gift updated' : 'Gift idea saved');
    setGiftModal(false);
  }
  async function setGiftStatus(g: Gift_, status: RelationshipGiftStatus) {
    const { data: updated, error: err } = await createClient().from('relationship_gift_ideas').update({ status }).eq('id', g.id).select('id');
    if (err) toastError(describeDbError(err));
    else if (wroteNoRows(updated)) toastError(t('errors.thatChangeWasNotSaved'));
  }
  async function removeGift(g: Gift_) {
    const { data: removed2, error: err } = await createClient().from('relationship_gift_ideas').delete().eq('id', g.id).select('id');
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(removed2)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    // Same as removeDate: the DELETE never arrives over realtime.
    setGifts((rows) => rows.filter((row) => row.id !== g.id));
    success(t('relationshipModule.removed'));
  }
  async function saveAiGift(idea: { title: string; reason: string; estimatedPrice: string | null }) {
    const cents = idea.estimatedPrice ? Math.round((Number(idea.estimatedPrice.replace(/[^0-9.]/g, '')) || 0) * 100) : null;
    const { error: err } = await createClient().from('relationship_gift_ideas').insert({
      family_id: familyId, created_by: userId, title: idea.title, reason: idea.reason || null,
      price_cents: cents && cents > 0 ? cents : null, for_name: partnerName === 'your partner' ? null : partnerName,
      source: 'ai', status: 'idea',
    });
    if (err) { toastError(describeDbError(err)); return; }
    success(t('relationshipModule.savedToGiftIdeas'));
  }
  async function addWishGift(w: Wish) {
    const { error: err } = await createClient().from('relationship_gift_ideas').insert({
      family_id: familyId, created_by: userId, title: w.title, url: w.url, for_name: partnerName === 'your partner' ? null : partnerName,
      price_cents: w.price != null ? Math.round(w.price * 100) : null, source: 'wishlist', wishlist_item_id: w.id, status: 'idea',
    });
    if (err) { toastError(describeDbError(err)); return; }
    success(t('modules.addedToGiftIdeas', { title: w.title }));
  }

  // ── Profile ──
  const [pForm, setPForm] = useState({ partnerName: '', partnerMemberId: '', interests: '', loveLanguages: '', budget: '', notes: '' });
  function openProfile() {
    setPForm({
      partnerName: profile?.partner_name ?? '', partnerMemberId: profile?.partner_member_id ?? '',
      interests: (profile?.interests ?? []).join(', '), loveLanguages: (profile?.love_languages ?? []).join(', '),
      budget: profile?.gift_budget_cents != null ? String(profile.gift_budget_cents / 100) : '', notes: profile?.notes ?? '',
    });
    setProfileModal(true);
  }
  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const fields = {
      partner_name: pForm.partnerName.trim() || null,
      partner_member_id: pForm.partnerMemberId || null,
      interests: pForm.interests.split(',').map((s) => s.trim()).filter(Boolean),
      love_languages: pForm.loveLanguages.split(',').map((s) => s.trim()).filter(Boolean),
      gift_budget_cents: pForm.budget ? Math.round(Number(pForm.budget) * 100) : null,
      notes: pForm.notes.trim() || null,
    };
    const sb = createClient();
    const { data: savedProfile, error: err } = profile
      ? await sb.from('relationship_profile').update(fields).eq('id', profile.id).select('id')
      : await sb.from('relationship_profile').insert({ ...fields, family_id: familyId, created_by: userId }).select('id');
    setSaving(false);
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(savedProfile)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    success(t('relationshipModule.preferencesSaved'));
    setProfileModal(false);
  }

  // ── AI ──
  async function runAi() {
    // The digest is built for the recipient the profile names; asked before
    // the profile has answered, it would be asked for nobody in particular.
    if (!recipientKnown) return;
    const request = digestScope.begin();
    // Also guard the existing finally cleanup against a newer request.
    function setAiLoading(loading: boolean) {
      if (digestScope.isCurrent(request)) setAiLoadingScope(loading ? digestScope : null);
    }
    setAiLoading(true);
    try {
      const res = await fetch('/api/ai/relationship', { method: 'POST', signal: request.signal });
      if (!digestScope.isCurrent(request)) return;
      const json = await res.json();
      if (!digestScope.isCurrent(request)) return;
      if (!res.ok) { toastError(json.error ?? 'Could not generate suggestions.'); return; }
      if (!digestScope.accepts(request, json.context)) {
        toastError(t('relationshipModule.householdOrPartnerContextChanged'));
        return;
      }
      setDigestResult({ scope: digestScope, request, digest: json.digest as RelationshipDigest });
    } catch {
      if (!digestScope.isCurrent(request)) return;
      toastError(t('relationshipModule.networkProblemPleaseTryAgain'));
    } finally {
      setAiLoading(false);
    }
  }

  if (dl) return <SkeletonList count={5} />;
  const readError = de || giftsError || profileError || wishesError;
  if (readError) return <ErrorState message={typeof readError === 'string' ? readError : t('relationshipModule.failedToLoad')} />;

  return (
    <div>
      <PageHeader
        title={t('relationship.relationshipHelper')}
        description={partnerName === 'your partner' ? t('relationship.headerDescription') : t('relationship.headerDescriptionWith', { name: partnerName })}
        action={
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={openProfile} className="gap-1.5"><SlidersHorizontal className="h-4 w-4" /> {t('relationship.preferences')}</Button>
            <Button onClick={() => runAi()} disabled={aiLoading || !recipientKnown} className="gap-1.5">
              {aiLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} {t('relationship.aiSuggestions')}
            </Button>
          </div>
        }
      />

      {/* AI digest */}
      {digest && recipientKnown && (
        <div className="mb-6 rounded-2xl border border-brand/30 bg-brand/5 p-5">
          <div className="flex items-start gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-text"><Sparkles className="h-5 w-5" /></div>
            <div className="flex-1">
              {digest.headline && <p className="font-semibold">{digest.headline}</p>}
              {digest.prompts.length > 0 && (
                <ul className="mt-2 space-y-1.5">
                  {digest.prompts.map((p, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm text-muted"><Heart className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />{p}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {digest.giftHistory && (
            <div className="mt-4 rounded-xl border border-border bg-surface/50 p-3">
              <p className="text-xs font-semibold">{t('relationship.recordedGiftHistory')}</p>
              <p className="mt-1 text-xs text-muted">{digest.giftHistory.summary}</p>
              {digest.giftHistory.records.length > 0 && (
                <details className="mt-2 text-xs text-muted">
                  <summary className="cursor-pointer text-brand-text">{t('relationship.viewRecordedOutcomes')}</summary>
                  <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto">
                    {digest.giftHistory.records.map((record) => (
                      <li key={record.id}>
                        <span className="font-medium text-fg">{record.title}</span>
                        {' - '}{record.status === 'given' ? 'Given' : 'Purchased'}
                        {record.for_name ? ` for ${record.for_name}` : ''}
                        {' - '}{record.matchedBy === 'member_id' ? 'recipient ID match' : 'recorded name match'}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2">{t('relationshipModule.duplicateChecksUseWishlistIds')}</p>
                </details>
              )}
            </div>
          )}
          {digest.giftIdeas.length > 0 && (
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {digest.giftIdeas.map((idea, i) => (
                <div key={i} className="flex items-start justify-between gap-3 rounded-xl border border-border bg-surface/50 p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{idea.title}{idea.estimatedPrice ? <span className="ml-1 text-xs text-muted">· {idea.estimatedPrice}</span> : null}</p>
                    {idea.reason && <p className="mt-0.5 text-xs text-muted">{idea.reason}</p>}
                  </div>
                  <button onClick={() => saveAiGift(idea)} className="shrink-0 rounded-lg bg-brand/10 px-2.5 py-1.5 text-xs font-semibold text-brand-text hover:bg-brand/20" aria-label={t('relationship.saveGiftIdea')}>
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Upcoming dates */}
      <section className="mb-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{t('relationship.upcoming')}</h2>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" onClick={() => openNewDate('date_night')} className="gap-1"><Wine className="h-3.5 w-3.5" /> {t('relationship.dateNight')}</Button>
            <Button size="sm" onClick={() => openNewDate('anniversary')} className="gap-1"><Plus className="h-3.5 w-3.5" /> {t('relationship.addDate')}</Button>
          </div>
        </div>
        {upcoming.length === 0 ? (
          <EmptyState icon={Heart} title={t('relationship.noDatesYet')}
            description={t('relationshipModule.addYourAnniversaryYourPartner')}
            action={<Button onClick={() => openNewDate('anniversary')} className="gap-1.5"><Plus className="h-4 w-4" /> {t('relationship.addYourFirstDate')}</Button>} />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {upcoming.map((u) => {
              const meta = KIND_META[u.kind];
              const Icon = meta.icon;
              const ms = milestoneLabel(u);
              const due = u.days <= u.reminderDaysBefore;
              const raw = (dates ?? []).find((d) => d.id === u.id)!;
              return (
                <div key={u.id} className={cn('flex flex-col rounded-2xl border bg-surface/50 p-4', due ? 'border-brand/40' : 'border-border')}>
                  <div className="flex items-start justify-between gap-2">
                    <span className={cn('inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wide', meta.cls)}>
                      <Icon className="h-3 w-3" /> {t(meta.labelKey)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button onClick={() => toggleCalendar(raw)} aria-label={raw.calendar_event_id ? t('uiText.removeFromCalendar') : t('uiText.addToCalendar')}
                        className={cn('rounded p-1 hover:bg-elevated', raw.calendar_event_id ? 'text-emerald-300' : 'text-muted hover:text-fg')}>
                        {raw.calendar_event_id ? <CalendarCheck className="h-3.5 w-3.5" /> : <CalendarPlus className="h-3.5 w-3.5" />}
                      </button>
                      <button onClick={() => openEditDate(raw)} aria-label={t('relationship.edit')} className="rounded p-1 text-muted hover:bg-elevated hover:text-fg"><Pencil className="h-3.5 w-3.5" /></button>
                      <button onClick={() => removeDate(raw)} aria-label={t('relationship.remove')} className="rounded p-1 text-muted hover:bg-elevated hover:text-rose-400"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                  <p className="mt-2 font-semibold">{u.title}</p>
                  <p className="text-sm text-muted">{fmtDate(raw.event_date)}{ms ? ` · ${ms}` : ''}</p>
                  {raw.location && <p className="mt-0.5 flex items-center gap-1 text-xs text-muted"><MapPin className="h-3 w-3" />{raw.location}</p>}
                  <div className="mt-3 flex items-center gap-1.5">
                    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold', due ? 'bg-brand/15 text-brand-text' : 'bg-elevated text-muted')}>
                      {due && <Bell className="h-3 w-3" />} {formatCountdown(u.days)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Gift ideas */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{t('relationship.giftIdeas')}</h2>
          <div className="flex flex-wrap gap-1.5">
            {recipientKnown && profile?.partner_member_id && wishSuggestions.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => setWishModal(true)} className="gap-1"><Gift className="h-3.5 w-3.5" /> {t('relationship.fromWishlist')}</Button>
            )}
            <Button size="sm" onClick={openNewGift} className="gap-1"><Plus className="h-3.5 w-3.5" /> {t('relationship.addIdea')}</Button>
          </div>
        </div>
        {!recipientKnown ? (
          <SkeletonList count={3} />
        ) : readableGifts.length === 0 ? (
          <EmptyState icon={Gift} title={t('relationship.noGiftIdeasYet')}
            description={profile?.partner_member_id ? t('relationship.ideasHintWithPartner', { name: partnerName }) : t('relationship.ideasHint')}
            action={<Button onClick={openNewGift} className="gap-1.5"><Plus className="h-4 w-4" /> {t('relationship.addAGiftIdea')}</Button>} />
        ) : (
          <>
            {/* Shopping summary + status filter */}
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="text-sm text-muted">
                <span className="font-semibold text-fg">{giftSummary.open}</span> {t('relationship.toBuy')}
                {/* The whole phrase is the catalogue's, so a language that puts the
                    amount after its words can; split on the placeholder so the
                    amount keeps its emphasis wherever the translation puts it. */}
                {giftSummary.openCents > 0 && <> · {t('relationship.amountToGo').split(/(\{amount\})/).map((part, i) => (part === '{amount}'
                  ? <span key={i} className="font-semibold text-fg">{money(giftSummary.openCents)}</span>
                  : <Fragment key={i}>{part}</Fragment>))}</>}
                {giftSummary.done > 0 && <> · {giftSummary.done} done</>}
              </p>
              <div className="flex flex-wrap gap-1 sm:ml-auto">
                {(['all', ...GIFT_STATUS.map((s) => s.value)] as const).map((f) => (
                  <button key={f} onClick={() => setGiftFilter(f)}
                    className={cn('rounded-full border px-2.5 py-1 text-xs font-medium transition',
                      giftFilter === f ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:text-fg')}>
                    {f === 'all' ? t('relationshipModule.giftStatus.all') : t(GIFT_STATUS.find((s) => s.value === f)?.labelKey ?? f)}
                  </button>
                ))}
              </div>
            </div>
            {visibleGifts.length === 0 ? (
              <p className="rounded-xl border border-border bg-surface/30 px-4 py-6 text-center text-sm text-muted">{t('relationship.noGiftsInThisStatus')}</p>
            ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visibleGifts.map((g) => (
              <div key={g.id} className="flex flex-col rounded-2xl border border-border bg-surface/50 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand-text"><Gift className="h-5 w-5" /></div>
                  <div className="flex items-center gap-1">
                    {g.source === 'ai' && <span className="rounded bg-brand/10 px-1.5 py-0.5 text-[10px] text-brand-text">AI</span>}
                    {g.source === 'wishlist' && <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">{t('relationship.wishlist')}</span>}
                    <button onClick={() => openEditGift(g)} aria-label={t('relationship.edit')} className="rounded p-1 text-muted hover:bg-elevated hover:text-fg"><Pencil className="h-3.5 w-3.5" /></button>
                    <button onClick={() => removeGift(g)} aria-label={t('relationship.remove')} className="rounded p-1 text-muted hover:bg-elevated hover:text-rose-400"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                </div>
                <p className="mt-2 font-semibold">{g.title}</p>
                {g.reason && <p className="mt-0.5 text-sm text-muted">{g.reason}</p>}
                {(g.for_name || g.occasion) && <p className="mt-0.5 text-xs text-muted">{g.for_name ? `For ${g.for_name}` : ''}{g.for_name && g.occasion ? ' · ' : ''}{g.occasion ?? ''}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  {/* No dollar-sign icon: the formatted amount carries the symbol,
                      where the reader's locale puts it. */}
                  {g.price_cents != null && <span className="inline-flex items-center gap-0.5">{money(g.price_cents)}</span>}
                  {g.url && <a href={safeWebLink(g.url) ?? undefined} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand-text hover:underline"><ExternalLink className="h-3.5 w-3.5" /> {t('relationship.view')}</a>}
                </div>
                <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
                  {g.status === 'purchased' || g.status === 'given'
                    ? <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-300"><Check className="h-3.5 w-3.5" />{t(GIFT_STATUS.find((s) => s.value === g.status)?.labelKey ?? g.status)}</span>
                    : <ShoppingBag className="h-3.5 w-3.5 text-muted" />}
                  <Select aria-label={t('relationship.giftStatus')} value={g.status} onChange={(e) => setGiftStatus(g, e.target.value as RelationshipGiftStatus)} className="ml-auto h-7 w-auto text-xs">
                    {GIFT_STATUS.map((s) => <option key={s.value} value={s.value}>{t(s.labelKey)}</option>)}
                  </Select>
                </div>
              </div>
            ))}
            </div>
            )}
          </>
        )}
      </section>

      {/* Date modal */}
      <Modal open={dateModal} onClose={() => setDateModal(false)} title={dateForm.id ? t('dialogTitle.editDate') : t('dialogTitle.addADate')}>
        <form onSubmit={saveDate} className="space-y-4">
          <Field label={t('relationship.type')}>
            {(id) => (
              <Select id={id} value={dateForm.kind} onChange={(e) => {
                const kind = e.target.value as RelationshipDateKind;
                setDateForm((f) => ({ ...f, kind, recursAnnually: RECURRING_KINDS.includes(kind) }));
              }}>
                {(Object.keys(KIND_META) as RelationshipDateKind[]).map((k) => <option key={k} value={k}>{t(KIND_META[k].labelKey)}</option>)}
              </Select>
            )}
          </Field>
          <Field label={t('relationship.title')} required>
            {(id) => <Input id={id} value={dateForm.title} onChange={(e) => setDateForm((f) => ({ ...f, title: e.target.value }))} placeholder={t('relationship.eGOurAnniversary')} autoFocus />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('relationship.date')} required>
              {(id) => <Input id={id} type="date" value={dateForm.eventDate} onChange={(e) => setDateForm((f) => ({ ...f, eventDate: e.target.value }))} />}
            </Field>
            <Field label={t('relationship.remindMeDaysBefore')}>
              {(id) => <Input id={id} type="number" min={0} max={365} value={dateForm.reminderDaysBefore} onChange={(e) => setDateForm((f) => ({ ...f, reminderDaysBefore: e.target.value }))} />}
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={dateForm.recursAnnually} onChange={(e) => setDateForm((f) => ({ ...f, recursAnnually: e.target.checked }))} className="h-4 w-4 rounded border-border" />
            {t('relationship.repeatsEveryYear')}
          </label>
          {dateForm.kind === 'date_night' && (
            <Field label={t('relationship.where')}>
              {(id) => <Input id={id} value={dateForm.location} onChange={(e) => setDateForm((f) => ({ ...f, location: e.target.value }))} placeholder={t('relationship.restaurantMovie')} />}
            </Field>
          )}
          <Field label={t('relationship.whoItsAboutOptional')}>
            {(id) => (
              <Select id={id} value={dateForm.memberId} onChange={(e) => setDateForm((f) => ({ ...f, memberId: e.target.value }))}>
                <option value="">—</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
              </Select>
            )}
          </Field>
          <Field label={t('relationship.notes')}>
            {(id) => <Textarea id={id} value={dateForm.notes} onChange={(e) => setDateForm((f) => ({ ...f, notes: e.target.value }))} placeholder={t('relationship.ideasReservationsAnythingToRemember')} />}
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDateModal(false)}>{t('relationship.cancel')}</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : dateForm.id ? 'Save changes' : 'Add date'}</Button>
          </div>
        </form>
      </Modal>

      {/* Gift modal */}
      <Modal open={giftModal} onClose={() => setGiftModal(false)} title={giftForm.id ? t('dialogTitle.editGiftIdea') : t('dialogTitle.addAGiftIdea')}>
        <form onSubmit={saveGift} className="space-y-4">
          <Field label={t('relationship.gift')} required>
            {(id) => <Input id={id} value={giftForm.title} onChange={(e) => setGiftForm((f) => ({ ...f, title: e.target.value }))} placeholder={t('relationship.eGWeekendCabinGetaway')} autoFocus />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('relationship.link')}>
              {(id) => <Input id={id} type="url" value={giftForm.url} onChange={(e) => setGiftForm((f) => ({ ...f, url: e.target.value }))} placeholder="https://…" />}
            </Field>
            <Field label={t('relationship.approxPrice')}>
              {(id) => <Input id={id} type="number" inputMode="decimal" min={0} step="0.01" value={giftForm.price} onChange={(e) => setGiftForm((f) => ({ ...f, price: e.target.value }))} placeholder="0.00" />}
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="For">
              {(id) => <Input id={id} value={giftForm.forName} onChange={(e) => setGiftForm((f) => ({ ...f, forName: e.target.value }))} placeholder={t('relationship.partnersName')} />}
            </Field>
            <Field label={t('relationship.occasion')}>
              {(id) => <Input id={id} value={giftForm.occasion} onChange={(e) => setGiftForm((f) => ({ ...f, occasion: e.target.value }))} placeholder={t('relationship.anniversaryBirthday')} />}
            </Field>
          </div>
          <Field label={t('relationship.notes')}>
            {(id) => <Textarea id={id} value={giftForm.reason} onChange={(e) => setGiftForm((f) => ({ ...f, reason: e.target.value }))} placeholder={t('relationship.whyItsAGreatFit')} />}
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setGiftModal(false)}>{t('relationship.cancel')}</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : giftForm.id ? 'Save changes' : 'Save idea'}</Button>
          </div>
        </form>
      </Modal>

      {/* Preferences modal */}
      <Modal open={profileModal} onClose={() => setProfileModal(false)} title={t('relationship.partnerPreferences')}>
        <form onSubmit={saveProfile} className="space-y-4">
          <p className="text-sm text-muted">{t('relationship.theseHelpTheAiSuggestThoughtful')}</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('relationship.partnersName')}>
              {(id) => <Input id={id} value={pForm.partnerName} onChange={(e) => setPForm((f) => ({ ...f, partnerName: e.target.value }))} placeholder={t('relationship.eGSam')} />}
            </Field>
            <Field label={t('relationship.linkToMember')}>
              {(id) => (
                <Select id={id} value={pForm.partnerMemberId} onChange={(e) => setPForm((f) => ({ ...f, partnerMemberId: e.target.value }))}>
                  <option value="">—</option>
                  {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <Field label={t('relationship.interestsCommaSeparated')}>
            {(id) => <Input id={id} value={pForm.interests} onChange={(e) => setPForm((f) => ({ ...f, interests: e.target.value }))} placeholder={t('relationship.hikingCoffeeVinylRecords')} />}
          </Field>
          <Field label={t('relationship.loveLanguagesCommaSeparated')}>
            {(id) => <Input id={id} value={pForm.loveLanguages} onChange={(e) => setPForm((f) => ({ ...f, loveLanguages: e.target.value }))} placeholder={t('relationship.qualityTimeGiftsActsOfService')} />}
          </Field>
          <Field label={t('relationship.typicalGiftBudget')}>
            {(id) => <Input id={id} type="number" min={0} step="1" value={pForm.budget} onChange={(e) => setPForm((f) => ({ ...f, budget: e.target.value }))} placeholder="100" />}
          </Field>
          <Field label={t('relationship.notes')}>
            {(id) => <Textarea id={id} value={pForm.notes} onChange={(e) => setPForm((f) => ({ ...f, notes: e.target.value }))} placeholder={t('relationship.sizesAllergiesWhatToAvoid')} />}
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setProfileModal(false)}>{t('relationship.cancel')}</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save preferences'}</Button>
          </div>
        </form>
      </Modal>

      {/* From-wishlist modal */}
      <Modal open={wishModal && recipientKnown} onClose={() => setWishModal(false)} title={partnerName === 'your partner' ? t('relationship.addFromYourPartnersWishlist') : t('relationship.addFromWishlistOf', { name: partnerName })}>
        <div className="space-y-2">
          {wishSuggestions.length === 0
            ? <p className="text-sm text-muted">{t('relationship.noAvailableWishlistItemsToAdd')}</p>
            : wishSuggestions.map((c) => {
                const w = partnerWishes.find((x) => x.id === c.wishlistItemId)!;
                const already = readableGifts.some((g) => g.wishlist_item_id === c.wishlistItemId);
                return (
                  <div key={c.wishlistItemId} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface/50 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{c.title}</p>
                      <p className="text-xs text-muted">{c.priceCents != null ? money(c.priceCents) : t('relationship.noPrice')} · {c.priority} priority</p>
                    </div>
                    <Button size="sm" variant={already ? 'outline' : 'primary'} disabled={already} onClick={() => addWishGift(w)} className="shrink-0 gap-1">
                      {already ? <><Check className="h-3.5 w-3.5" /> {t('relationship.added')}</> : <><Plus className="h-3.5 w-3.5" /> Add</>}
                    </Button>
                  </div>
                );
              })}
        </div>
      </Modal>
    </div>
  );
}
