'use client';

// Universal ⌘K command bar (Friction Backlog #2). A global natural-language
// entry point on every screen: type anything and Enter routes it —
//   • a page name → jump there              (NAV_CATALOG fuzzy match)
//   • a household record → open it          (searchRecordsAction, debounced)
//   • "remind me to…", "add milk…"          → capture a real row (saveCapture)
//   • anything else                         → ask Bubaly (POST /api/ai/requests)
// Reuses the exact ranking (lib/command-bar/route) + capture engine Voice
// Control uses, so there's one parser, not three. The router's assistant
// fallback is presented here as a `request`: the concierge files it with the
// page the person is on as context and lands them on the run page, or shows
// the answer as a toast. Opens on ⌘K / Ctrl+K (and a "/" press when nothing
// is focused); Esc/scrim closes; ↑/↓ + Enter navigate.
//
// RECORDS: the bar used to read as a household search box and match only nav
// labels — typing "furnace warranty" offered to ask the assistant about it
// rather than showing the warranty. The lookup runs under the caller's RLS
// through a server action, debounced, and its failure is SHOWN ("couldn't
// search your records") rather than rendered as no matches: a palette that
// silently drops a failed read teaches people their house is empty.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
import { Search, CornerDownLeft, Compass, Sparkles, ListPlus, Wand2, FileSearch } from 'lucide-react';
import { useApp } from './app-context';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/toast';
import { describeDbError } from '@/lib/supabase/errors';
import { saveCapture, undoCapture } from '@/lib/capture/save';
import { NAV_CATALOG } from '@/lib/constants/navigation';
import { navLabel } from '@/lib/i18n/nav-label';
import { MIN_RECORD_QUERY, routeCommand, type CommandRecord, type CommandResult } from '@/lib/command-bar/route';
import { kindLabelKey } from '@/lib/search/rank';
import { searchRecordsAction } from '@/app/(app)/dashboard/search/actions';
import { submitAIRequest } from '@/lib/ai/chat-request';
import { moduleFromPathname } from '@/lib/concierge/suggested-prompts';
import { MicButton } from '@/components/voice/mic-button';
import { useLockBodyScroll } from '@/lib/hooks/use-lock-body-scroll';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock } from '@/components/i18n/use-format';
import { useDialogBehavior } from '@/lib/a11y/use-dialog-behavior';

// The router works on English identifiers; what a person reads comes from the
// catalogue. Nav items are matched on their translated label, so a German
// family finds the pantry by typing "Vorrat".
const CAPTURE_KEYS: Record<string, string> = {
  task: 'voiceModule.routeTask', note: 'voiceModule.routeNote', event: 'voiceModule.routeEvent', shopping: 'voiceModule.routeShopping',
};
const INTENT_KEYS: Record<string, string> = {
  check_availability: 'commandBarIntent.checkAvailability', start_life_event: 'commandBarIntent.startLifeEvent',
  plan_event: 'commandBarIntent.planEvent', make_decision: 'commandBarIntent.makeDecision',
  check_readiness: 'commandBarIntent.checkReadiness', plan_move: 'commandBarIntent.planMove',
  plan_trip: 'commandBarIntent.planEvent', prep_for: 'commandBarIntent.prepFor', plan_meals: 'commandBarIntent.planMeals',
};

/** The router's results plus the concierge request the bar offers in place of the assistant hand-off. */
export type CommandBarResult = Exclude<CommandResult, { kind: 'assistant' }> | { kind: 'request'; text: string; label: string };

/** Navigation, captures and reasoning intents pass through untouched; the assistant fallback becomes a request. */
export function toCommandBarResults(results: CommandResult[]): CommandBarResult[] {
  return results.map((r) => (r.kind === 'assistant' ? { kind: 'request', text: r.query, label: `Ask Bubaly: “${r.query}”` } : r));
}

/** How much of an inline answer fits in a toast; a longer one stays in the bar, in full. */
const TOAST_ANSWER_CHARS = 160;

/** Keystrokes settle before the household fan-out runs; one round trip per pause, not per letter. */
const RECORD_DEBOUNCE_MS = 220;

export function CommandBar() {
  const clock = useFamilyClock();
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const { familyId, userId, selfMember } = useApp();
  const { success, error: toastError, toast } = useToast();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [records, setRecords] = useState<CommandRecord[]>([]);
  const [recordsFailed, setRecordsFailed] = useState(false);
  // An inline answer too long for a toast. Answers and recommendations come
  // back with no run and no redirect, so there is no page that shows them: the
  // bar is the only place the whole answer can be read.
  const [answer, setAnswer] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const navItems = useMemo(() => NAV_CATALOG.map((n) => ({ href: n.href, label: navLabel(t, n.label) })), [t]);
  const results = useMemo(
    () => (open ? toCommandBarResults(routeCommand(query, navItems, new Date(), records)) : []),
    [open, query, records, navItems],
  );
  const labelOf = useCallback((r: CommandBarResult): string => {
    switch (r.kind) {
      case 'search': return t('commandBar.seeAllResultsFor', { query: r.query });
      case 'request': return t('commandBar.askBubaly', { query: r.text });
      case 'capture': return t('commandBar.routeWithText', { route: CAPTURE_KEYS[r.captureKind] ? t(CAPTURE_KEYS[r.captureKind]) : r.captureKind, text: r.text });
      case 'intent': return INTENT_KEYS[r.intent] ? t(INTENT_KEYS[r.intent]) : r.label;
      default: return r.label;
    }
  }, [t]);

  // Household records for the current query. Debounced, and every response is
  // matched against the query that asked for it — a slow fan-out landing after
  // the person has typed more must not repopulate the list with stale rows.
  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < MIN_RECORD_QUERY) { setRecords([]); setRecordsFailed(false); return; }
    let cancelled = false;
    const timer = setTimeout(() => {
      void searchRecordsAction(q)
        .then((result) => {
          if (cancelled) return;
          if (!result.ok) {
            // Fail closed: no rows, and the bar says the lookup failed rather
            // than implying the household holds nothing like this.
            console.error('[command-bar] household record search failed', result.error);
            setRecords([]);
            setRecordsFailed(true);
            return;
          }
          setRecords(result.records);
          setRecordsFailed(false);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          console.error('[command-bar] household record search failed', error);
          setRecords([]);
          setRecordsFailed(true);
        });
    }, RECORD_DEBOUNCE_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, query]);

  // Lock the page behind the command palette so mobile touch-scroll stays in the
  // overlay instead of dragging the underlying page.
  useLockBodyScroll(open);

  // Global open shortcut: ⌘K / Ctrl+K anywhere; "/" only when not already typing.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === 'k') { e.preventDefault(); setOpen((v) => !v); return; }
      if (e.key === '/' && !open) {
        const el = document.activeElement as HTMLElement | null;
        const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
        if (!typing) { e.preventDefault(); setOpen(true); }
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => { if (open) { setQuery(''); setActive(0); setRecords([]); setRecordsFailed(false); setAnswer(null); setTimeout(() => inputRef.current?.focus(), 0); } }, [open]);
  useEffect(() => { setActive(0); setAnswer(null); }, [query]);

  const run = useCallback(async (r: CommandBarResult | undefined) => {
    if (!r || busy) return;
    // navigate / record / search all resolve to an existing route — a record's
    // href is the page that already shows it, never one search invented.
    if (r.kind === 'navigate' || r.kind === 'intent' || r.kind === 'record' || r.kind === 'search') {
      setOpen(false); router.push(r.href); return;
    }
    if (r.kind === 'request') {
      // Ask Bubaly: the page the person is on is the request's context.
      setBusy(true);
      try {
        const moduleName = moduleFromPathname(pathname);
        const result = await submitAIRequest({ text: r.text, context: moduleName ? { module: moduleName } : null });
        if (!result.ok) { toastError(result.error); return; }
        const data = result.data;
        if (data.redirect) {
          setOpen(false);
          success(data.outcome === 'clarification' ? 'Bubaly has a question for you.' : 'Bubaly is on it.');
          router.push(data.redirect);
        } else if (data.summary.length <= TOAST_ANSWER_CHARS) {
          setOpen(false);
          toast(data.summary, 'info');
        } else {
          // A long answer has no page to go to (no run, no redirect), so it is
          // shown here in full rather than cut off in a toast.
          setAnswer(data.summary);
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    // capture → write a real row, with Undo (saveCapture returns the result or throws)
    setBusy(true);
    try {
      const res = await saveCapture(createClient(), { kind: r.captureKind, text: r.text, familyId, userId, memberId: selfMember?.id ?? null, timeZone: clock.timeZone });
      setOpen(false);
      success(
        res.count > 1 ? t('commandBar.itemsAdded', { count: res.count }) : labelOf(r),
        { label: t('commandBar.undo'), onClick: () => { void undoCapture(createClient(), res.undo).then(() => success(t('commandBar.undone'))).catch(() => toastError(t('commandBar.couldNotUndo'))); } },
      );
    } catch (err) {
      toastError(describeDbError(err, t('commandBar.couldNotSaveThat')));
    } finally {
      setBusy(false);
    }
  }, [busy, router, pathname, familyId, userId, selfMember, success, toast, toastError, t, labelOf, clock.timeZone]);

  // Speaking fills the bar rather than firing blind: the same ranked list a
  // typed query produces is shown, so the person still chooses the outcome.
  const onTranscript = useCallback((spoken: string) => {
    setQuery(spoken);
    setActive(0);
    inputRef.current?.focus();
  }, []);

  // Escape, the Tab trap and focus restore. The palette already moved focus to
  // its input on open, but Tab walked straight out into the page behind it —
  // which the markup below tells assistive technology is inert. Escape moves to
  // the document listener so it still fires once focus has left the input.
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBar = useCallback(() => setOpen(false), []);
  useDialogBehavior(dialogRef, open, { onClose: closeBar });

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); void run(results[active]); }
  }

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[95] flex items-start justify-center p-4 pt-[12vh]">
      <div className="overlay-scrim absolute inset-0 backdrop-blur-sm animate-fade-in" onClick={() => setOpen(false)} aria-hidden />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('commandBar.commandBar')}
        className="relative z-10 w-full max-w-xl overflow-hidden rounded-2xl popover-surface shadow-glass animate-fade-in"
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-2 border-b border-border px-4 focus-within:ring-2 focus-within:ring-inset focus-within:ring-brand">
          <Search className="h-4 w-4 shrink-0 text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('commandBar.searchAddATaskOrAsk')}
            aria-label={t('commandBar.commandInput')}
            className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted"
          />
          <MicButton size="sm" disabled={busy} onTranscript={onTranscript} onError={(m) => { if (m) toastError(m); }} />
          <kbd className="hidden shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted sm:block">esc</kbd>
        </div>

        {answer && (
          <p role="status" className="max-h-[40vh] overflow-y-auto whitespace-pre-wrap border-b border-border px-4 py-3 text-sm">
            {answer}
          </p>
        )}

        {query.trim() === '' ? (
          <p className="px-4 py-6 text-center text-xs text-muted">{t('commandBar.jumpToAPageCapture')}</p>
        ) : (
          <>
            {recordsFailed && (
              <p role="status" className="border-b border-border px-4 py-2 text-xs text-danger">
                {t('commandBar.couldNotSearchYourRecords')}
              </p>
            )}
            <ul className="max-h-[52vh] overflow-y-auto py-1">
              {results.map((r, i) => {
                const Icon = r.kind === 'navigate' ? Compass
                  : r.kind === 'request' ? Sparkles
                    : r.kind === 'intent' ? Wand2
                      : r.kind === 'record' ? FileSearch
                        : r.kind === 'search' ? Search : ListPlus;
                const label = labelOf(r);
                return (
                  <li key={`${r.kind}-${i}`}>
                    <button
                      type="button"
                      onMouseEnter={() => setActive(i)}
                      onClick={() => void run(r)}
                      disabled={busy}
                      className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm ${i === active ? 'bg-elevated' : ''}`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${r.kind === 'request' || r.kind === 'intent' ? 'text-brand-text' : 'text-muted'}`} />
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {/* Evidence on a record row: what kind it is and when it is dated. */}
                      {r.kind === 'record' && (
                        <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted">
                          <span className="rounded-full border border-border px-1.5 py-0.5">{t(kindLabelKey(r.recordKind))}</span>
                          {r.occurredAt && <span>{clock.dayKeyOf(r.occurredAt)}</span>}
                        </span>
                      )}
                      {i === active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
