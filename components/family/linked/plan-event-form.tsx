'use client';

// Plan an event with linked families. Bubaly finds the times this family is
// free (busy time only, from each member's own bot) and drafts the date poll;
// nothing leaves the family until a parent sends it on the next screen.

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarPlus } from 'lucide-react';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { planSharedEventAction, type LinkedFamilyOption } from '@/lib/family-os/kin/actions';
import type { InviteAudience } from '@/lib/family-os/kin/types';
import { useKinStep } from './use-kin-step';

const MAX_DAYS = 4;
const DURATIONS = [60, 90, 120, 180, 240, 300, 360];
const ANSWER_WITHIN = [24, 48, 72, 168];
const AUDIENCES: Array<{ value: InviteAudience; key: string }> = [
  { value: 'everyone', key: 'linkedFamilies.audienceEveryone' },
  { value: 'adults', key: 'linkedFamilies.audienceAdults' },
  { value: 'kids', key: 'linkedFamilies.audienceKids' },
];

function addDays(dayKey: string, days: number): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The days from `from` to `to`, inclusive; null when the range is backwards or longer than four days. */
function dayRange(from: string, to: string): string[] | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return null;
  const out: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    out.push(day);
    if (out.length > MAX_DAYS) return null;
  }
  return out;
}

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

export function PlanEventForm({ linked }: { linked: LinkedFamilyOption[] }) {
  const t = useTranslations();
  const locale = useLocale();
  const clock = useFamilyClock();
  const router = useRouter();
  const { pending, run } = useKinStep();

  const today = clock.todayKey();
  const saturday = useMemo(() => {
    const [y, m, d] = today.split('-').map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return addDays(today, ((6 - weekday + 7) % 7) || 7);
  }, [today]);

  const [title, setTitle] = useState('');
  const [from, setFrom] = useState(saturday);
  const [to, setTo] = useState(addDays(saturday, 1));
  const [startHour, setStartHour] = useState(10);
  const [endHour, setEndHour] = useState(17);
  const [durationMin, setDurationMin] = useState(120);
  const [audience, setAudience] = useState<InviteAudience>('everyone');
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [potluck, setPotluck] = useState('');
  const [gifts, setGifts] = useState('');
  const [answerWithin, setAnswerWithin] = useState(48);

  // An hour on the picker is a wall-clock label, not an instant, so it is drawn
  // from a local date at that hour in the reader's language.
  const { fmtTime } = useFormat();
  const hourLabel = (h: number) => fmtTime(new Date(2000, 0, 1, h % 24));
  const hoursLabel = useMemo(() => {
    const f = new Intl.NumberFormat(locale.code, { style: 'unit', unit: 'hour', unitDisplay: 'long', maximumFractionDigits: 1 });
    return (min: number) => f.format(min / 60);
  }, [locale.code]);

  const days = dayRange(from, to);
  const windowError = endHour <= startHour ? t('linkedFamilies.windowBackwards')
    : durationMin > (endHour - startHour) * 60 ? t('linkedFamilies.windowTooShort') : undefined;
  const daysError = days ? undefined : t('linkedFamilies.daysTooMany', { n: MAX_DAYS });
  const ready = Boolean(title.trim()) && Boolean(days) && !windowError && picked.length > 0;

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{t('linkedFamilies.planTitle')}</CardTitle>
          <CardDescription>{t('linkedFamilies.planHint')}</CardDescription>
        </div>
        <CalendarPlus className="h-5 w-5 shrink-0 text-muted" aria-hidden />
      </CardHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || !days) return;
          run(() => planSharedEventAction({
            title: title.trim(), dayKeys: days, startHour, endHour, durationMin, audience, linkIds: picked,
            note: note.trim(), potluck: lines(potluck), gifts: lines(gifts), answerWithinHours: answerWithin,
          }), { onDone: (r) => router.push(`/family/linked/events/${r.eventId}`) });
        }}
      >
        <Field label={t('linkedFamilies.eventTitle')} required>
          {(id, c) => <Input {...c} id={id} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={t('linkedFamilies.eventTitlePlaceholder')} />}
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('linkedFamilies.firstDay')} error={daysError} required>
            {(id, c) => <Input {...c} id={id} type="date" value={from} min={today} onChange={(e) => setFrom(e.target.value)} />}
          </Field>
          <Field label={t('linkedFamilies.lastDay')} hint={t('linkedFamilies.daysHint', { n: MAX_DAYS })} required>
            {(id, c) => <Input {...c} id={id} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />}
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('linkedFamilies.earliestStart')} error={windowError}>
            {(id, c) => (
              <Select {...c} id={id} value={startHour} onChange={(e) => setStartHour(Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </Select>
            )}
          </Field>
          <Field label={t('linkedFamilies.latestEnd')}>
            {(id, c) => (
              <Select {...c} id={id} value={endHour} onChange={(e) => setEndHour(Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </Select>
            )}
          </Field>
          <Field label={t('linkedFamilies.howLong')}>
            {(id, c) => (
              <Select {...c} id={id} value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))}>
                {DURATIONS.map((m) => <option key={m} value={m}>{hoursLabel(m)}</option>)}
              </Select>
            )}
          </Field>
        </div>
        <Field label={t('linkedFamilies.whoIsItFor')}>
          {(id, c) => (
            <Select {...c} id={id} value={audience} onChange={(e) => setAudience(e.target.value as InviteAudience)}>
              {AUDIENCES.map((a) => <option key={a.value} value={a.value}>{t(a.key)}</option>)}
            </Select>
          )}
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('linkedFamilies.whichFamilies')}</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {linked.map((l) => (
              <label key={l.linkId} className="flex items-center gap-2 rounded-xl border border-border p-3 text-sm">
                <input
                  type="checkbox" className="h-4 w-4 rounded border-border" checked={picked.includes(l.linkId)}
                  onChange={(e) => setPicked((p) => (e.target.checked ? [...p, l.linkId] : p.filter((id) => id !== l.linkId)))}
                />
                {l.label}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label={t('linkedFamilies.noteForGuests')} hint={t('linkedFamilies.noteForGuestsHint')}>
          {(id, c) => <Textarea {...c} id={id} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('linkedFamilies.potluckList')} hint={t('linkedFamilies.onePerLine')}>
            {(id, c) => <Textarea {...c} id={id} value={potluck} onChange={(e) => setPotluck(e.target.value)} />}
          </Field>
          <Field label={t('linkedFamilies.wishList')} hint={t('linkedFamilies.wishListHint')}>
            {(id, c) => <Textarea {...c} id={id} value={gifts} onChange={(e) => setGifts(e.target.value)} />}
          </Field>
        </div>
        <Field label={t('linkedFamilies.answerWithin')}>
          {(id, c) => (
            <Select {...c} id={id} value={answerWithin} onChange={(e) => setAnswerWithin(Number(e.target.value))}>
              {ANSWER_WITHIN.map((h) => <option key={h} value={h}>{hoursLabel(h * 60)}</option>)}
            </Select>
          )}
        </Field>
        <Button type="submit" loading={pending} disabled={!ready}>{t('linkedFamilies.findTimes')}</Button>
      </form>
    </Card>
  );
}
