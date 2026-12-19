'use client';

// One event this family hosts, from the draft to the party: send the date
// poll, see which times work for how many families, lock a time, follow the
// RSVPs, the potluck and the carpools, or cancel. A parent or adult acts; the
// rest of the family can look. Gift claims never show here: they are a surprise.

import { useState } from 'react';
import { CalendarCheck, Car, Gift, Send, Sparkles, Users, UtensilsCrossed, XCircle } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import { useConfirm } from '@/components/ui/confirm';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Textarea } from '@/components/ui/input';
import {
  cancelSharedEventAction, hostEventStepAction, lockTimeAction, type HostedEventView, type KinViewer,
} from '@/lib/family-os/kin/actions';
import { HOSTED_STATE, RSVP_ANSWER, SLOT_ANSWER, usePeopleText, useSlotText } from './labels';
import { useKinStep } from './use-kin-step';

export function HostEvent({ event, viewer }: { event: HostedEventView; viewer: KinViewer }) {
  const t = useTranslations();
  const { fmtDateTime } = useFormat();
  const confirm = useConfirm();
  const slotText = useSlotText();
  const peopleText = usePeopleText();
  const { pending, run } = useKinStep();
  const [cancelNote, setCancelNote] = useState('');
  const can = viewer.isManager && !pending;
  const open = event.state !== 'cancelled' && event.state !== 'done';
  const polling = event.state === 'polling' || event.state === 'awaiting_lock';

  const lock = async (index: number) => {
    const slot = event.candidates[index];
    if (!(await confirm({
      title: t('linkedFamilies.lockTitle', { time: slotText(slot) }), body: t('linkedFamilies.lockBody'),
      confirmLabel: t('linkedFamilies.lockTime'), destructive: false,
    }))) return;
    run(() => lockTimeAction(event.id, index), { success: t('linkedFamilies.locked') });
  };
  const cancel = async () => {
    if (!(await confirm({ title: t('linkedFamilies.cancelEventTitle', { title: event.title }), body: t('linkedFamilies.cancelEventBody'), confirmLabel: t('linkedFamilies.cancelEvent') }))) return;
    run(() => cancelSharedEventAction(event.id, cancelNote.trim()), { success: t('linkedFamilies.eventCancelled') });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={HOSTED_STATE[event.state].tone}>{t(HOSTED_STATE[event.state].key)}</Badge>
        {event.chosen && <span className="text-sm font-medium">{slotText(event.chosen)}</span>}
        {event.state === 'polling' && <span className="text-xs text-muted">{t('linkedFamilies.answersDue', { when: fmtDateTime(event.answerBy) })}</span>}
        {event.state === 'invited' && event.rsvpBy && <span className="text-xs text-muted">{t('linkedFamilies.rsvpDue', { when: fmtDateTime(event.rsvpBy) })}</span>}
      </div>
      {event.note && <p className="whitespace-pre-line rounded-xl border border-border p-3 text-sm">{event.note}</p>}
      {!viewer.isManager && <p className="text-sm text-muted">{t('linkedFamilies.hostReadOnly')}</p>}

      {(event.state === 'draft' || polling) && (
        <Card>
          <CardHeader><CardTitle>{t('linkedFamilies.timesTitle')}</CardTitle><CalendarCheck className="h-5 w-5 text-muted" aria-hidden /></CardHeader>
          <ul className="space-y-2">
            {event.candidates.map((c, i) => (
              <li key={c.startsAt} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {slotText(c)}
                    {event.recommended === i && <Badge tone="brand" className="ml-2"><Sparkles className="h-3 w-3" aria-hidden /> {t('linkedFamilies.recommended')}</Badge>}
                  </p>
                  {polling && (
                    <p className="text-xs text-muted">{t('linkedFamilies.slotTally', { works: c.works, no: c.doesNotWork, open: c.noAnswer })}</p>
                  )}
                </div>
                {polling && viewer.isManager && (
                  <Button type="button" size="sm" variant={event.recommended === i ? 'primary' : 'outline'} disabled={!can} onClick={() => lock(i)}>
                    {t('linkedFamilies.lockTime')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {event.state === 'draft' && viewer.isManager && (
            <div className="mt-4 space-y-2">
              <p className="text-sm text-muted">{t('linkedFamilies.sendPollHint', { families: event.guests.map((g) => g.label).join(', ') })}</p>
              <Button type="button" loading={pending} onClick={() => run(() => hostEventStepAction(event.id, 'send_poll'), { success: t('linkedFamilies.pollSent') })}>
                <Send className="h-4 w-4" aria-hidden /> {t('linkedFamilies.sendPoll')}
              </Button>
            </div>
          )}
          {event.state === 'polling' && viewer.isManager && (
            <div className="mt-4">
              <Button type="button" variant="outline" size="sm" disabled={!can} onClick={() => run(() => hostEventStepAction(event.id, 'close_poll'), { success: t('linkedFamilies.pollClosed') })}>
                {t('linkedFamilies.closePoll')}
              </Button>
              <p className="mt-1 text-xs text-muted">{t('linkedFamilies.closePollHint')}</p>
            </div>
          )}
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>{t('linkedFamilies.familiesTitle')}</CardTitle><Users className="h-5 w-5 text-muted" aria-hidden /></CardHeader>
        <ul className="divide-y divide-border">
          {event.guests.map((g) => (
            <li key={g.key} className="space-y-1 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">{g.label}</p>
                {g.rsvp
                  ? <Badge tone={g.rsvp.answer === 'yes' ? 'success' : g.rsvp.answer === 'no' ? 'danger' : 'warning'}>{t(RSVP_ANSWER[g.rsvp.answer])}</Badge>
                  : event.state === 'invited'
                    ? <Badge>{t('linkedFamilies.noRsvpYet')}</Badge>
                    : polling && <Badge tone={g.pollAnswers ? 'success' : 'neutral'}>{g.pollAnswers ? t('linkedFamilies.answered') : t('linkedFamilies.waitingForAnswer')}</Badge>}
              </div>
              {polling && g.pollAnswers && (
                <p className="text-xs text-muted">
                  {g.pollAnswers.map((a, i) => t('linkedFamilies.answerForSlot', { n: i + 1, answer: t(SLOT_ANSWER[a]) })).join(' · ')}
                </p>
              )}
              {g.rsvp && g.rsvp.answer !== 'no' && <p className="text-sm">{peopleText(g.rsvp)}</p>}
              {g.rsvp?.note && <p className="text-sm text-muted">{t('linkedFamilies.theirNote', { note: g.rsvp.note })}</p>}
            </li>
          ))}
        </ul>
      </Card>

      {event.state === 'invited' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>{t('linkedFamilies.potluckList')}</CardTitle><UtensilsCrossed className="h-5 w-5 text-muted" aria-hidden /></CardHeader>
            {event.potluck.length === 0 ? <p className="text-sm text-muted">{t('linkedFamilies.noPotluck')}</p> : (
              <ul className="space-y-1 text-sm">
                {event.potluck.map((i) => (
                  <li key={i.id} className="flex justify-between gap-2">
                    <span>{i.label}</span>
                    <span className="text-muted">{i.by ?? t('linkedFamilies.stillOpen')}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader><CardTitle>{t('linkedFamilies.wishList')}</CardTitle><Gift className="h-5 w-5 text-muted" aria-hidden /></CardHeader>
            {event.gifts.length === 0 ? <p className="text-sm text-muted">{t('linkedFamilies.noGifts')}</p> : (
              <>
                <ul className="list-disc space-y-1 pl-5 text-sm">{event.gifts.map((i) => <li key={i.id}>{i.label}</li>)}</ul>
                <p className="mt-2 text-xs text-muted">{t('linkedFamilies.giftsHiddenFromHost')}</p>
              </>
            )}
          </Card>
          <Card className="md:col-span-2">
            <CardHeader><CardTitle>{t('linkedFamilies.carpoolTitle')}</CardTitle><Car className="h-5 w-5 text-muted" aria-hidden /></CardHeader>
            <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('linkedFamilies.seatsOffered')}</p>
                {event.carpool.offers.length === 0 ? <p className="text-muted">{t('linkedFamilies.none')}</p>
                  : event.carpool.offers.map((o, i) => <p key={i}>{t('linkedFamilies.seatsBy', { by: o.by, n: o.seats, area: o.area || t('linkedFamilies.noArea') })}</p>)}
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('linkedFamilies.seatsNeeded')}</p>
                {event.carpool.requests.length === 0 ? <p className="text-muted">{t('linkedFamilies.none')}</p>
                  : event.carpool.requests.map((r, i) => <p key={i}>{t('linkedFamilies.seatsBy', { by: r.by, n: r.seats, area: r.area || t('linkedFamilies.noArea') })}</p>)}
              </div>
            </div>
            {event.carpool.matches.length > 0 && (
              <div className="mt-3 space-y-1 text-sm">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('linkedFamilies.possibleRides')}</p>
                {event.carpool.matches.map((m, i) => <p key={i}>{t('linkedFamilies.rideMatch', { driver: m.driver, rider: m.rider, n: m.seats })}</p>)}
              </div>
            )}
            {viewer.isManager && (
              <div className="mt-3">
                <Button type="button" variant="outline" size="sm" disabled={!can || event.carpool.matches.length === 0}
                  onClick={() => run(() => hostEventStepAction(event.id, 'propose_carpools'), { success: t('linkedFamilies.ridesSuggested') })}>
                  {t('linkedFamilies.suggestRides')}
                </Button>
                <p className="mt-1 text-xs text-muted">{t('linkedFamilies.suggestRidesHint')}</p>
              </div>
            )}
          </Card>
        </div>
      )}

      {open && viewer.isManager && (
        <Card>
          <CardHeader><CardTitle>{t('linkedFamilies.cancelEvent')}</CardTitle><XCircle className="h-5 w-5 text-muted" aria-hidden /></CardHeader>
          <div className="space-y-3">
            {event.state !== 'draft' && (
              <Field label={t('linkedFamilies.cancelNote')} hint={t('linkedFamilies.cancelNoteHint')}>
                {(id, c) => <Textarea {...c} id={id} value={cancelNote} maxLength={500} onChange={(e) => setCancelNote(e.target.value)} />}
              </Field>
            )}
            <Button type="button" variant="danger" size="sm" disabled={!can} onClick={cancel}>{t('linkedFamilies.cancelEvent')}</Button>
          </div>
        </Card>
      )}
    </div>
  );
}
