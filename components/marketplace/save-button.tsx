'use client';

// ♥ Save toggle for a listing — optimistic, family-scoped via the server action.

import { useState, useTransition } from 'react';
import { unstable_rethrow } from 'next/navigation';
import { Heart } from 'lucide-react';
import { toggleSaveAction } from '@/app/(app)/marketplace/actions';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils/cn';

export function SaveButton({ listingId, saved: fromPage, className }: { listingId: string; saved: boolean; className?: string }) {
  // What this heart shows, beside the page's answer it was last matched to.
  // /marketplace/alerts draws a listing once under each alert it matches, and
  // every save re-renders the page's hearts with what the member has saved
  // now. A heart that kept the answer it mounted with went on reading "Save
  // this listing" after the listing was saved from its other heart, and
  // pressing it then REMOVED the save while the heart filled in. So a press
  // holds until the page answers, and a new answer from the page wins.
  const [shown, setShown] = useState({ saved: fromPage, fromPage });
  const saved = shown.fromPage === fromPage ? shown.saved : fromPage;
  if (shown.fromPage !== fromPage) setShown({ saved: fromPage, fromPage });
  const [pending, startTransition] = useTransition();
  const { error: toastError } = useToast();
  const t = useTranslations();

  const toggle = () => {
    if (pending) return;
    const next = !saved;
    setShown({ saved: next, fromPage });
    // Where the heart rests once the press is over: on the server's own answer
    // if it gave one; else on what the page has said since the press; else as
    // it was before the press.
    const rest = (answer: boolean | null) => setShown((current) => ({
      saved: answer ?? (current.fromPage !== fromPage ? current.fromPage : saved),
      fromPage: current.fromPage,
    }));
    startTransition(async () => {
      let answer: boolean | null = null;
      try {
        // The action flips whatever the server holds and answers with the new
        // state. A heart drawn before the listing was saved somewhere else
        // (another tab, the phone) asks for the state the server is already
        // in, so the flip goes the wrong way: ask once more. The answer used
        // to be ignored, and the heart filled in over a save it had deleted.
        for (let ask = 0; ask < 2 && answer !== next; ask++) {
          const res = await toggleSaveAction(listingId);
          if (!res.ok) { rest(answer); toastError(res.error); return; }
          answer = 'saved' in res ? res.saved : next;
        }
        rest(answer);
      } catch (error) {
        // A session that has ended answers with a redirect to sign in, which
        // reaches here as a rejection: that one is Next's to carry out.
        unstable_rethrow(error);
        // Any other call that never answers (connection dropped) used to
        // reject out of the transition: no message, and the heart stayed
        // flipped over nothing saved.
        console.error('[marketplace] save toggle failed', error);
        rest(answer);
        toastError(next ? t('saveButton.couldNotSave') : t('saveButton.couldNotRemove'));
      }
    });
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={pending}
      aria-label={saved ? t('uiText.removeFromSaved') : t('uiText.saveThisListing')}
      aria-pressed={saved}
      aria-busy={pending}
      className={cn(
        'disabled:opacity-60',
        'inline-flex h-7 w-7 items-center justify-center rounded-full border transition',
        saved ? 'border-rose-500/40 bg-rose-500/15 text-rose-500' : 'border-border bg-surface/70 text-muted hover:text-rose-500',
        className,
      )}
    >
      <Heart className={cn('h-3.5 w-3.5', saved && 'fill-current')} />
    </button>
  );
}
