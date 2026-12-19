'use client';

// Paperwork Inbox — mobile-first triage for family paperwork. Status filter
// chips, urgency-ranked cards with the AI-extracted action items, one-tap
// materialization (calendar event / reminder), and a paste-to-capture composer.
import { useMemo, useRef, useState, useTransition } from 'react';
import {
  Inbox, FileSignature, School, Stethoscope, Trophy, Receipt, PartyPopper,
  FileText, Plus, Check, CalendarPlus, BellPlus, Archive, RotateCcw, CalendarCheck,
  AlertTriangle, Clock, Loader2, X, Sparkles, Copy,
} from 'lucide-react';
import type { Tables, Json } from '@/lib/database.types';
import type { PaperworkAction, PaperworkKind, PaperworkReader } from '@/lib/paperwork/triage';
import { paperworkActionLine, paperworkKindLabel, paperworkSummary, paperworkSummaryFacts } from '@/lib/paperwork/triage';
import { isPaperworkExtractionPartial } from '@/lib/paperwork/extraction';
import {
  addPaperworkAction, materializePaperworkActionAction, setPaperworkStatusAction,
  draftPaperworkReplyAction,
} from '@/app/(app)/dashboard/paperwork/actions';
import { useToast } from '@/components/ui/toast';
import { useApp } from '@/components/app/app-context';
import { reportRefusal } from '@/lib/auth/step-up-client';
import { refusalForThrown } from '@/lib/actions/refusal';
import { cn } from '@/lib/utils/cn';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { DocumentCapture } from '@/components/capture/document-capture';
import { useRouter } from 'next/navigation';

function draftFromMeta(meta: Json): string | null {
  return meta && typeof meta === 'object' && !Array.isArray(meta)
    ? (typeof (meta as Record<string, unknown>).draft_reply === 'string' ? (meta as Record<string, string>).draft_reply : null)
    : null;
}

type Item = Tables<'paperwork_items'>;
type StoredAction = PaperworkAction & { materialized_as: string | null; materialized_id: string | null };

const KIND_ICON: Record<PaperworkKind, typeof FileText> = {
  permission_slip: FileSignature,
  school_notice: School,
  medical_form: Stethoscope,
  sports: Trophy,
  bill_or_payment: Receipt,
  event_flyer: PartyPopper,
  // Triage recognises these two; `paperwork_items.kind` stores them as
  // bill_or_payment / event_flyer (0169's CHECK), so a row never carries them
  // today — but the map is exhaustive so the day the column widens, the icon
  // is already here rather than crashing on an undefined component.
  receipt: Receipt,
  reservation: CalendarCheck,
  other: FileText,
};

const FILTERS = [
  { key: 'needs_action', labelKey: 'paperworkModule.filter.needsAction' },
  { key: 'in_progress', labelKey: 'paperworkModule.filter.inProgress' },
  { key: 'done', labelKey: 'paperworkModule.filter.done' },
  { key: 'archived', labelKey: 'paperworkModule.filter.archived' },
] as const;

const URGENCY_RANK: Record<string, number> = { urgent: 0, soon: 1, normal: 2 };

function parseActions(j: Json): StoredAction[] {
  return Array.isArray(j) ? (j as unknown as StoredAction[]) : [];
}

/** `ownOnly`: the viewer reads only the paperwork they added (the held 0514). */
export function PaperworkModule({ items, ownOnly = false }: { items: Item[]; ownOnly?: boolean }) {
  const t = useTranslations();
  // The row's stored `summary` is an en-US record; the card re-renders it, and
  // each action's amount, for the member looking at it (I18N-003).
  const reader: PaperworkReader = { locale: useLocale().code, t };
  const router = useRouter();
  // A guest is view-only (roles.ts, 0464): every action below refuses one, so
  // the inbox does not offer a guest what it would only refuse. Reading a
  // reply that was drafted earlier is not a write and stays.
  const readOnly = useApp().role === 'guest';
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('needs_action');
  const [composerOpen, setComposerOpen] = useState(false);
  const composerToggle = useRef<HTMLButtonElement>(null);
  const [pending, startTransition] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [openDraft, setOpenDraft] = useState<string | null>(null);
  const { success, error: toastError } = useToast();

  const draftReply = (itemId: string) => {
    setBusyKey(`draft:${itemId}`);
    startTransition(async () => {
      // The draft action answers its refusals, but the call itself can still
      // throw (the session ended, the request never arrived). Uncaught, that
      // skipped `setBusyKey(null)`: the button read "Drafting…", disabled, for
      // good, and nothing was said — as materialize and setStatus once did.
      try {
        const res = await draftPaperworkReplyAction(itemId);
        if (res.ok) { setDrafts((d) => ({ ...d, [itemId]: res.draft })); setOpenDraft(itemId); success(t('paperworkModule.aiDraftedAReply')); }
        // A refusal for the two-step code carries `stepUp`; reportRefusal shows
        // the sentence and takes the family to the code page, and back here.
        else reportRefusal(res, toastError);
      } catch (err) {
        toastError(err instanceof Error && err.message ? err.message : t('globalError.somethingWentWrong'));
      } finally {
        setBusyKey(null);
      }
    });
  };
  const copyDraft = async (text: string) => {
    try { await navigator.clipboard.writeText(text); success(t('paperworkModule.copied')); } catch { toastError(t('paperworkModule.couldNotCopy')); }
  };

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const it of items) c[it.status] = (c[it.status] ?? 0) + 1;
    return c;
  }, [items]);

  const visible = useMemo(
    () => items
      .filter((it) => it.status === filter)
      .sort((a, b) =>
        (URGENCY_RANK[a.urgency] ?? 2) - (URGENCY_RANK[b.urgency] ?? 2)
        || (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999')),
    [items, filter],
  );

  const materialize = (itemId: string, actionIndex: number) => {
    setBusyKey(`${itemId}:${actionIndex}`);
    startTransition(async () => {
      // These actions THROW on a write that errors, and ANSWER `{ ok: false }`
      // for a write the database filtered or a stamp-back that did not land,
      // with `stepUp` when the session needs its two-step code first. Without the catch the
      // throw skipped `setBusyKey(null)`, so the button span forever while the
      // reason — often a translated "only a parent can…" — went nowhere; and
      // without reportRefusal a step-up refusal was a toast with nowhere to go.
      try {
        const res = await materializePaperworkActionAction({ itemId, actionIndex });
        if (!res.ok) reportRefusal(res, toastError);
      } catch (err) {
        toastError(err instanceof Error && err.message ? err.message : t('globalError.somethingWentWrong'));
      } finally {
        setBusyKey(null);
      }
    });
  };

  const setStatus = (itemId: string, status: 'needs_action' | 'done' | 'archived') => {
    setBusyKey(itemId);
    startTransition(async () => {
      try {
        const res = await setPaperworkStatusAction({ itemId, status });
        if (!res.ok) reportRefusal(res, toastError);
      } catch (err) {
        toastError(err instanceof Error && err.message ? err.message : t('globalError.somethingWentWrong'));
      } finally {
        setBusyKey(null);
      }
    });
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black sm:text-3xl">
            <Inbox className="h-6 w-6 text-brand-text" /> {t('paperwork.paperworkInbox')}
          </h1>
          <p className="mt-1 max-w-xl text-sm text-muted">{t('paperworkModule.pasteAnySlipFormOr')}</p>
          {ownOnly && <p className="mt-1 max-w-xl text-xs text-muted">{t('householdMoney.onlyWhatYouAdded')}</p>}
        </div>
        {!readOnly && <button
          ref={composerToggle}
          onClick={() => setComposerOpen((v) => !v)}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-brand-fg transition hover:brightness-95 coarse:min-h-11"
        >
          {composerOpen ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          {composerOpen ? 'Close' : 'Add paperwork'}
        </button>}
      </header>

      {/* Composer */}
      {composerOpen && <div className="mt-4 space-y-4">
        <DocumentCapture onSaved={() => { setFilter('needs_action'); router.refresh(); }} />
        <a className="my-3 block text-sm text-brand-text underline" href="/capture/link">{t('documentLink.title')}</a>
        {/* A save closes the composer around the focused submit; hand focus to
            the toggle that opened it rather than letting it fall to <body> —
            but only while that composer still holds it, so a late save never
            pulls focus from wherever the reader has gone since. A save from a
            composer already closed does neither: it must not close a new one.
            The letter is filed under Needs action, so that is the chip the
            inbox shows next, as a captured file's does: pasted from any other
            chip, it used to close the form onto a list the letter was not in. */}
        <Composer onDone={(ownsFocus) => { setComposerOpen(false); setFilter('needs_action'); if (ownsFocus) composerToggle.current?.focus(); }} />
      </div>}

      {/* Filter chips */}
      <div className="mt-5 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={cn(
              'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition coarse:min-h-11',
              filter === f.key
                ? 'border-brand bg-brand/15 text-brand-text'
                : 'border-border text-muted hover:bg-elevated',
            )}
          >
            {t(f.labelKey)}
            {(counts[f.key] ?? 0) > 0 && (
              <span className={cn('rounded-full px-1.5 text-[10px]', filter === f.key ? 'bg-brand/20' : 'bg-elevated')}>
                {counts[f.key]}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* List */}
      <div className="mt-4 space-y-3">
        {visible.length === 0 && (
          <p className="rounded-2xl border border-border bg-surface p-6 text-center text-sm text-muted">
            {filter === 'needs_action'
              ? 'Inbox zero 🎉 — nothing needs your signature, payment, or reply.'
              : 'Nothing here yet.'}
          </p>
        )}
        {visible.map((it) => {
          const Icon = KIND_ICON[(it.kind as PaperworkKind)] ?? FileText;
          const actions = parseActions(it.actions);
          const partial = isPaperworkExtractionPartial(it.meta);
          const busyItem = busyKey === it.id;
          return (
            <article key={it.id} id={`paperwork-${it.id}`} className={cn(
              'scroll-mt-24 rounded-2xl border p-4 transition',
              it.urgency === 'urgent' && it.status === 'needs_action'
                ? 'border-rose-400/40 bg-rose-500/[0.05]'
                : 'border-border bg-surface',
            )}>
              <div className="flex items-start gap-3">
                <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/[0.04] ring-1 ring-white/10">
                  <Icon className="h-5 w-5 text-brand-text" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold">{it.title}</h3>
                    <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted">
                      {paperworkKindLabel(it.kind, reader)}
                    </span>
                    {it.urgency === 'urgent' && it.status === 'needs_action' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                        <AlertTriangle className="h-2.5 w-2.5" /> {t('paperwork.urgent')}
                      </span>
                    )}
                    {!partial && it.due_on && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                        <Clock className="h-2.5 w-2.5" /> {t('paperworkTriage.due', { date: it.due_on })}
                      </span>
                    )}
                  </div>
                  {!partial && it.summary && (
                    <p className="mt-1 text-xs text-muted">
                      {paperworkSummary(paperworkSummaryFacts(it), reader)}
                      {it.sender ? ` · ${t('paperworkTriage.from', { sender: it.sender })}` : ''}
                    </p>
                  )}
                  {partial && (
                    <div className="mt-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-300">
                      <p role="note">{t('paperwork.partialExtractionWarning')}</p>
                      {it.raw_text && (
                        <details className="mt-2">
                          <summary className="cursor-pointer font-semibold">{t('paperwork.viewCapturedExcerpt')}</summary>
                          <p className="mt-2 whitespace-pre-wrap break-words text-fg/90">{it.raw_text}</p>
                        </details>
                      )}
                    </div>
                  )}

                  {/* Extracted actions */}
                  {!partial && it.status !== 'archived' && actions.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      {actions.map((a, i) => {
                        const done = Boolean(a.materialized_id);
                        const busy = busyKey === `${it.id}:${i}`;
                        const isEvent = a.kind === 'schedule' || a.kind === 'rsvp';
                        return (
                          <div key={i} className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-bg/40 px-3 py-2">
                            <span className={cn('min-w-0 flex-1 truncate text-xs', done ? 'text-muted line-through' : 'text-fg')}>
                              {paperworkActionLine(a, reader)}
                            </span>
                            {done ? (
                              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-emerald-400">
                                <Check className="h-3 w-3" /> {a.materialized_as === 'calendar_event' ? 'On calendar' : 'Reminder set'}
                              </span>
                            ) : !readOnly && (
                              <button
                                onClick={() => materialize(it.id, i)}
                                disabled={pending && busy}
                                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-brand/15 px-2.5 text-[11px] font-bold text-brand-text transition hover:bg-brand/25 disabled:opacity-60 coarse:min-h-11"
                              >
                                {busy ? <Loader2 className="h-3 w-3 animate-spin" />
                                  : isEvent ? <CalendarPlus className="h-3 w-3" /> : <BellPlus className="h-3 w-3" />}
                                {isEvent ? 'Add to calendar' : 'Remind me'}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* AI-drafted reply — "fill it out for me" */}
                  {!partial && it.status !== 'archived' && (() => {
                    const draft = drafts[it.id] ?? draftFromMeta(it.meta);
                    const drafting = busyKey === `draft:${it.id}`;
                    if (readOnly && !draft) return null;
                    return (
                      <div className="mt-3">
                        <button
                          onClick={() => (draft && openDraft !== it.id ? setOpenDraft(it.id) : draft ? setOpenDraft(null) : draftReply(it.id))}
                          disabled={drafting}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-violet-400/30 bg-violet-500/10 px-3 text-xs font-bold text-violet-300 transition hover:bg-violet-500/20 disabled:opacity-60 coarse:min-h-11"
                        >
                          {drafting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                          {drafting ? 'Drafting…' : draft ? (openDraft === it.id ? 'Hide AI reply' : 'View AI reply') : 'Draft reply with AI'}
                        </button>
                        {draft && openDraft === it.id && (
                          <div className="mt-2 rounded-xl border border-violet-400/20 bg-violet-500/[0.04] p-3">
                            <p className="whitespace-pre-wrap text-xs leading-relaxed text-fg/90">{draft}</p>
                            <button onClick={() => copyDraft(draft)}
                              className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-violet-300 hover:underline">
                              <Copy className="h-3 w-3" /> {t('paperwork.copyReply')}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Row actions */}
                  {!readOnly && <div className="mt-3 flex items-center gap-2">
                    {it.status !== 'done' && it.status !== 'archived' && (
                      <button onClick={() => setStatus(it.id, 'done')} disabled={busyItem}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-muted transition hover:bg-elevated disabled:opacity-60 coarse:min-h-11">
                        <Check className="h-3.5 w-3.5" /> {t('paperwork.markDone')}
                      </button>
                    )}
                    {it.status !== 'archived' ? (
                      <button onClick={() => setStatus(it.id, 'archived')} disabled={busyItem}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-muted transition hover:bg-elevated disabled:opacity-60 coarse:min-h-11">
                        <Archive className="h-3.5 w-3.5" /> {t('paperwork.archive')}
                      </button>
                    ) : (
                      <button onClick={() => setStatus(it.id, 'needs_action')} disabled={busyItem}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-muted transition hover:bg-elevated disabled:opacity-60 coarse:min-h-11">
                        <RotateCcw className="h-3.5 w-3.5" /> {t('paperwork.reopen')}
                      </button>
                    )}
                  </div>}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

function Composer({ onDone }: { onDone: (ownsFocus: boolean) => void }) {
  const t = useTranslations();
  const { error: toastError } = useToast();
  const [pending, startTransition] = useTransition();
  // Refuses a second submit while one is in flight: the submit stays focusable
  // (aria-disabled, not disabled), so it no longer blocks one natively.
  const submitting = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  // Whether this composer still holds the focus: it is mounted and focus is
  // inside it, or has fallen to <body> as its submit went away.
  const ownsFocus = () => {
    const active = document.activeElement;
    return !!form.current?.isConnected && (!active || active === document.body || form.current.contains(active));
  };
  // A save closes only the composer that sent it, never one opened since.
  const saved = () => { if (form.current?.isConnected) onDone(ownsFocus()); };

  return (
    <form
      ref={form}
      onSubmit={(e) => {
        // Submitted here rather than through `action`: React resets a form's
        // fields when its action settles, refused or not, which wiped a pasted
        // letter the server had just refused. The composer closes on success,
        // so what was typed only stays when there is a reason to keep it.
        e.preventDefault();
        if (submitting.current) return;
        // Native `required` accepts a paste of only spaces, which the action
        // trims to nothing and answers ok without saving. Treat it as the empty
        // paste it is, so the browser refuses it the same way.
        const field = e.currentTarget.elements.namedItem('text');
        if (field instanceof HTMLTextAreaElement && !field.value.trim()) {
          field.value = '';
          field.reportValidity();
          return;
        }
        const fd = new FormData(e.currentTarget);
        startTransition(async () => {
          submitting.current = true;
          // A throw here used to leave the form open with nothing said; a
          // step-up refusal is answered, not thrown, and goes to the code page.
          // Production redacts a thrown action's message, so it is read with
          // refusalForThrown, as useActionError does.
          try {
            const res = await addPaperworkAction(fd);
            if (!res.ok) { reportRefusal(res, toastError); return; }
            saved();
          }
          catch (err) {
            const refusal = refusalForThrown(err, process.env.NODE_ENV === 'production');
            toastError(refusal
              ? t(`actionRefusal.${refusal}`)
              : err instanceof Error && err.message ? err.message : t('globalError.somethingWentWrong'));
          }
          finally { submitting.current = false; }
        });
      }}
      className="mt-4 rounded-2xl border border-brand/30 bg-brand/[0.05] p-4"
    >
      <label htmlFor="pw-text" className="text-xs font-bold uppercase tracking-wide text-muted">
        {t('paperwork.pasteThePaperworkText')}
      </label>
      <textarea
        id="pw-text"
        name="text"
        required
        rows={5}
        placeholder={'e.g. "Field trip to the Science Museum — please sign and return the permission slip with the $12 fee by March 3rd…"'}
        className="mt-2 w-full rounded-xl border border-border bg-bg p-3 text-sm text-fg outline-none ring-brand/50 placeholder:text-muted focus:ring-2"
      />
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <input
          name="sender"
          placeholder={t('paperwork.fromSchoolCoachClinicOptional')}
          className="h-10 flex-1 rounded-xl border border-border bg-bg px-3 text-sm text-fg outline-none ring-brand/50 placeholder:text-muted focus:ring-2"
        />
        {/* aria-disabled, not disabled: a natively disabled submit drops the
            keyboard focus that pressed it to <body> while the action runs. */}
        <button
          type="submit"
          aria-disabled={pending || undefined}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-bold text-brand-fg transition hover:brightness-95 aria-disabled:opacity-60 coarse:min-h-11"
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          {t('paperwork.triageIt')}
        </button>
      </div>
    </form>
  );
}
