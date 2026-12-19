'use client';

// An invitation this family received from a linked family. A parent or adult
// answers the date poll (which offered times work for the family, or let
// Bubaly check everyone's bots), then answers the invitation for the family,
// and can sign up for a dish or a gift. Only this family's own answers leave it.

import { useState } from 'react';
import { CalendarClock, Car, Gift, UtensilsCrossed } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import {
  answerPollAction, claimItemAction, rsvpAction, type InviteView, type KinMemberOption, type KinViewer,
} from '@/lib/family-os/kin/actions';
import type { SlotAnswer } from '@/lib/family-os/kin/types';
import { INVITE_STATE, RSVP_ANSWER, SLOT_ANSWER, usePeopleText, useSlotText } from './labels';
import { useKinStep } from './use-kin-step';

const SEATS = Array.from({ length: 9 }, (_, n) => n);

function PollAnswer({ invite, canAct }: { invite: InviteView; canAct: boolean }) {
  const t = useTranslations();
  const slotText = useSlotText();
  const { pending, run } = useKinStep();
  const [answers, setAnswers] = useState<SlotAnswer[]>(() => invite.pollAnswers ?? invite.slots.map(() => 'unknown'));
  const set = (i: number, a: SlotAnswer) => setAnswers((all) => all.map((x, j) => (j === i ? a : x)));
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{t('linkedFamilies.whichTimesWork')}</CardTitle>
          <CardDescription>{t('linkedFamilies.whichTimesWorkHint', { label: invite.label })}</CardDescription>
        </div>
        <CalendarClock className="h-5 w-5 shrink-0 text-muted" aria-hidden />
      </CardHeader>
      <ul className="space-y-2">
        {invite.slots.map((s, i) => (
          <li key={s.startsAt} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
            <span className="text-sm font-medium">{slotText(s)}</span>
            <div role="radiogroup" aria-label={slotText(s)} className="flex gap-1">
              {(['works', 'does_not_work', 'unknown'] as const).map((a) => (
                <Button
                  key={a} type="button" size="sm" role="radio" aria-checked={answers[i] === a}
                  variant={answers[i] === a ? 'primary' : 'outline'} disabled={!canAct || pending} onClick={() => set(i, a)}
                >
                  {t(SLOT_ANSWER[a])}
                </Button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {canAct && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" loading={pending} onClick={() => run(() => answerPollAction(invite.id, answers), { success: t('linkedFamilies.answersSent', { label: invite.label }) })}>
            {t('linkedFamilies.sendAnswers')}
          </Button>
          <Button type="button" variant="outline" disabled={pending} onClick={() => run(() => answerPollAction(invite.id, null), { success: t('linkedFamilies.answersSent', { label: invite.label }) })}>
            {t('linkedFamilies.checkCalendars')}
          </Button>
        </div>
      )}
      <p className="mt-2 text-xs text-muted">{t('linkedFamilies.pollPrivacy')}</p>
    </Card>
  );
}

function RsvpForm({ invite, members, canAct }: { invite: InviteView; members: KinMemberOption[]; canAct: boolean }) {
  const t = useTranslations();
  const peopleText = usePeopleText();
  const { pending, run } = useKinStep();
  const [answer, setAnswer] = useState<'yes' | 'no' | 'maybe'>(invite.rsvp?.answer ?? 'yes');
  const [who, setWho] = useState<string[]>([]);
  const [note, setNote] = useState(invite.rsvp?.note ?? '');
  const [offerSeats, setOfferSeats] = useState(invite.rsvp?.carpool?.offerSeats ?? 0);
  const [needSeats, setNeedSeats] = useState(invite.rsvp?.carpool?.needSeats ?? 0);
  const [area, setArea] = useState(invite.rsvp?.carpool?.area ?? '');
  const coming = answer !== 'no';

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{t('linkedFamilies.rsvpTitle')}</CardTitle>
          <CardDescription>{t('linkedFamilies.rsvpHint', { label: invite.label })}</CardDescription>
        </div>
      </CardHeader>
      {invite.rsvp && (
        <p className="mb-3 rounded-xl border border-border p-3 text-sm">
          {t('linkedFamilies.youAnswered', { answer: t(RSVP_ANSWER[invite.rsvp.answer]) })}
          {invite.rsvp.answer !== 'no' && ` · ${peopleText(invite.rsvp)}`}
        </p>
      )}
      {canAct ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => rsvpAction(invite.id, {
              answer, attendeeMemberIds: coming ? who : [], note: note.trim(),
              carpool: coming ? { offerSeats, needSeats, area: area.trim() } : undefined,
            }), { success: t('linkedFamilies.rsvpSent', { label: invite.label }) });
          }}
        >
          <div role="radiogroup" aria-label={t('linkedFamilies.rsvpTitle')} className="flex flex-wrap gap-2">
            {(['yes', 'maybe', 'no'] as const).map((a) => (
              <Button key={a} type="button" size="sm" role="radio" aria-checked={answer === a} variant={answer === a ? 'primary' : 'outline'} onClick={() => setAnswer(a)}>
                {t(RSVP_ANSWER[a])}
              </Button>
            ))}
          </div>
          {coming && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('linkedFamilies.whoIsComing')}</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {members.map((m) => (
                  <label key={m.id} className="flex items-center gap-2 rounded-xl border border-border p-3 text-sm">
                    <input type="checkbox" className="h-4 w-4 rounded border-border" checked={who.includes(m.id)}
                      onChange={(e) => setWho((w) => (e.target.checked ? [...w, m.id] : w.filter((id) => id !== m.id)))} />
                    {m.name}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted">{t('linkedFamilies.namesShareHint')}</p>
            </fieldset>
          )}
          <Field label={t('linkedFamilies.noteToHost')} hint={t('linkedFamilies.noteToHostHint')}>
            {(id, c) => <Textarea {...c} id={id} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />}
          </Field>
          {coming && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label={t('linkedFamilies.seatsWeCanOffer')}>
                {(id, c) => <Select {...c} id={id} value={offerSeats} onChange={(e) => setOfferSeats(Number(e.target.value))}>{SEATS.map((n) => <option key={n} value={n}>{n}</option>)}</Select>}
              </Field>
              <Field label={t('linkedFamilies.seatsWeNeed')}>
                {(id, c) => <Select {...c} id={id} value={needSeats} onChange={(e) => setNeedSeats(Number(e.target.value))}>{SEATS.map((n) => <option key={n} value={n}>{n}</option>)}</Select>}
              </Field>
              <Field label={t('linkedFamilies.roughArea')} hint={t('linkedFamilies.roughAreaHint')}>
                {(id, c) => <Input {...c} id={id} value={area} maxLength={40} onChange={(e) => setArea(e.target.value)} />}
              </Field>
            </div>
          )}
          <Button type="submit" loading={pending} disabled={answer === 'yes' && who.length === 0}>{t('linkedFamilies.sendRsvp')}</Button>
        </form>
      ) : <p className="text-sm text-muted">{t('linkedFamilies.guestReadOnly')}</p>}
    </Card>
  );
}

function SignupList({ invite, kind, canAct }: { invite: InviteView; kind: 'potluck' | 'gift'; canAct: boolean }) {
  const t = useTranslations();
  const { pending, run } = useKinStep();
  const items = kind === 'gift' ? invite.gifts : invite.potluck;
  if (items.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{kind === 'gift' ? t('linkedFamilies.wishList') : t('linkedFamilies.potluckList')}</CardTitle>
        {kind === 'gift' ? <Gift className="h-5 w-5 text-muted" aria-hidden /> : <UtensilsCrossed className="h-5 w-5 text-muted" aria-hidden />}
      </CardHeader>
      <ul className="space-y-2">
        {items.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{i.label}</span>
            {i.mine ? (
              <span className="flex items-center gap-2">
                <Badge tone="success">{t('linkedFamilies.yoursToBring')}</Badge>
                {canAct && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => claimItemAction(invite.id, kind, i.id, 'release'))}>{t('linkedFamilies.release')}</Button>}
              </span>
            ) : i.taken ? <Badge>{t('linkedFamilies.taken')}</Badge>
              : canAct && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => claimItemAction(invite.id, kind, i.id, 'claim'), { success: t('linkedFamilies.claimed', { item: i.label }) })}>{t('linkedFamilies.claim')}</Button>}
          </li>
        ))}
      </ul>
      {kind === 'gift' && <p className="mt-2 text-xs text-muted">{t('linkedFamilies.giftsSecret')}</p>}
    </Card>
  );
}

export function GuestInvite({ invite, members, viewer }: { invite: InviteView; members: KinMemberOption[]; viewer: KinViewer }) {
  const t = useTranslations();
  const slotText = useSlotText();
  const canAct = viewer.isManager && invite.state !== 'cancelled';
  const polling = !invite.slot && (invite.state === 'poll_pending_review' || invite.state === 'poll_answered');
  const invited = Boolean(invite.slot) && invite.state !== 'cancelled';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={INVITE_STATE[invite.state].tone}>{t(INVITE_STATE[invite.state].key)}</Badge>
        <span className="text-sm text-muted">{t('linkedFamilies.fromFamily', { label: invite.label })}</span>
        {invite.slot && <span className="text-sm font-medium">{slotText(invite.slot)}</span>}
        {invite.onCalendar && <Badge tone="success">{t('linkedFamilies.onYourCalendar')}</Badge>}
      </div>
      {invite.note && <p className="whitespace-pre-line rounded-xl border border-border p-3 text-sm">{t('linkedFamilies.theirNote', { note: invite.note })}</p>}
      {invite.state === 'cancelled' && <p className="rounded-xl border border-border p-3 text-sm">{t('linkedFamilies.inviteCancelled')}</p>}
      {!viewer.isManager && invite.state !== 'cancelled' && <p className="text-sm text-muted">{t('linkedFamilies.guestReadOnly')}</p>}
      {polling && <PollAnswer invite={invite} canAct={canAct} />}
      {invited && <RsvpForm invite={invite} members={members} canAct={canAct} />}
      {invited && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <SignupList invite={invite} kind="potluck" canAct={canAct} />
          <SignupList invite={invite} kind="gift" canAct={canAct} />
        </div>
      )}
      {invited && (invite.carpool.offers.length > 0 || invite.carpool.requests.length > 0) && (
        <Card>
          <CardHeader><CardTitle>{t('linkedFamilies.carpoolTitle')}</CardTitle><Car className="h-5 w-5 text-muted" aria-hidden /></CardHeader>
          <ul className="space-y-1 text-sm">
            {invite.carpool.offers.map((o, i) => <li key={`o${i}`}>{t(o.mine ? 'linkedFamilies.youOffer' : 'linkedFamilies.anotherOffers', { n: o.seats, area: o.area || t('linkedFamilies.noArea') })}</li>)}
            {invite.carpool.requests.map((r, i) => <li key={`r${i}`}>{t(r.mine ? 'linkedFamilies.youNeed' : 'linkedFamilies.anotherNeeds', { n: r.seats, area: r.area || t('linkedFamilies.noArea') })}</li>)}
          </ul>
          <p className="mt-2 text-xs text-muted">{t('linkedFamilies.carpoolPrivacy')}</p>
        </Card>
      )}
    </div>
  );
}
