'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, X, HelpCircle, MapPin, Clock, CalendarDays, Pencil, Trash2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { describeDbError } from '@/lib/supabase/errors';
import { settle, describeReadError } from '@/lib/supabase/settle';
import { deleteCalendarEventAction } from '@/app/(app)/dashboard/calendar/actions';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Modal } from '@/components/ui/modal';
import { AiInsight } from '@/components/ai/ai-insight';
import { EventScheduleInsights } from '@/components/calendar/event-detail';
import { EventComments } from '@/components/calendar/event-comments';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import { formatEventRange } from '@/lib/calendar/event-range';
import type { CalendarDisplayOccurrence } from '@/lib/calendar/display-occurrences';

type Event = Tables<'calendar_events'>;
type Member = Tables<'family_members'>;
type Rsvp = Tables<'event_rsvps'>;

const OPTIONS: { value: 'accepted' | 'declined' | 'maybe'; label: string; icon: typeof Check; cls: string }[] = [
  { value: 'accepted', label: 'Going', icon: Check, cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
  { value: 'maybe', label: 'Maybe', icon: HelpCircle, cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
  { value: 'declined', label: "Can't", icon: X, cls: 'bg-rose-500/15 text-rose-300 border-rose-500/40' },
];


type EventDetailProps = {
  event: Event; members: Member[]; selfMemberId: string | null; familyId: string; onClose: () => void;
  onEdit?: (event: Event) => void; onDeleted?: () => void;
};

/** Source occurrences have no database event ID. Keep their detail subtree
 * separate so native RSVP/edit/delete/insight hooks cannot mount by mistake. */
export function CalendarOccurrenceDetailModal({ occurrence, ...props }: Omit<EventDetailProps, 'event'> & { occurrence: CalendarDisplayOccurrence }) {
  return occurrence.kind === 'native'
    ? <EventDetailModal {...props} event={occurrence.event} />
    : <SourceOccurrenceDetail occurrence={occurrence} onClose={props.onClose} />;
}

function SourceOccurrenceDetail({ occurrence, onClose }: { occurrence: CalendarDisplayOccurrence; onClose: () => void }) {
  const format = useFormat();
  const t = useTranslations();
  return <Modal open onClose={onClose} title={occurrence.title ?? '—'}>
    <div className="space-y-4">
      <div className="space-y-1.5 text-sm text-muted">
        <p className="flex items-center gap-2"><CalendarDays className="h-4 w-4" />{formatEventRange(occurrence, format, t('calendar.allDay'))}</p>
        {occurrence.location && <p className="flex items-center gap-2"><MapPin className="h-4 w-4" />{occurrence.location}</p>}
      </div>
      {occurrence.description && <p className="whitespace-pre-wrap text-sm text-fg/90">{occurrence.description}</p>}
    </div>
  </Modal>;
}

export function EventDetailModal(props: EventDetailProps) {
  // Imported rows belong to their source. Keep the native subtree unmounted:
  // its RSVP, edit, delete and insight actions all require a native event ID.
  return props.event.feed_id != null || props.event.external_uid != null
    ? <ImportedEventDetail event={props.event} onClose={props.onClose} />
    : <NativeEventDetailModal {...props} />;
}

function ImportedEventDetail({ event, onClose }: Pick<EventDetailProps, 'event' | 'onClose'>) {
  const format = useFormat();
  const t = useTranslations();
  return (
    <Modal open onClose={onClose} title={event.title}>
      <div className="space-y-4">
        <div className="space-y-1.5 text-sm text-muted">
          <p className="flex items-center gap-2"><CalendarDays className="h-4 w-4" />{formatEventRange(event, format, t('calendar.allDay'))}</p>
          {event.location && <p className="flex items-center gap-2"><MapPin className="h-4 w-4" />{event.location}</p>}
        </div>
        {event.description && <p className="whitespace-pre-wrap text-sm text-fg/90">{event.description}</p>}
      </div>
    </Modal>
  );
}

function NativeEventDetailModal({ event, members, selfMemberId, familyId, onClose, onEdit, onDeleted }: EventDetailProps) {
  const format = useFormat();
  const t = useTranslations();
  // A timed event in the FAMILY's zone (TIME-003), through the shared
  // formatter; an all-day event on its own date (lib/calendar/event-range.ts).
  const fmtRange = (e: Event) => formatEventRange(e, format, t('calendar.allDay'));
  const askConfirm = useConfirm();
  const { error: toastError } = useToast();
  const [rsvps, setRsvps] = useState<Rsvp[]>([]);
  const [rsvpError, setRsvpError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function deleteEvent() {
    if (deleting) return;
    // For a recurring event this removes the SERIES, and the question says so.
    const question = event.recurrence !== 'none' ? t('eventDetailModal.deleteSeriesQ') : t('eventDetailModal.deleteEventQ');
    if (!(await askConfirm({ title: question, body: t('confirm.cannotBeUndone') }))) return;
    setDeleting(true);
    try {
      // Through the service, which filters `family_id` as well as `id`. The
      // client delete filtered on `id` alone and left tenancy entirely to RLS —
      // one policy between a mistyped id and another household's event.
      const result = await deleteCalendarEventAction(event.id);
      if (!result.ok) { toastError(result.error); return; }
      onDeleted?.();
    } catch (err) {
      toastError(describeDbError(err));
    } finally {
      setDeleting(false);
    }
  }
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  useEffect(() => {
    const supabase = createClient();
    let active = true;
    void (async () => {
      // A dropped error here rendered "No RSVPs yet — be the first!" over a
      // read that never came back, so a family saw nobody had replied when
      // people had. `settle` also covers the transport rejection the bare
      // `.then()` left unhandled.
      const { data, error } = await settle(supabase.from('event_rsvps').select('*').eq('event_id', event.id));
      if (!active) return;
      if (error) { console.error('[event-detail] RSVP read failed', error); setRsvpError(describeReadError(error)); return; }
      setRsvpError(null);
      setRsvps(data ?? []);
    })();
    return () => { active = false; };
  }, [event.id]);

  const mine = rsvps.find((r) => r.member_id === selfMemberId)?.status ?? null;
  const grouped = useMemo(() => {
    const g: Record<string, Rsvp[]> = { accepted: [], maybe: [], declined: [] };
    for (const r of rsvps) (g[r.status] ??= []).push(r);
    return g;
  }, [rsvps]);

  async function respond(status: 'accepted' | 'declined' | 'maybe') {
    if (!selfMemberId || saving) return;
    setSaving(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.from('event_rsvps')
        .upsert({ event_id: event.id, family_id: familyId, member_id: selfMemberId, status }, { onConflict: 'event_id,member_id' })
        .select('*');
      if (error) { toastError(describeDbError(error)); return; }
      // Merge the saved row back into local state.
      setRsvps((prev) => {
        const others = prev.filter((r) => r.member_id !== selfMemberId);
        return data && data[0] ? [...others, data[0]] : others;
      });
    } catch (err) {
      toastError(describeDbError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={event.title}>
      <div className="space-y-4">
        <div className="space-y-1.5 text-sm text-muted">
          <p className="flex items-center gap-2"><CalendarDays className="h-4 w-4" />{fmtRange(event)}</p>
          {event.location && <p className="flex items-center gap-2"><MapPin className="h-4 w-4" />{event.location}</p>}
          {event.assignee_id && memberById.get(event.assignee_id) && (
            <p className="flex items-center gap-2"><Clock className="h-4 w-4" />Owner: {memberById.get(event.assignee_id)!.display_name}</p>
          )}
        </div>
        {event.description && <p className="whitespace-pre-wrap text-sm text-fg/90">{event.description}</p>}

        {/* M8: the composed schedule model for this event — leave-by, driver,
            car, dinner and care constraints — read live, fail-closed. All-day
            rows carry no time to reason about, so they get no check. */}
        {!event.all_day && <EventScheduleInsights eventId={event.id} occurrenceStartsAt={event.starts_at} />}

        <AiInsight kind="event" params={{ eventId: event.id }} variant="outline" className="w-full" label={t('eventDetailModal.aiPrepChecklist')} />

        {/* One RSVP per member per event row (0047's unique key), and a series
            is one row: an answer here, and the list below, is for every week. */}
        {event.recurrence && event.recurrence !== 'none' && (
          <p className="text-xs text-muted">{t('eventDetailModal.rsvpAppliesToEverySeriesOccurrence')}</p>
        )}
        {selfMemberId && (
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{t('eventDetailModal.yourRsvp')}</p>
            <div className="grid grid-cols-3 gap-2">
              {OPTIONS.map((o) => (
                <button
                  key={o.value}
                  onClick={() => respond(o.value)}
                  disabled={saving}
                  className={cn('flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-semibold transition disabled:opacity-60',
                    mine === o.value ? o.cls : 'border-border text-muted hover:bg-elevated')}
                >
                  <o.icon className="h-4 w-4" /> {o.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2">
          {OPTIONS.map((o) => {
            const list = grouped[o.value] ?? [];
            if (list.length === 0) return null;
            return (
              <div key={o.value} className="flex items-center gap-2">
                <span className="w-16 shrink-0 text-xs text-muted">{o.label} ({list.length})</span>
                <div className="flex flex-wrap gap-1.5">
                  {list.map((r) => {
                    const m = memberById.get(r.member_id);
                    return m ? <Avatar key={r.id} name={m.display_name} color={m.color} size={26} /> : null;
                  })}
                </div>
              </div>
            );
          })}
          {rsvpError
            ? <p role="alert" title={rsvpError} className="text-sm text-danger">{t('eventDetailModal.couldNotLoadRsvps')}</p>
            : rsvps.length === 0 && <p className="text-sm text-muted">{t('eventDetailModal.noRsvpsYetBeTheFirst')}</p>}
        </div>

        {/* What the family says about this event ("I'll drive"). A series is one
            row, so like the RSVPs above, a comment is on every week. */}
        <EventComments eventId={event.id} askConfirm={askConfirm} />

        {/* Edit / delete — any family member (family-scoped RLS governs). Delete
            asks first through the shared confirm; for a recurring event it removes the SERIES. */}
        {(onEdit || onDeleted) && (
          <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
            {onDeleted && (
              <button type="button" onClick={() => void deleteEvent()} disabled={deleting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-muted transition hover:border-danger/50 hover:text-danger disabled:opacity-60">
                <Trash2 className="h-3.5 w-3.5" /> {t('eventDetailModal.delete')}
              </button>
            )}
            {onEdit && (
              <button type="button" onClick={() => onEdit(event)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold transition hover:bg-elevated">
                <Pencil className="h-3.5 w-3.5" /> {t('eventDetailModal.edit')}
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
