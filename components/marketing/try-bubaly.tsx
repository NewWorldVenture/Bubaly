'use client';

// "Try Bubaly now": a real result before signup.
//
// The visitor pastes a quick ask or a school email and sees what Bubaly would
// put on the calendar, the to-do list and the grocery list, what would wait
// for a parent, and what it would ask back instead of dropping. The planner is
// lib/marketing/try-bubaly.ts: pure, in the browser, no network. Nothing is
// saved unless the visitor presses "Save these to my family", which writes the
// plan to localStorage (TRY_PREVIEW_STORAGE_KEY) for onboarding to pick up and
// goes to /signup?from=try.
import { useId, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BellRing,
  CalendarDays,
  HelpCircle,
  Lock,
  ShieldCheck,
  ShoppingBasket,
  Sparkles,
} from 'lucide-react';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import {
  TRY_EXAMPLES,
  TRY_INPUT_LIMIT,
  TRY_PREVIEW_STORAGE_KEY,
  planTryBubaly,
  serializeTryPreview,
  type NeedsParentReason,
  type PlanAssumption,
  type PlanItem,
  type PlanQuestion,
  type TryExampleId,
  type TryPlan,
} from '@/lib/marketing/try-bubaly';
import { cn } from '@/lib/utils/cn';

const EXAMPLE_KEYS: Record<TryExampleId, string> = {
  quick: 'tryBubaly.example.quick',
  school: 'tryBubaly.example.school',
  week: 'tryBubaly.example.week',
};

const REASON_KEYS: Record<NeedsParentReason, string> = {
  money: 'tryBubaly.reason.money',
  health: 'tryBubaly.reason.health',
  documents: 'tryBubaly.reason.documents',
  safety: 'tryBubaly.reason.safety',
};

const KIND_KEYS: Record<PlanItem['kind'], string> = {
  event: 'tryBubaly.kind.event',
  task: 'tryBubaly.kind.task',
  grocery: 'tryBubaly.kind.grocery',
};

/** The visitor's own zone, read in the browser. UTC if the browser will not say. */
function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

function useFormatters(locale: string, timeZone: string) {
  return useMemo(() => {
    const make = (opts: Intl.DateTimeFormatOptions, zone = timeZone) => {
      try {
        return new Intl.DateTimeFormat(locale, { ...opts, timeZone: zone });
      } catch {
        return new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' });
      }
    };
    return {
      dateTime: make({ weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
      date: make({ weekday: 'short', month: 'short', day: 'numeric' }),
      time: make({ hour: 'numeric', minute: '2-digit' }),
      // A calendar day written as YYYY-MM-DD, read at noon UTC so no zone moves it.
      civilDate: make({ month: 'long', day: 'numeric', year: 'numeric' }, 'UTC'),
    };
  }, [locale, timeZone]);
}

type Formatters = ReturnType<typeof useFormatters>;

function itemWhen(item: PlanItem, f: Formatters, t: Translate): string | null {
  const at = item.startsAt ?? item.dueAt;
  if (!at) return item.kind === 'task' ? t('tryBubaly.noDue') : null;
  const d = new Date(at);
  const text = item.allDay ? `${f.date.format(d)} · ${t('tryBubaly.allDay')}` : f.dateTime.format(d);
  return item.kind === 'task' ? t('tryBubaly.due', { date: text }) : text;
}

function assumptionText(a: PlanAssumption, item: PlanItem, f: Formatters, t: Translate): string {
  const at = item.startsAt ?? item.dueAt;
  if (a.kind === 'timeOfDay') {
    return at ? t('tryBubaly.assume.timeOfDay', { raw: a.raw, time: f.time.format(new Date(at)) }) : '';
  }
  if (a.kind === 'monthFirst') {
    return at ? t('tryBubaly.assume.monthFirst', { raw: a.raw, date: f.date.format(new Date(at)) }) : '';
  }
  return t('tryBubaly.assume.nextOnly');
}

function questionText(q: PlanQuestion, f: Formatters, t: Translate): string {
  switch (q.kind) {
    case 'noDate':
      return t('tryBubaly.q.noDate', { title: q.title });
    case 'pastDate':
      return t('tryBubaly.q.pastDate', { title: q.title, date: f.civilDate.format(new Date(`${q.date}T12:00:00Z`)) });
    case 'tooLong':
      return t('tryBubaly.q.tooLong', { limit: q.limit.toLocaleString() });
    case 'tooMany':
      return t('tryBubaly.q.tooMany', { limit: q.limit });
    default:
      return t('tryBubaly.q.nothingFound');
  }
}

function ItemRow({ item, f, t, showKind }: { item: PlanItem; f: Formatters; t: Translate; showKind?: boolean }) {
  const when = itemWhen(item, f, t);
  const notes = item.assumptions.map((a) => assumptionText(a, item, f, t)).filter(Boolean);
  return (
    <li className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className={cn('min-w-0 break-words text-sm font-semibold text-white', item.change === 'cancelled' && 'line-through decoration-white/50')}>
          {item.title}
          {item.kind === 'grocery' && item.quantity ? (
            <span className="ml-2 text-xs font-medium text-white/60">{t('tryBubaly.quantity', { quantity: item.quantity })}</span>
          ) : null}
        </p>
        {showKind ? (
          <span className="shrink-0 rounded-full border border-white/15 px-2 py-0.5 text-[11px] font-semibold text-white/70">{t(KIND_KEYS[item.kind])}</span>
        ) : null}
      </div>
      {when ? <p className="mt-1 text-xs text-white/70">{when}</p> : null}
      {item.change === 'moved' ? <p className="mt-1 text-xs text-sky-200">{t('tryBubaly.change.moved')}</p> : null}
      {item.change === 'cancelled' ? <p className="mt-1 text-xs text-sky-200">{t('tryBubaly.change.cancelled')}</p> : null}
      {item.needsParent && item.reason ? (
        <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-amber-200">
          <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          {t(REASON_KEYS[item.reason])}
        </p>
      ) : null}
      {notes.map((note, i) => (
        <p key={i} className="mt-1 text-[11px] italic text-white/55">{note}</p>
      ))}
    </li>
  );
}

function Group({
  icon: Icon,
  title,
  hint,
  count,
  tone = 'violet',
  children,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  hint?: string;
  count: number;
  tone?: 'violet' | 'amber' | 'sky';
  children: ReactNode;
}) {
  const headingId = useId();
  const tones = {
    violet: 'bg-violet-500/12 text-violet-300',
    amber: 'bg-amber-500/12 text-amber-200',
    sky: 'bg-sky-500/12 text-sky-200',
  };
  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <h4 id={headingId} className="flex items-center gap-2 text-sm font-bold text-white">
        <span aria-hidden="true" className={cn('grid h-7 w-7 place-items-center rounded-lg', tones[tone])}>
          <Icon className="h-4 w-4" />
        </span>
        <span>{title}</span>
        <span className="ml-auto rounded-full bg-white/[0.06] px-2 py-0.5 text-xs font-semibold text-white/70">{count}</span>
      </h4>
      {hint ? <p className="mt-1.5 text-xs leading-5 text-white/60">{hint}</p> : null}
      <ul className="mt-3 space-y-2">{children}</ul>
    </section>
  );
}

export function TryBubaly() {
  const t = useTranslations();
  const locale = useLocale();
  const inputId = useId();
  const hintId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [plan, setPlan] = useState<TryPlan | null>(null);
  const [zone, setZone] = useState('UTC');
  const [empty, setEmpty] = useState(false);
  const f = useFormatters(locale, zone);

  const run = (value: string) => {
    if (!value.trim()) {
      setPlan(null);
      setEmpty(true);
      textareaRef.current?.focus();
      return;
    }
    const z = browserZone();
    setZone(z);
    setEmpty(false);
    setPlan(planTryBubaly(value, new Date(), z));
  };

  const loadExample = (id: TryExampleId) => {
    const value = TRY_EXAMPLES[id];
    setText(value);
    run(value);
  };

  const save = () => {
    if (!plan) return;
    try {
      window.localStorage.setItem(TRY_PREVIEW_STORAGE_KEY, serializeTryPreview(plan, zone));
    } catch {
      // Storage can be full or switched off (private mode). The visitor still
      // reaches sign-up; the plan just does not come with them.
    }
  };

  const groups = useMemo(() => {
    const items = plan?.items ?? [];
    return {
      calendar: items.filter((i) => i.kind === 'event' && !i.needsParent),
      tasks: items.filter((i) => i.kind === 'task' && !i.needsParent),
      groceries: items.filter((i) => i.kind === 'grocery' && !i.needsParent),
      parent: items.filter((i) => i.needsParent),
    };
  }, [plan]);
  const hasSavable = Boolean(plan?.items.some((i) => i.change !== 'cancelled'));
  const showEnglishNote = !locale.toLowerCase().startsWith('en');

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-8">
      {/* Input */}
      <form
        className="showcase-card min-w-0 p-5 sm:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          run(text);
        }}
      >
        <label htmlFor={inputId} className="block text-sm font-bold text-white">{t('tryBubaly.inputLabel')}</label>
        <textarea
          id={inputId}
          ref={textareaRef}
          value={text}
          maxLength={TRY_INPUT_LIMIT * 2}
          onChange={(e) => {
            setText(e.target.value);
            if (empty) setEmpty(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              run(text);
            }
          }}
          rows={7}
          aria-describedby={hintId}
          aria-invalid={empty || undefined}
          placeholder={t('tryBubaly.placeholder')}
          className="focus-ring mt-3 block w-full resize-y rounded-xl border border-white/12 bg-[#080e18] px-4 py-3 text-[15px] leading-6 text-white placeholder:text-white/40"
        />
        <div id={hintId} className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-white/60">
          <span className="inline-flex items-center gap-1.5">
            <Lock aria-hidden="true" className="h-3.5 w-3.5" />
            {t('tryBubaly.privacy')}
          </span>
          <span className={cn(text.length > TRY_INPUT_LIMIT && 'text-amber-200')}>
            {t('tryBubaly.charCount', { count: text.length.toLocaleString(locale), limit: TRY_INPUT_LIMIT.toLocaleString(locale) })}
          </span>
        </div>
        {showEnglishNote ? <p className="mt-2 text-xs text-white/60">{t('tryBubaly.englishOnly')}</p> : null}
        {empty ? <p role="alert" className="mt-2 text-xs font-semibold text-amber-200">{t('tryBubaly.empty')}</p> : null}

        <fieldset className="mt-5">
          <legend className="text-xs font-semibold uppercase tracking-[.14em] text-white/60">{t('tryBubaly.examplesLabel')}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {(Object.keys(EXAMPLE_KEYS) as TryExampleId[]).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => loadExample(id)}
                className="focus-ring inline-flex min-h-11 items-center rounded-full border border-white/15 bg-white/[0.04] px-4 text-sm font-medium text-white/85 transition hover:bg-white/[0.09]"
              >
                {t(EXAMPLE_KEYS[id])}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="mt-6 flex flex-col gap-3 xs:flex-row xs:items-center">
          <button
            type="submit"
            className="focus-ring inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-6 text-sm font-semibold text-brand-fg shadow-glow transition hover:brightness-95"
          >
            <Sparkles aria-hidden="true" className="h-4 w-4" />
            {t('tryBubaly.submit')}
          </button>
          {text ? (
            <button
              type="button"
              onClick={() => {
                setText('');
                setPlan(null);
                setEmpty(false);
                textareaRef.current?.focus();
              }}
              className="focus-ring inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold text-white/70 hover:text-white"
            >
              {t('tryBubaly.clear')}
            </button>
          ) : null}
        </div>
      </form>

      {/* Results */}
      <div aria-live="polite" aria-atomic="false" className="showcase-card min-w-0 p-5 sm:p-6">
        {!plan ? (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 text-center">
            <span aria-hidden="true" className="grid h-12 w-12 place-items-center rounded-2xl bg-violet-500/12 text-violet-300">
              <Sparkles className="h-6 w-6" />
            </span>
            <p className="max-w-sm text-sm leading-6 text-white/65">{t('tryBubaly.resultsEmpty')}</p>
          </div>
        ) : (
          <div>
            <h3 className="text-lg font-bold text-white">{t('tryBubaly.resultsTitle')}</h3>
            <div className="mt-5 grid gap-6 sm:grid-cols-2">
              {groups.calendar.length > 0 ? (
                <Group icon={CalendarDays} title={t('tryBubaly.group.calendar')} count={groups.calendar.length}>
                  {groups.calendar.map((item) => <ItemRow key={item.id} item={item} f={f} t={t} />)}
                </Group>
              ) : null}
              {groups.tasks.length > 0 ? (
                <Group icon={BellRing} title={t('tryBubaly.group.tasks')} count={groups.tasks.length}>
                  {groups.tasks.map((item) => <ItemRow key={item.id} item={item} f={f} t={t} />)}
                </Group>
              ) : null}
              {groups.groceries.length > 0 ? (
                <Group icon={ShoppingBasket} title={t('tryBubaly.group.groceries')} count={groups.groceries.length}>
                  {groups.groceries.map((item) => <ItemRow key={item.id} item={item} f={f} t={t} />)}
                </Group>
              ) : null}
              {groups.parent.length > 0 ? (
                <Group icon={ShieldCheck} tone="amber" title={t('tryBubaly.group.parent')} hint={t('tryBubaly.group.parentHint')} count={groups.parent.length}>
                  {groups.parent.map((item) => <ItemRow key={item.id} item={item} f={f} t={t} showKind />)}
                </Group>
              ) : null}
              {plan.questions.length > 0 ? (
                <Group icon={HelpCircle} tone="sky" title={t('tryBubaly.group.questions')} hint={t('tryBubaly.group.questionsHint')} count={plan.questions.length}>
                  {plan.questions.map((q, i) => (
                    <li key={`${q.kind}-${i}`} className="rounded-xl border border-sky-300/20 bg-sky-500/[0.06] px-4 py-3 text-sm leading-6 text-white/90">
                      {questionText(q, f, t)}
                    </li>
                  ))}
                </Group>
              ) : null}
            </div>

            {plan.notes.length > 0 ? (
              <details className="mt-5 text-xs text-white/60">
                <summary className="focus-ring cursor-pointer rounded font-semibold text-white/70">
                  {t('tryBubaly.notesTitle', { count: plan.notes.length })}
                </summary>
                <ul className="mt-2 space-y-1 pl-4">
                  {plan.notes.map((note, i) => (
                    <li key={i} className="list-disc break-words">{note}</li>
                  ))}
                </ul>
              </details>
            ) : null}

            {hasSavable ? (
              <div className="mt-6 rounded-2xl border border-violet-300/25 bg-violet-500/[0.08] p-4 sm:p-5">
                <p className="text-sm font-bold text-white">{t('tryBubaly.ctaTitle')}</p>
                <p className="mt-1 text-xs leading-5 text-white/70">{t('tryBubaly.ctaNote')}</p>
                <Link
                  href="/signup?from=try"
                  onClick={save}
                  className="focus-ring mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-6 text-sm font-semibold text-brand-fg shadow-glow transition hover:brightness-95 xs:w-auto"
                >
                  {t('tryBubaly.cta')}
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

/** The homepage section: heading, intro and the preview itself. */
export function TryBubalySection() {
  const t = useTranslations();
  return (
    <section id="try-bubaly" aria-labelledby="try-bubaly-title" className="scroll-mt-24">
      <div className="max-w-3xl">
        <p className="text-xs font-bold uppercase tracking-[.17em] text-violet-300">{t('tryBubaly.eyebrow')}</p>
        <h2 id="try-bubaly-title" className="mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-5xl">{t('tryBubaly.title')}</h2>
        <p className="mt-4 max-w-2xl text-pretty text-base leading-7 text-white/75">{t('tryBubaly.intro')}</p>
      </div>
      <div className="mt-8">
        <TryBubaly />
      </div>
    </section>
  );
}
