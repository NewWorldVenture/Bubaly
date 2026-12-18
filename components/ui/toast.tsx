'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePlural, useTranslations } from '@/components/i18n/locale-provider';
import { CheckCircle2, AlertTriangle, ChevronDown, Info, X } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useMediaQuery } from '@/lib/hooks/use-media-query';
import { localizeDbErrorText } from '@/lib/supabase/errors';

type ToastTone = 'success' | 'error' | 'info';
/** Optional one-tap action shown in the toast, e.g. "Undo". */
export type ToastAction = { label: string; onClick: () => void };
type Toast = { id: number; tone: ToastTone; message: string; action?: ToastAction };

type ToastApi = {
  toast: (message: string, tone?: ToastTone, action?: ToastAction) => void;
  success: (message: string, action?: ToastAction) => void;
  error: (message: string, action?: ToastAction) => void;
};

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within <ToastProvider>');
  return ctx;
}

const ICONS = {
  success: CheckCircle2,
  error: AlertTriangle,
  info: Info,
} as const;

/** Native haptic tap alongside a toast (Capacitor shell only; web no-ops).
 *  Toasts fire exactly on the app's key actions, so this one hook gives every
 *  save/approve/error a physical acknowledgment without per-module wiring. */
function hapticFor(tone: ToastTone) {
  void (async () => {
    try {
      const { Capacitor } = await import('@capacitor/core');
      if (!Capacitor.isNativePlatform()) return;
      const { Haptics, NotificationType } = await import('@capacitor/haptics');
      if (tone === 'info') return;
      await Haptics.notification({ type: tone === 'success' ? NotificationType.Success : NotificationType.Error });
    } catch {
      // No haptics engine — silence is fine.
    }
  })();
}

/** How long a toast stays, by whether it carries an action to take.
 *  Exported so the guard test asserts against the real window rather than a
 *  copy of these numbers that can drift away from them. */
export const LIFETIME = { action: 7000, plain: 4200 } as const;

const windowFor = (t: Toast) => (t.action ? LIFETIME.action : LIFETIME.plain);

/**
 * Below lg the notices form a queue rather than a stack (A11Y-001, approved on
 * #778): three notices stacked over a phone's page covered its own controls
 * (at 360px, "Add First Contact" and the contact dialog's relationship chips).
 * In queue mode one notice shows at a time, the newest not yet dismissed;
 * older ones wait in arrival order with no clock running and each gets a full
 * window when it shows; "+N" expands the whole stack, so every Dismiss and Undo
 * stays reachable by pointer and keyboard. From lg nothing changes.
 */
export const QUEUE_QUERY = '(max-width: 1023px)';

/** The id of the notice a node is in, or null (the "+N" button, or nothing). */
function noticeIdOf(node: EventTarget | null | undefined): number | null {
  const card = (node as Element | null | undefined)?.closest?.('[data-toast-id]');
  const id = card ? Number(card.getAttribute('data-toast-id')) : Number.NaN;
  return Number.isFinite(id) ? id : null;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const tr = useTranslations();
  const plural = usePlural();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);
  // Queue mode (below lg) and whether its "+N" list is open. Read through refs
  // by the callbacks below, which keep their identity across renders.
  const queueMode = useMediaQuery(QUEUE_QUERY);
  const [expanded, setExpanded] = useState(false);
  const queueRef = useRef(queueMode);
  queueRef.current = queueMode;
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  // Held by hover or focus on the stack (pauseAll / resumeAll).
  const paused = useRef(false);
  const hovered = useRef(false);
  const focusIn = useRef(false);
  // Where focus came from when it entered the stack, and which notice takes
  // it when the focused one is dismissed (focus recovery, below).
  const returnFocus = useRef<HTMLElement | null>(null);
  const recoverTo = useRef<number | null>(null);
  // Set only when a control holding focus is removed (a dismissed notice, an
  // unmounted "+N"), so recovery never mistakes an ordinary focus move — whose
  // blur React handles while focus is briefly on the page — for a lost one.
  const lostFocus = useRef(false);
  const moreFocused = useRef(false);
  // The notice whose control holds focus. Below lg it stays on screen even
  // when it is not the newest — a notice arriving, or the window crossing
  // below lg, must not hide the control the reader is on (it would keep focus
  // while visually hidden and out of the tab order).
  const [focusedId, setFocusedId] = useState<number | null>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  // The pending dismissal for each toast, so it can be PAUSED.
  //
  // WCAG 2.2.1 (Timing Adjustable): a time limit on content has to be
  // pausable, extendable or turn-off-able. This had none of the three — the
  // timer id was discarded at creation, so nothing could reach it. For an
  // ordinary toast that is a nuisance; for the three that carry "Undo" it is
  // the ONLY path back from a write that already happened (quick-capture, the
  // ⌘K bar, and voice capture all call undoCapture from here and nowhere
  // else), and the toast is rendered after {children}, so reaching that button
  // by keyboard means tabbing past the entire rest of the page first — inside
  // seven seconds.
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  // Only unmount owns this cleanup. Cleaning up on each list change would
  // restart clocks for notices that are already visible.
  useEffect(() => {
    const owned = timers.current;
    return () => {
      for (const pending of owned.values()) clearTimeout(pending);
      owned.clear();
    };
  }, []);

  const dismiss = useCallback((id: number) => {
    const pending = timers.current.get(id);
    if (pending) clearTimeout(pending);
    timers.current.delete(id);
    if (typeof document !== 'undefined' && stackRef.current?.querySelector(`[data-toast-id="${id}"]`)?.contains(document.activeElement)) {
      lostFocus.current = true;
    }
    setToasts((t) => {
      // If focus is on this notice, the one that takes its place takes focus.
      const at = t.findIndex((x) => x.id === id);
      recoverTo.current = (t[at + 1] ?? t[at - 1])?.id ?? null;
      return t.filter((x) => x.id !== id);
    });
  }, []);

  const schedule = useCallback((id: number, ms: number) => {
    const pending = timers.current.get(id);
    if (pending) clearTimeout(pending);
    timers.current.set(id, setTimeout(() => {
      timers.current.delete(id);
      setToasts((t) => t.filter((x) => x.id !== id));
    }, ms));
  }, []);

  /** Hold every toast open while the stack is hovered or holds focus. */
  const pauseAll = useCallback(() => {
    paused.current = true;
    for (const pending of timers.current.values()) clearTimeout(pending);
    timers.current.clear();
  }, []);

  /** Give each one a FULL window back, not the remainder: someone who paused to
   *  read or to tab towards Undo needs time to act, not the 300ms they had
   *  left. */
  const resumeAll = useCallback(() => {
    paused.current = false;
    setToasts((current) => {
      if (!queueRef.current) {
        for (const t of current) schedule(t.id, windowFor(t));
      } else if (!expandedRef.current && current.length) {
        // In queue mode only the notice on screen counts down.
        const newest = current[current.length - 1];
        schedule(newest.id, windowFor(newest));
      }
      return current;
    });
  }, [schedule]);

  /**
   * Leaving the stack by pointer or by focus. Below lg (and with "+N" open)
   * the stack stays held while the other way is still in it: the pointer
   * leaving does not start the clock under a focused Undo, nor blur under a
   * resting pointer. Only when neither is in it does an open list close and
   * the clock resume. (From lg, as before: either leaving resumes.)
   */
  const leave = useCallback((kind: 'pointer' | 'focus', next?: EventTarget | null) => {
    if (kind === 'pointer') hovered.current = false;
    if (kind === 'focus') {
      // Focus moving between the stack's own buttons is not leaving it.
      if (typeof Node !== 'undefined' && next instanceof Node && stackRef.current?.contains(next)) {
        setFocusedId(noticeIdOf(next));
        return;
      }
      focusIn.current = false;
      setFocusedId(null);
    }
    if (queueRef.current || expandedRef.current) {
      // Focus that went with a removed button left no blur behind: trust the
      // document over the flag where there is one.
      const stack = stackRef.current;
      const focusInside = focusIn.current
        && (typeof document === 'undefined' || !stack || stack.contains(document.activeElement));
      const stillHere = kind === 'pointer' ? focusInside : hovered.current;
      if (stillHere) return;
    }
    if (expandedRef.current) setExpanded(false);
    resumeAll();
  }, [resumeAll]);

  const push = useCallback((message: string, tone: ToastTone = 'info', action?: ToastAction) => {
    const id = ++counter.current;
    hapticFor(tone);
    setToasts((t) => [...t, { id, tone, message, action }]);
    // Enqueueing can precede a concurrent commit by an arbitrary amount. The
    // visibility effect below starts this notice's window only after it is on
    // screen, and keeps the previous visible notice's clock until that commit.
  }, []);

  // Keep the clocks matching what is on screen when the mode, the list or the
  // "+N" state changes: in queue mode the newest notice alone, unless held or
  // expanded; back from lg every notice, unless held, each with a full window.
  useEffect(() => {
    if (!queueMode) {
      if (!paused.current) for (const t of toasts) if (!timers.current.has(t.id)) schedule(t.id, windowFor(t));
      return;
    }
    const newest = toasts[toasts.length - 1];
    for (const [id, pending] of timers.current) {
      if (expanded || paused.current || id !== newest?.id) {
        clearTimeout(pending);
        timers.current.delete(id);
      }
    }
    if (newest && !expanded && !paused.current && !timers.current.has(newest.id)) schedule(newest.id, windowFor(newest));
    if (expanded && toasts.length <= 1) setExpanded(false);
  }, [queueMode, expanded, toasts, schedule]);

  // A focused Dismiss or Undo that takes its notice with it, or a focused "+N"
  // that goes with the mode or the list, leaves no blur behind: focus falls to
  // the page while the stack still holds it, and its clocks never resume.
  // After each change, if that is what happened, focus goes on to the notice
  // that took the removed one's place (else the newest on screen) — the reader
  // is still working through the stack — or, with none left, back to where it
  // came from, and the hold is released.
  useEffect(() => {
    if (moreFocused.current && !moreRef.current) {
      moreFocused.current = false;
      lostFocus.current = true;
    }
    if (!lostFocus.current) return;
    lostFocus.current = false;
    if (!focusIn.current || typeof document === 'undefined') return;
    const stack = stackRef.current;
    if (!stack || stack.contains(document.activeElement)) return;
    const shown = Array.from(stack.querySelectorAll<HTMLElement>('[data-toast]:not([data-queued])'));
    const card = shown.find((c) => Number(c.getAttribute('data-toast-id')) === recoverTo.current) ?? shown[shown.length - 1];
    recoverTo.current = null;
    const next = card?.querySelector<HTMLElement>('[data-toast-dismiss]');
    if (next) {
      next.focus();
      return;
    }
    focusIn.current = false;
    setFocusedId(null);
    const back = returnFocus.current;
    returnFocus.current = null;
    if (back?.isConnected) back.focus();
    if (expandedRef.current) setExpanded(false);
    if (!hovered.current) resumeAll();
  }, [toasts, queueMode, expanded, focusedId, resumeAll]);

  // Memoised, so the context value keeps its identity across the re-render that
  // showing a toast causes. Without this every toast handed all consumers a new
  // `toast`/`success`/`error`, and any consumer that used one as an effect
  // dependency re-ran that effect on every toast.
  const api = useMemo<ToastApi>(() => ({
    toast: push,
    success: (m, action) => push(m, 'success', action),
    error: (m, action) => push(m, 'error', action),
  }), [push]);

  // Queued (below lg, "+N" closed): every notice but the newest and the one
  // holding focus. A queued notice keeps its live region and its actions in
  // the accessibility tree, visually hidden and out of the tab order, which
  // "+N" is the way back into; coming on screen later changes only its class.
  // What a screen reader announces from this, and whether it can act on a
  // queued notice, has not been verified with one: the markup is the intent,
  // not the evidence.
  const newestId = toasts[toasts.length - 1]?.id;
  const isQueued = (t: Toast) => queueMode && !expanded && t.id !== newestId && t.id !== focusedId;
  const hidden = toasts.filter(isQueued).length;

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* Above the mobile bottom tab bar (4rem, visible until lg) + home indicator;
          the offset only changes once the bar is gone (M-033). From lg it sits
          bottom-right, lifted 10rem, and each toast is at most 14rem wide:
          bottom-centre, a 384px toast covered a centred dialog's own footer
          (its submit and Cancel) at 1024-1280px, the moment an error was
          shown. A centred 512px dialog leaves 256px either side at 1024px, so
          the narrower width is what clears it; longer messages wrap. The lift
          clears the two corner controls under it, Quick capture (bottom
          1.5rem) and the AI orb (bottom 6rem, its top 9.5rem up), which at
          bottom-6 the stack covered. Raised, it may instead sit over the right
          edge of the page's own content on some pages (it pauses on hover and
          dismisses itself). Below lg those two controls sit in a column at the
          right edge (3.5rem wide at right 1rem, bottom 5rem and 9rem), level
          with the stack, so the stack stops 4.75rem from the right
          (pr-[calc(4.75rem+var(--safe-right))], a 0.25rem gap) and sits left
          of that column: a full-width notice there took the tap meant for
          Quick capture, and a long one or three the orb's too. Narrower, a
          long notice wraps to more lines and reaches further up the page and
          into a bottom-sheet dialog's lower fields; at 5rem the longest
          German notice took a seventh line at 360px and covered the contact
          dialog's relationship chips, which 4.75rem keeps clear. Three
          notices still reach page content and those chips there.
          A11Y-001 #2, on #778. */}
      {/* Pause on hover AND on focus. Focus is the half that matters for the
          keyboard user this is meant to help: `onFocusCapture` fires as the
          focus lands anywhere inside the stack, including on the Undo button
          they were tabbing towards, and the countdown stops there. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions --
          The rule's usual reading is right and does not apply here. This is the
          toast STACK, not a control: there is nothing to activate, so giving it
          a role and a tab stop would put a non-interactive region into the tab
          order and announce it as something it is not. The keyboard half of
          what the rule is protecting is already covered by the focus handlers
          below — the countdown stops as focus lands on the Undo button inside,
          which is the path a keyboard user actually takes. */}
      <div
        ref={stackRef}
        onMouseEnter={() => { hovered.current = true; pauseAll(); }}
        onMouseLeave={() => leave('pointer')}
        onFocusCapture={(e?: React.FocusEvent) => {
          // Entering from outside: remember where from, to hand focus back.
          const from = e?.relatedTarget;
          if (typeof HTMLElement !== 'undefined' && from instanceof HTMLElement && !stackRef.current?.contains(from)) returnFocus.current = from;
          focusIn.current = true;
          pauseAll();
          setFocusedId(noticeIdOf(e?.target));
        }}
        onBlurCapture={(e?: React.FocusEvent) => leave('focus', e?.relatedTarget)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !expandedRef.current) return;
          // The queue's own Escape: it closes the "+N" list and nothing else.
          // A dialog underneath answers Escape from a document listener, added
          // after React's own, so it is stopped here, not just not handled.
          e.stopPropagation?.();
          e.nativeEvent?.stopImmediatePropagation?.();
          setExpanded(false);
          moreRef.current?.focus();
        }}
        className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+var(--safe-bottom))] z-[100] flex flex-col items-center gap-2 pl-4 pr-[calc(4.75rem+var(--safe-right))] lg:inset-x-auto lg:right-4 lg:bottom-40 lg:items-end lg:px-0"
      >
        {queueMode && (expanded ? toasts.length > 1 : hidden > 0) && (
          <button
            ref={moreRef}
            type="button"
            data-toast-more
            aria-expanded={expanded}
            aria-label={plural('toast.more', expanded ? toasts.length - 1 : hidden)}
            onFocus={() => { moreFocused.current = true; }}
            onBlur={() => { moreFocused.current = false; }}
            onClick={() => setExpanded((open) => !open)}
            className="pointer-events-auto inline-flex min-h-8 items-center gap-1 rounded-full popover-surface px-3 py-1 text-xs font-semibold shadow-glass coarse:min-h-11"
          >
            {expanded ? <ChevronDown className="h-4 w-4" aria-hidden /> : `+${hidden}`}
          </button>
        )}
        {toasts.map((t) => {
          const Icon = ICONS[t.tone];
          const queued = isQueued(t);
          return (
            <div
              key={t.id}
              data-toast
              data-toast-id={t.id}
              data-queued={queued || undefined}
              role={t.tone === 'error' ? 'alert' : 'status'}
              aria-live={t.tone === 'error' ? 'assertive' : 'polite'}
              className={cn(
                queued
                  ? 'sr-only'
                  : 'pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl popover-surface px-4 py-3 text-sm shadow-glass animate-fade-in lg:max-w-56',
                t.tone === 'success' && 'border-success/30',
                t.tone === 'error' && 'border-danger/30',
              )}
            >
              <Icon
                className={cn(
                  'mt-0.5 h-5 w-5 shrink-0',
                  t.tone === 'success' && 'text-success',
                  t.tone === 'error' && 'text-danger',
                  t.tone === 'info' && 'text-brand-text',
                )}
              />
              {/* A server action's refusal arrives in English (I18N-011). */}
              <span className="flex-1">{localizeDbErrorText(t.message, tr)}</span>
              {t.action && (
                <button
                  tabIndex={queued ? -1 : undefined}
                  onClick={() => { t.action!.onClick(); dismiss(t.id); }}
                  className="shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold text-brand-text hover:bg-brand/10 coarse:min-h-11"
                >
                  {t.action.label}
                </button>
              )}
              <button
                data-toast-dismiss
                tabIndex={queued ? -1 : undefined}
                onClick={() => dismiss(t.id)}
                className="-my-1 -mr-1 grid shrink-0 place-items-center rounded-md p-1 text-muted hover:text-fg coarse:min-h-11 coarse:min-w-11"
                aria-label={tr('toast.dismiss')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
