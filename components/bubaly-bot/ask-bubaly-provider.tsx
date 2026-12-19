'use client';

// Ask Bubaly everywhere (docs/design/bubaly-bot-home.md, principle 1).
//
// One provider wraps the signed-in frame (components/app/app-frame.tsx) so any
// page, button or shortcut can open the same Bubaly conversation:
//
//   const { open } = useAskBubaly();  open();  open('What is left today?');
//
// Where it opens:
//   • On a page that already shows the home conversation (its composer carries
//     id BUBALY_HOME_COMPOSER_ID, i.e. /home), nothing opens: the composer is
//     scrolled to and focused, prefilled with the prompt if one was given.
//   • Anywhere else, a sheet: a right-hand drawer on large screens, a bottom
//     sheet (at most 85% of the screen, drag handle, safe-area padding) on
//     phones and tablets. It is a real modal dialog (focus trap, Escape closes,
//     focus returns to whatever opened it) holding <BubalyConversation
//     variant="sheet"> with the page's nav name as `pageContext`.
//
// Ctrl+K / Cmd+K opens it (and closes it again). The navigation search that
// used to own Cmd+K is one tap away inside the sheet ("Search pages") and on
// "/" (components/app/command-bar.tsx).
//
// The conversation is loaded on first open and then kept mounted while the
// sheet is closed (hidden and inert), so closing and reopening the sheet keeps
// the thread instead of starting over.

import { useHydrated } from '@/components/ui/modal';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { Loader2, Maximize2, Plus, Search, X } from 'lucide-react';
import type { BubalyEngine } from '@/lib/bubaly-bot/types';
import { useDialogBehavior } from '@/lib/a11y/use-dialog-behavior';
import { useTranslations } from '@/components/i18n/locale-provider';
import { IntentLink } from '@/components/ui/intent-link';
import { pageContextFor, shellLabel } from '@/lib/navigation/shell-nav';
import { cn } from '@/lib/utils/cn';
import { BubalyMark } from './bubaly-mark';
import {
  BUBALY_HOME_COMPOSER_ID, announcePrefill, focusComposerIn, focusHomeComposer, openCommandBar, openQuickCapture,
} from './shell-events';

export { BUBALY_HOME_COMPOSER_ID };

// The conversation (and whatever it pulls in) ships only when the sheet first opens.
const BubalyConversation = dynamic(
  () => import('./conversation').then((m) => m.BubalyConversation),
  { ssr: false, loading: () => <div className="grid h-full place-items-center"><Loader2 className="h-6 w-6 animate-spin text-brand-text" /></div> },
);

export type AskBubaly = { open: (prompt?: string) => void; close: () => void; isOpen: boolean };

const AskBubalyContext = createContext<AskBubaly | null>(null);

// Outside the provider (a test, a page rendered without the app frame) the best
// available Bubaly is the home conversation: focus it if it is here, go to it if
// it is not. Never a silent no-op.
const FALLBACK: AskBubaly = {
  open: (prompt) => { if (!focusHomeComposer(prompt) && typeof window !== 'undefined') window.location.assign('/home'); },
  close: () => {},
  isOpen: false,
};

export function useAskBubaly(): AskBubaly {
  return useContext(AskBubalyContext) ?? FALLBACK;
}

/** Ctrl+K / Cmd+K with no other modifier. */
export function isAskBubalyShortcut(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): boolean {
  return (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
}

/** Another modal is up (quick capture, a confirmation…): the shortcut does not stack Bubaly on top of it. */
function anotherModalOpen(sheet: HTMLElement | null): boolean {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return false;
  return Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]'))
    .some((el) => el !== sheet && !el.closest('[hidden]'));
}

export function AskBubalyProvider({ engine, children }: { engine: BubalyEngine; children: React.ReactNode }) {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [opening, setOpening] = useState(0);
  const sheetRef = useRef<HTMLDivElement>(null);

  const open = useCallback((text?: string) => {
    const wanted = text?.trim() || undefined;
    if (focusHomeComposer(wanted)) return;
    setPrompt(wanted ?? null);
    setMounted(true);
    setOpening((n) => n + 1);
    setIsOpen(true);
  }, []);
  const close = useCallback(() => setIsOpen(false), []);

  // Ctrl/Cmd+K toggles. Bound on `window` so it works with focus anywhere,
  // the sheet's own composer included.
  const openRef = useRef(isOpen);
  openRef.current = isOpen;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!isAskBubalyShortcut(e)) return;
      if (openRef.current) { e.preventDefault(); setIsOpen(false); return; }
      if (anotherModalOpen(sheetRef.current)) return;
      e.preventDefault();
      open();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // A new page closes the sheet (a link inside it, or Back); the thread stays.
  useEffect(() => { setIsOpen(false); }, [pathname]);

  const value = useMemo<AskBubaly>(() => ({ open, close, isOpen }), [open, close, isOpen]);

  return (
    <AskBubalyContext.Provider value={value}>
      {children}
      {mounted && (
        <AskBubalySheet sheetRef={sheetRef} engine={engine} open={isOpen} prompt={prompt} opening={opening} onClose={close} />
      )}
    </AskBubalyContext.Provider>
  );
}

/** How far (px) a downward drag on the handle must travel to close the phone sheet. */
const DRAG_CLOSE_PX = 96;

function AskBubalySheet({ sheetRef: ref, engine, open, prompt, opening, onClose }: {
  sheetRef: React.RefObject<HTMLDivElement | null>;
  engine: BubalyEngine;
  open: boolean;
  prompt: string | null;
  opening: number;
  onClose: () => void;
}) {
  const t = useTranslations();
  const pathname = usePathname();
  const titleId = useId();
  const context = pageContextFor(pathname);
  const pageContext = context ? shellLabel(t, context) : null;

  useDialogBehavior(ref, open, { onClose });

  // Each opening lands in the composer (after the dialog hook has focused its
  // first control), prefilled with the prompt it was opened with. The
  // conversation may still be loading, so keep looking for about 3 seconds.
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    let frame = 0;
    let tries = 0;
    const tick = () => {
      if (focusComposerIn(ref.current, prompt ?? undefined) || tries++ > 180) {
        if (prompt) announcePrefill(prompt);
        return;
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [open, opening, prompt, ref]);

  // Drag the phone sheet down by its handle to close it.
  const drag = useRef<{ startY: number; dy: number } | null>(null);
  const [dragY, setDragY] = useState(0);
  const endDrag = () => {
    const dy = drag.current?.dy ?? 0;
    drag.current = null;
    setDragY(0);
    if (dy > DRAG_CLOSE_PX) onClose();
  };

  // Mounted only after a member opens it, but gate on hydration anyway, the
  // same way components/ui/modal does (C1-S9-96).
  const hydrated = useHydrated();
  if (!hydrated) return null;

  const chip = 'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border/70 bg-surface/60 px-3 text-sm font-medium text-muted transition hover:border-brand/40 hover:text-fg focus-ring coarse:min-h-11';

  return createPortal(
    <div className="fixed inset-0 z-[90]" hidden={!open}>
      <div className="overlay-scrim absolute inset-0 backdrop-blur-sm motion-safe:animate-fade-in" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-ask-bubaly-sheet=""
        className={cn(
          // Phones and tablets: a bottom sheet over the tab bar.
          'absolute inset-x-0 bottom-0 flex h-[85dvh] max-h-[85dvh] flex-col overflow-hidden rounded-t-3xl border-t border-border/70 bg-bg shadow-glass outline-none motion-safe:animate-slide-up',
          // Large screens: a drawer on the right, full height.
          'lg:inset-y-0 lg:left-auto lg:right-0 lg:h-dvh lg:max-h-none lg:w-[440px] lg:rounded-none lg:rounded-l-3xl lg:border-l lg:border-t-0 lg:motion-safe:animate-slide-in-right xl:w-[480px]',
          dragY === 0 && 'transition-transform duration-200 motion-reduce:transition-none',
        )}
        style={{
          paddingBottom: 'var(--safe-bottom)',
          paddingLeft: 'var(--safe-left)',
          paddingRight: 'var(--safe-right)',
          transform: dragY ? `translateY(${dragY}px)` : undefined,
        }}
      >
        {/* Drag handle (phones). Decorative for assistive technology: the
            close button and Escape are the accessible ways out. */}
        <div
          aria-hidden
          title={t('bubalyShell.sheet.dragToClose')}
          className="flex h-6 shrink-0 cursor-grab touch-none items-center justify-center lg:hidden"
          onPointerDown={(e) => { drag.current = { startY: e.clientY, dy: 0 }; e.currentTarget.setPointerCapture?.(e.pointerId); }}
          onPointerMove={(e) => {
            if (!drag.current) return;
            const dy = Math.max(0, e.clientY - drag.current.startY);
            drag.current.dy = dy;
            setDragY(dy);
          }}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <span className="h-1.5 w-10 rounded-full bg-border" />
        </div>

        <header className="flex shrink-0 items-center gap-3 px-4 pb-3 lg:px-5 lg:pt-5">
          <BubalyMark size="md" still />
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="truncate text-base font-semibold text-fg">{t('bubalyShell.askBubaly')}</h2>
            <p className="truncate text-xs text-muted">
              {pageContext ? t('bubalyShell.sheet.fromPage', { page: pageContext }) : t('bubalyShell.sheet.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('bubalyShell.sheet.close')}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted transition hover:bg-elevated hover:text-fg focus-ring coarse:min-h-11 coarse:min-w-11"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {/* Quick ways out of the conversation: the old floating buttons'
            jobs (capture) and the old search box's (pages), one tap each. */}
        <div className="flex shrink-0 gap-2 overflow-x-auto px-4 pb-3 [scrollbar-width:none] lg:px-5">
          <button type="button" className={chip} onClick={() => { onClose(); openQuickCapture(); }}>
            <Plus className="h-4 w-4" /> {t('bubalyShell.sheet.quickCapture')}
          </button>
          <button type="button" className={chip} onClick={() => { onClose(); openCommandBar(); }}>
            <Search className="h-4 w-4" /> {t('bubalyShell.sheet.searchPages')}
            <kbd className="ml-0.5 hidden rounded border border-border px-1 text-[10px] leading-4 text-muted lg:inline">/</kbd>
          </button>
          <IntentLink href="/home" className={chip} onClick={onClose}>
            <Maximize2 className="h-4 w-4" /> {t('bubalyShell.sheet.openHome')}
          </IntentLink>
        </div>

        {/* Side and bottom padding to match the header: the thread and the
            composer would otherwise run into the sheet's edges. */}
        <div className="flex min-h-0 flex-1 flex-col border-t border-border/60 px-4 pb-3 lg:px-5 lg:pb-5">
          <BubalyConversation
            engine={engine}
            variant="sheet"
            pageContext={pageContext}
            autoFocus
            className="flex min-h-0 flex-1 flex-col"
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
