'use server';

// Find a school's calendars from its website, then subscribe to the ones the
// parent picks. The lookup reads one public page and the calendar links on it
// (lib/school/calendar-finder.ts); the subscription is the family's ordinary
// calendar feed (addCalendarFeed), so a school calendar syncs, refreshes
// nightly and can be removed exactly like any other subscribed calendar.
import { z } from 'zod';
import { isManager } from '@/lib/constants/roles';
import { getTranslations } from '@/lib/i18n/server';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { addCalendarFeed } from '@/app/(app)/dashboard/sync/feeds/actions';
import { findSchoolCalendars, gateSchoolCalendarLookup, type FoundSchoolCalendar } from '@/lib/school/calendar-finder';
import { MAX_CALENDAR_CANDIDATES, normalizeSchoolPageUrl, subscribableCalendarUrl } from '@/lib/school/find-calendar-links';

export type FindSchoolCalendarsResult =
  | { ok: true; status: 'found'; pageUrl: string | null; calendars: FoundSchoolCalendar[] }
  | { ok: true; status: 'none'; pageUrl: string | null }
  | { ok: false; error: string; code: 'denied' | 'rate_limited' | 'invalid_url' | 'unreachable' };

const findInput = z.object({ url: z.string().trim().min(1).max(2048) });

/** Reads the school's page (or the pasted link) and lists the calendars it offers. Writes nothing. */
export async function findSchoolCalendarsAction(input: { url: string }): Promise<FindSchoolCalendarsResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return { ok: false, error: t('schoolCalendars.parentsOnly'), code: 'denied' };
  const parsed = findInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: t('schoolCalendars.invalidUrl'), code: 'invalid_url' };

  const supabase = await createServer();
  const gate = await gateSchoolCalendarLookup(supabase, ctx.active.familyId, ctx.user.id, ctx.active.role);
  if (gate === 'denied') return { ok: false, error: t('schoolCalendars.parentsOnly'), code: 'denied' };
  if (gate === 'rate_limited') return { ok: false, error: t('schoolCalendars.tooManyLookups'), code: 'rate_limited' };

  const result = await findSchoolCalendars(parsed.data.url);
  switch (result.status) {
    case 'found': return { ok: true, status: 'found', pageUrl: result.pageUrl, calendars: result.calendars };
    case 'none': return { ok: true, status: 'none', pageUrl: result.pageUrl };
    case 'invalid_url': return { ok: false, error: t('schoolCalendars.invalidUrl'), code: 'invalid_url' };
    default: return { ok: false, error: t('schoolCalendars.unreachable'), code: 'unreachable' };
  }
}

export type SubscribeSchoolCalendarsResult =
  | { ok: true; added: Array<{ name: string; imported: number | null; already: boolean }>; failed: Array<{ name: string; error: string }> }
  | { ok: false; error: string };

const subscribeInput = z.object({
  calendars: z.array(z.object({ url: z.string().trim().min(1).max(2048), name: z.string().trim().max(80) })).min(1).max(MAX_CALENDAR_CANDIDATES),
  memberIds: z.array(z.string().uuid()).max(20).default([]),
});

/**
 * Subscribes the family to the calendars the parent ticked.
 *
 * Feeds have no member column (calendar_feeds, 0045), so "which child is this
 * for" cannot be stored as a link. It is put where the family sees it instead:
 * the children's names are added to the subscription's name, and the
 * subscription stays the family's.
 */
export async function subscribeSchoolCalendarsAction(input: { calendars: Array<{ url: string; name: string }>; memberIds?: string[] }): Promise<SubscribeSchoolCalendarsResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return { ok: false, error: t('schoolCalendars.parentsOnly') };
  const parsed = subscribeInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: t('schoolCalendars.pickOne') };

  // The address is shape-checked here (http(s), no credentials, no obviously
  // private host); addCalendarFeed fetches it through the shared public-fetch
  // guard and keeps it only if it answers as a calendar, exactly as it does for
  // a link pasted on the sync page.
  const picked: Array<{ name: string; url: string }> = [];
  for (const c of parsed.data.calendars) {
    const url = subscribableCalendarUrl(c.url)?.url ?? normalizeSchoolPageUrl(c.url);
    if (!url) return { ok: false, error: t('schoolCalendars.invalidUrl') };
    picked.push({ name: c.name, url });
  }

  let forWhom = '';
  if (parsed.data.memberIds.length) {
    const supabase = await createServer();
    const { data, error } = await supabase
      .from('family_members')
      .select('id, display_name')
      .eq('family_id', ctx.active.familyId)
      .in('id', parsed.data.memberIds);
    if (error) return { ok: false, error: t('schoolCalendars.couldNotReadChildren') };
    const names = (data ?? []).map((m) => (m.display_name ?? '').trim()).filter(Boolean);
    if (names.length !== parsed.data.memberIds.length) return { ok: false, error: t('schoolCalendars.couldNotReadChildren') };
    forWhom = names.join(', ');
  }

  const added: Array<{ name: string; imported: number | null; already: boolean }> = [];
  const failed: Array<{ name: string; error: string }> = [];
  // One at a time: each add syncs its feed once, and a school's calendars are
  // often on the same host — no reason to hit it several times at once.
  for (const calendar of picked) {
    const base = calendar.name || t('schoolCalendars.defaultName');
    const name = (forWhom ? t('schoolCalendars.nameForChildren', { name: base, children: forWhom }) : base).slice(0, 120);
    const res = await addCalendarFeed({ name, url: calendar.url, color: 'violet' });
    if (res.ok) added.push({ name: res.alreadySubscribedAs ?? name, imported: res.imported ?? null, already: res.alreadySubscribedAs != null });
    else failed.push({ name, error: res.error });
  }
  return { ok: true, added, failed };
}
