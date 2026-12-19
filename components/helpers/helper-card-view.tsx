'use client';

// components/helpers/helper-card-view.tsx — what a babysitter, grandparent,
// tutor or house sitter sees at /h/<token>.
//
// Phone first: the person holding this is standing in someone else's kitchen.
// So the order is the order of need — how to get help (always at the top, never
// behind a tap), how long they are here for, what the parents wrote, the code
// word, then "Ask Bubaly", then the card itself. Every section is drawn only
// when the card carries it: the server already left out what this pass may not
// see (lib/helpers/load-card.ts), and this screen adds nothing.
//
// No login and no family data beyond the card. Each request carries the link's
// token in its path, the same capability that opened this page.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, BedDouble, CalendarClock, Check, Clock, Dog, Home, KeyRound, Loader2,
  MapPin, MessageCircleQuestion, NotebookPen, Phone, Pill, Send, ShieldAlert, Sparkles, Wifi,
} from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import { useToast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils/cn';
import type { HelperAnswer, HelperCard } from '@/lib/helpers/types';
import { HelperPassClosed, type ClosedKind } from '@/components/helpers/helper-pass-closed';

export type HelperQuestion = {
  id: string;
  question: string;
  answer: string | null;
  answeredAt: string | null;
  createdAt: string;
};

export type HelperNote = { text: string; at: string };

type AskResult = { question: string; answer: HelperAnswer; text: string[] };

const POLL_MS = 20_000;

/** A phone number as a tel: link — digits and a leading plus only. */
function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

export function HelperCardView({ token, card, initialQuestions, initialNotes }: {
  token: string;
  card: HelperCard;
  initialQuestions: HelperQuestion[];
  initialNotes: HelperNote[];
}) {
  const t = useTranslations();
  const { fmtTime, fmtDateTime } = useFormat();
  const { error: toastError, success: toastSuccess } = useToast();
  const [closed, setClosed] = useState<ClosedKind | null>(null);
  const [questions, setQuestions] = useState<HelperQuestion[]>(initialQuestions);
  const [notes, setNotes] = useState<HelperNote[]>(initialNotes);
  const [now, setNow] = useState(() => Date.now());

  const base = `/api/helper-pass/${encodeURIComponent(token)}`;

  // A refusal that means the link no longer works turns the whole screen into
  // the closed page; anything else is a toast and the screen stays.
  const handleFailure = useCallback(async (res: Response) => {
    let code = '';
    try { code = String(((await res.json()) as { error?: unknown }).error ?? ''); } catch { /* not JSON */ }
    if (code === 'ended' || code === 'revoked' || code === 'not_found' || code === 'locked' || code === 'scheduled') {
      setClosed(code);
      return;
    }
    toastError(res.status === 429 ? t('helpers.tooManyRequests') : t('helpers.somethingWentWrong'));
  }, [t, toastError]);

  const post = useCallback(async (path: string, body?: unknown): Promise<Response | null> => {
    try {
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      });
      if (!res.ok) { await handleFailure(res); return null; }
      return res;
    } catch {
      toastError(t('helpers.noConnection'));
      return null;
    }
  }, [base, handleFailure, t, toastError]);

  // The clock for "time left", once a minute; the pass closes itself at its end.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const endsAtMs = Date.parse(card.endsAt);
  const minutesLeft = Math.max(0, Math.floor((endsAtMs - now) / 60_000));
  useEffect(() => {
    if (Number.isFinite(endsAtMs) && now >= endsAtMs) setClosed('ended');
  }, [now, endsAtMs]);

  // The parents' answers arrive by polling: the helper has no session to push to.
  useEffect(() => {
    if (closed) return;
    let alive = true;
    const poll = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`${base}?only=questions`, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
        if (!alive) return;
        if (!res.ok) {
          if (res.status === 404 || res.status === 410 || res.status === 403) await handleFailure(res);
          return;
        }
        const body = (await res.json()) as { questions?: HelperQuestion[] };
        if (alive && Array.isArray(body.questions)) setQuestions(body.questions);
      } catch { /* offline for a moment: the next tick tries again */ }
    };
    const id = window.setInterval(poll, POLL_MS);
    return () => { alive = false; window.clearInterval(id); };
  }, [base, closed, handleFailure]);

  if (closed) return <HelperPassClosed kind={closed} />;

  const e = card.emergency;
  const kidsWithAllergies = card.children.filter((c) => (c.allergies?.length ?? 0) > 0);

  return (
    <main className="mx-auto w-full max-w-xl space-y-4 px-3 pb-16 pt-4 [overflow-wrap:anywhere] sm:px-4">
      <header className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('helpers.helperPass')}</p>
        <h1 className="text-xl font-bold leading-tight">
          {t('helpers.greeting', { name: card.helperName, family: card.familyName })}
        </h1>
        <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
          <Clock className="h-4 w-4" aria-hidden />
          <span>{t('helpers.endsAt', { time: fmtDateTime(card.endsAt) })}</span>
          <span aria-hidden>·</span>
          <span className="font-semibold text-fg">{timeLeftLabel(t, minutesLeft)}</span>
        </p>
      </header>

      {/* Help first, always. */}
      <section aria-labelledby="helper-emergency" className="space-y-3 rounded-2xl border-2 border-red-500/60 bg-red-500/10 p-4">
        <h2 id="helper-emergency" className="flex items-center gap-2 text-base font-bold text-red-600 dark:text-red-400">
          <ShieldAlert className="h-5 w-5" aria-hidden /> {t('helpers.inAnEmergency')}
        </h2>
        <a
          href={telHref(e.number)}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-red-600 text-lg font-bold text-white shadow hover:bg-red-700"
        >
          <Phone className="h-5 w-5" aria-hidden /> {t('helpers.callEmergency', { number: e.number })}
        </a>
        {e.address && (
          <p className="flex items-start gap-2 text-sm">
            <MapPin className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />
            <span><span className="font-semibold">{t('helpers.homeAddress')}</span> {e.address}</span>
          </p>
        )}
        {e.parents.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('helpers.parents')}</p>
            <ul className="space-y-1.5">
              {e.parents.map((p, i) => (
                <li key={`${p.name}-${i}`} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate font-medium">{p.name}</span>
                  {p.phone
                    ? <a href={telHref(p.phone)} className="inline-flex min-h-[44px] flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-border bg-surface px-3 py-1.5 font-semibold text-brand-text"><Phone className="h-3.5 w-3.5" aria-hidden /> {p.phone}</a>
                    : <span className="text-xs text-muted">{t('helpers.noPhoneOnFile')}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {e.contacts.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('helpers.emergencyContacts')}</p>
            <ul className="space-y-1.5">
              {e.contacts.map((c, i) => (
                <li key={`${c.name}-${i}`} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium">{c.name}</span>
                    {c.relationship && <span className="text-muted"> · {c.relationship}</span>}
                    {c.canPickup && <span className="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">{t('helpers.canPickUp')}</span>}
                  </span>
                  {c.phone && <a href={telHref(c.phone)} className="inline-flex min-h-[44px] flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-border bg-surface px-3 py-1.5 font-semibold text-brand-text"><Phone className="h-3.5 w-3.5" aria-hidden /> {c.phone}</a>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {e.plans.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('helpers.emergencyPlans')}</p>
            {e.plans.map((p, i) => (
              <div key={`${p.title}-${i}`} className="rounded-xl bg-surface/60 p-3 text-sm">
                <p className="font-semibold">{p.title}</p>
                {p.instructions && <p className="mt-1 whitespace-pre-line text-muted">{p.instructions}</p>}
                {p.safeLocation && <p className="mt-1"><span className="font-semibold">{t('helpers.safeMeetingPlace')}</span> {p.safeLocation}</p>}
              </div>
            ))}
          </div>
        )}
      </section>

      {kidsWithAllergies.length > 0 && (
        <section aria-labelledby="helper-allergies" className="rounded-2xl border-2 border-red-500/60 bg-red-500/5 p-4">
          <h2 id="helper-allergies" className="flex items-center gap-2 text-base font-bold text-red-600 dark:text-red-400">
            <AlertTriangle className="h-5 w-5" aria-hidden /> {t('helpers.allergies')}
          </h2>
          <ul className="mt-2 space-y-1 text-sm">
            {kidsWithAllergies.map((c) => (
              <li key={c.memberId}><span className="font-semibold">{c.firstName}:</span> {c.allergies!.join(', ')}</li>
            ))}
          </ul>
        </section>
      )}

      {card.parentNote && (
        <section className="rounded-2xl border border-border bg-surface/40 p-4">
          <h2 className="text-sm font-bold">{t('helpers.aNoteFromTheParents')}</h2>
          <p className="mt-1 whitespace-pre-line text-sm">{card.parentNote}</p>
        </section>
      )}

      {card.codeWord && (
        <section className="rounded-2xl border border-amber-500/50 bg-amber-500/10 p-4">
          <h2 className="flex items-center gap-2 text-sm font-bold"><KeyRound className="h-4 w-4" aria-hidden /> {t('helpers.codeWord')}</h2>
          <p className="mt-1 text-2xl font-bold tracking-wide">{card.codeWord}</p>
          <p className="mt-1 text-xs text-muted">{t('helpers.codeWordExplain')}</p>
        </section>
      )}

      <AskBox t={t} post={post} emergencyNumber={e.number} onForwarded={(q) => setQuestions((prev) => [q, ...prev])} />

      {questions.length > 0 && (
        <section aria-labelledby="helper-questions" className="rounded-2xl border border-border bg-surface/40 p-4">
          <h2 id="helper-questions" className="flex items-center gap-2 text-sm font-bold">
            <MessageCircleQuestion className="h-4 w-4" aria-hidden /> {t('helpers.questionsForTheParents')}
          </h2>
          <ul className="mt-2 space-y-2">
            {questions.map((q) => (
              <li key={q.id} className="rounded-xl bg-surface/60 p-3 text-sm">
                <p className="font-medium">{q.question}</p>
                <p className="mt-0.5 text-[11px] text-muted">{t('helpers.askedAt', { time: fmtTime(q.createdAt) })}</p>
                {q.answer
                  ? <p className="mt-2 rounded-lg bg-brand/10 p-2"><span className="font-semibold">{t('helpers.parentsAnswered')}</span> {q.answer}</p>
                  : <p className="mt-2 text-xs text-muted">{t('helpers.waitingForAnAnswer')}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {card.children.length > 0 && (
        <section aria-labelledby="helper-children" className="space-y-3">
          <h2 id="helper-children" className="text-sm font-bold">{t('helpers.theChildren')}</h2>
          {card.children.map((c) => (
            <article key={c.memberId} className="rounded-2xl border border-border bg-surface/40 p-4">
              <p className="text-base font-bold">
                {c.firstName}
                {c.age !== null && <span className="ml-1 text-sm font-normal text-muted">{t('helpers.ageYears', { age: c.age })}</span>}
              </p>
              {c.allergies && (
                c.allergies.length > 0
                  ? <p className="mt-2 rounded-lg bg-red-500/10 p-2 text-sm font-semibold text-red-600 dark:text-red-400"><AlertTriangle className="mr-1 inline h-4 w-4" aria-hidden />{t('helpers.allergicTo', { list: c.allergies.join(', ') })}</p>
                  : <p className="mt-2 text-xs text-muted">{t('helpers.noAllergiesListed')}</p>
              )}
              {c.conditions && c.conditions.length > 0 && (
                <p className="mt-2 text-sm"><span className="font-semibold">{t('helpers.conditions')}</span> {c.conditions.join(', ')}</p>
              )}
              {c.medications && c.medications.length > 0 && (
                <div className="mt-2">
                  <p className="flex items-center gap-1 text-sm font-semibold"><Pill className="h-4 w-4" aria-hidden /> {t('helpers.medicines')}</p>
                  <ul className="mt-1 space-y-1 text-sm">
                    {c.medications.map((m, i) => (
                      <li key={`${m.name}-${i}`}>
                        <span className="font-medium">{m.name}</span>
                        {m.dosage && <span> · {m.dosage}</span>}
                        {m.times.length > 0 && <span className="text-muted"> · {m.times.join(', ')}</span>}
                        {m.instructions && <span className="block text-xs text-muted">{m.instructions}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {c.bedtime && (
                <div className="mt-2">
                  <p className="flex items-center gap-1 text-sm font-semibold">
                    <BedDouble className="h-4 w-4" aria-hidden />
                    {c.bedtime.time ? t('helpers.bedtimeAt', { time: c.bedtime.time }) : t('helpers.bedtime')}
                    {c.bedtime.windDownMinutes ? <span className="font-normal text-muted"> · {t('helpers.windDown', { minutes: c.bedtime.windDownMinutes })}</span> : null}
                  </p>
                  {c.bedtime.steps.length > 0 && (
                    <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-sm">
                      {c.bedtime.steps.map((s, i) => <li key={i}>{s}</li>)}
                    </ol>
                  )}
                  {c.bedtime.notes && <p className="mt-1 text-xs text-muted">{c.bedtime.notes}</p>}
                </div>
              )}
            </article>
          ))}
        </section>
      )}

      {card.schedule && (
        <InfoSection icon={<CalendarClock className="h-4 w-4" aria-hidden />} title={t('helpers.duringYourVisit')}>
          {card.schedule.length === 0
            ? <p className="text-sm text-muted">{t('helpers.nothingScheduled')}</p>
            : (
              <ul className="space-y-1.5 text-sm">
                {card.schedule.map((s, i) => (
                  <li key={`${s.title}-${i}`}>
                    <span className="font-semibold">{fmtTime(s.startsAt)}{s.endsAt ? `–${fmtTime(s.endsAt)}` : ''}</span> {s.title}
                    {s.who.length > 0 && <span className="text-muted"> · {s.who.join(', ')}</span>}
                    {s.location && <span className="block text-xs text-muted">{s.location}</span>}
                  </li>
                ))}
              </ul>
            )}
        </InfoSection>
      )}

      {card.houseNotes && card.houseNotes.length > 0 && (
        <InfoSection icon={<Home className="h-4 w-4" aria-hidden />} title={t('helpers.aroundTheHouse')}>
          <ul className="space-y-1.5 text-sm">
            {card.houseNotes.map((n, i) => (
              <li key={`${n.label}-${i}`}>
                <span className="font-semibold">{n.label}</span>{n.value && <span>: {n.value}</span>}
                {n.note && <span className="block text-xs text-muted">{n.note}</span>}
              </li>
            ))}
          </ul>
        </InfoSection>
      )}

      {card.wifi && card.wifi.length > 0 && (
        <InfoSection icon={<Wifi className="h-4 w-4" aria-hidden />} title={t('helpers.wifi')}>
          <ul className="space-y-1.5 text-sm">
            {card.wifi.map((w, i) => (
              <li key={`${w.network}-${i}`}>
                <span className="font-semibold">{w.network}</span>
                {w.password && <span className="block font-mono">{t('helpers.wifiPassword', { password: w.password })}</span>}
              </li>
            ))}
          </ul>
        </InfoSection>
      )}

      {card.accessCodes && card.accessCodes.length > 0 && (
        <InfoSection icon={<KeyRound className="h-4 w-4" aria-hidden />} title={t('helpers.doorAndAlarmCodes')}>
          <ul className="space-y-1.5 text-sm">
            {card.accessCodes.map((a, i) => (
              <li key={`${a.label}-${i}`}><span className="font-semibold">{a.label}</span>{a.value && <span className="font-mono">: {a.value}</span>}</li>
            ))}
          </ul>
        </InfoSection>
      )}

      {card.pets && card.pets.length > 0 && (
        <InfoSection icon={<Dog className="h-4 w-4" aria-hidden />} title={t('helpers.pets')}>
          <ul className="space-y-1.5 text-sm">
            {card.pets.map((p, i) => (
              <li key={`${p.name}-${i}`}>
                <span className="font-semibold">{p.name}</span>{p.species && <span className="text-muted"> · {p.species}</span>}
                {p.notes && <span className="block text-xs text-muted">{p.notes}</span>}
              </li>
            ))}
          </ul>
        </InfoSection>
      )}

      <ShiftLog t={t} post={post} notes={notes} fmtTime={fmtTime}
        onSaved={(n) => { setNotes((prev) => [n, ...prev]); toastSuccess(t('helpers.noteSaved')); }} />

      <EndShift t={t} post={post} onEnded={() => setClosed('done')} />
    </main>
  );
}

type T = ReturnType<typeof useTranslations>;
type Post = (path: string, body?: unknown) => Promise<Response | null>;

function timeLeftLabel(t: T, minutes: number): string {
  if (minutes <= 0) return t('helpers.endingNow');
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return t('helpers.timeLeftDays', { days, hours });
  if (hours > 0) return t('helpers.timeLeftHours', { hours, minutes: mins });
  return t('helpers.timeLeftMinutes', { minutes: mins });
}

function InfoSection({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-surface/40 p-4">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-bold">{icon} {title}</h2>
      {children}
    </section>
  );
}

function AskBox({ t, post, emergencyNumber, onForwarded }: {
  t: T; post: Post; emergencyNumber: string; onForwarded: (q: HelperQuestion) => void;
}) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [result, setResult] = useState<AskResult | null>(null);
  const [forwarded, setForwarded] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || asking) return;
    setAsking(true);
    setForwarded(null);
    const res = await post('/ask', { question: q });
    setAsking(false);
    if (!res) return;
    const body = (await res.json()) as { answer: HelperAnswer; text: string[] };
    setResult({ question: q, answer: body.answer, text: Array.isArray(body.text) ? body.text : [] });
  }

  async function forward(q: string) {
    const text = q.trim();
    if (!text || forwarding) return;
    setForwarding(true);
    const res = await post('/forward', { question: text });
    setForwarding(false);
    if (!res) return;
    const body = (await res.json()) as { question: HelperQuestion };
    onForwarded(body.question);
    setForwarded(text);
    setQuestion('');
    setResult(null);
  }

  const urgent = result?.answer.urgent ?? false;

  return (
    <section aria-labelledby="helper-ask" className="space-y-3 rounded-2xl border border-brand/40 bg-brand/5 p-4">
      <h2 id="helper-ask" className="flex items-center gap-2 text-base font-bold">
        <Sparkles className="h-5 w-5 text-brand-text" aria-hidden /> {t('helpers.askBubaly')}
      </h2>
      <p className="text-xs text-muted">{t('helpers.askBubalyExplain')}</p>
      <form onSubmit={ask} className="space-y-2">
        <label htmlFor="helper-question" className="sr-only">{t('helpers.yourQuestion')}</label>
        <textarea
          id="helper-question"
          ref={inputRef}
          value={question}
          onChange={(e) => setQuestion(e.target.value.slice(0, 500))}
          rows={2}
          maxLength={500}
          placeholder={t('helpers.askPlaceholder')}
          className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-base focus:border-brand focus:outline-none"
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={asking} disabled={!question.trim()}>
            <Send className="h-4 w-4" aria-hidden /> {t('helpers.ask')}
          </Button>
          <Button type="button" variant="secondary" loading={forwarding} disabled={!question.trim()} onClick={() => forward(question)}>
            {t('helpers.askTheParents')}
          </Button>
        </div>
      </form>

      {result && (
        <div aria-live="polite" className={cn('space-y-2 rounded-xl p-3 text-sm', urgent ? 'border-2 border-red-500/60 bg-red-500/10' : 'bg-surface/70')}>
          {urgent && (
            <a href={telHref(emergencyNumber)} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-red-600 text-base font-bold text-white">
              <Phone className="h-5 w-5" aria-hidden /> {t('helpers.callEmergency', { number: emergencyNumber })}
            </a>
          )}
          {result.text.length > 0
            ? result.text.map((line, i) => <p key={i}>{line}</p>)
            : <p className="text-muted">{t('helpers.noAnswerOnTheCard')}</p>}
          {(result.answer.offerToAskParents || !result.answer.answered) && (
            <Button type="button" size="sm" variant="secondary" loading={forwarding} onClick={() => forward(result.question)}>
              {t('helpers.askTheParentsThis')}
            </Button>
          )}
        </div>
      )}

      {forwarded && (
        <p aria-live="polite" className="flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-400">
          <Check className="h-4 w-4" aria-hidden /> {t('helpers.sentToTheParents')}
        </p>
      )}
    </section>
  );
}

function ShiftLog({ t, post, notes, fmtTime, onSaved }: {
  t: T; post: Post; notes: HelperNote[]; fmtTime: (v: string) => string; onSaved: (n: HelperNote) => void;
}) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const shown = useMemo(() => notes.slice(0, 20), [notes]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (!value || saving) return;
    setSaving(true);
    const res = await post('/note', { text: value });
    setSaving(false);
    if (!res) return;
    const body = (await res.json()) as { at?: string };
    onSaved({ text: value, at: body.at ?? new Date().toISOString() });
    setText('');
  }

  return (
    <section aria-labelledby="helper-log" className="space-y-2 rounded-2xl border border-border bg-surface/40 p-4">
      <h2 id="helper-log" className="flex items-center gap-2 text-sm font-bold"><NotebookPen className="h-4 w-4" aria-hidden /> {t('helpers.shiftLog')}</h2>
      <p className="text-xs text-muted">{t('helpers.shiftLogExplain')}</p>
      <form onSubmit={save} className="flex gap-2">
        <label htmlFor="helper-note" className="sr-only">{t('helpers.shiftLog')}</label>
        <input
          id="helper-note"
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 500))}
          maxLength={500}
          placeholder={t('helpers.shiftLogPlaceholder')}
          className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 py-2 text-base focus:border-brand focus:outline-none"
        />
        <Button type="submit" loading={saving} disabled={!text.trim()}>{t('helpers.addNote')}</Button>
      </form>
      {shown.length > 0 && (
        <ul className="space-y-1 text-sm">
          {shown.map((n, i) => (
            <li key={`${n.at}-${i}`}><span className="text-xs font-semibold text-muted">{fmtTime(n.at)}</span> {n.text}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function EndShift({ t, post, onEnded }: { t: T; post: Post; onEnded: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [ending, setEnding] = useState(false);

  async function end() {
    if (ending) return;
    setEnding(true);
    const res = await post('/end');
    setEnding(false);
    if (res) onEnded();
  }

  return (
    <section className="rounded-2xl border border-border bg-surface/40 p-4 text-center">
      {!confirming ? (
        <Button type="button" variant="outline" className="w-full" onClick={() => setConfirming(true)}>
          {t('helpers.imDoneForToday')}
        </Button>
      ) : (
        <div className="space-y-3">
          <p className="text-sm font-semibold">{t('helpers.endConfirmTitle')}</p>
          <p className="text-xs text-muted">{t('helpers.endConfirmBody')}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" variant="ghost" onClick={() => setConfirming(false)} disabled={ending}>{t('helpers.keepItOpen')}</Button>
            <Button type="button" variant="danger" onClick={end} disabled={ending}>
              {ending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} {t('helpers.yesEndIt')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
