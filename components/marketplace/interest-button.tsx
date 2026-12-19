'use client';

// The primary call-to-action on a listing detail page — express interest (sell/
// rent) or claim (borrow/free/etc.). Family-scoped via the server action.

import { useState, useTransition } from 'react';
import { HandHeart, Check } from 'lucide-react';
import { makeOfferAction } from '@/app/(app)/marketplace/actions';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useToast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';

export function InterestButton({
  listingId, label, sentLabel, alreadySent = false,
}: {
  listingId: string;
  label: string;
  sentLabel: string;
  alreadySent?: boolean;
}) {
  const t = useTranslations();
  // What this shows, beside the page's answer it was last matched to. The
  // listing page re-renders in place while this stays mounted (after the
  // member's own Make an Offer, and after this button's own press), and its
  // answer changes: the seller declines the interest, or the member reaches
  // out from another tab. A button that kept the answer it mounted with went
  // on reading "sent" over a declined interest, with nothing to press, or
  // went on offering a press that could only be refused. So a press holds
  // until the page answers, and a new answer from the page wins.
  const [shown, setShown] = useState({ sent: alreadySent, fromPage: alreadySent });
  const sent = shown.fromPage === alreadySent ? shown.sent : alreadySent;
  if (shown.fromPage !== alreadySent) setShown({ sent: alreadySent, fromPage: alreadySent });
  const [pending, startTransition] = useTransition();
  const { success, error: toastError } = useToast();

  if (sent) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm font-medium text-emerald-600 dark:text-emerald-400">
        <Check className="h-4 w-4" /> {sentLabel}
      </span>
    );
  }

  return (
    <Button
      className="gap-1.5"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          // A call that never answers (connection dropped, session gone) used
          // to reject out of the transition: no message, and the route's error
          // boundary took the listing page with it.
          let res: Awaited<ReturnType<typeof makeOfferAction>>;
          try {
            res = await makeOfferAction(listingId);
          } catch (error) {
            console.error('[marketplace] the interest was not sent', error);
            toastError(t('marketplace.couldNotSendTheOffer'));
            return;
          }
          if (res.ok) { setShown((current) => ({ sent: true, fromPage: current.fromPage })); success(sentLabel); }
          else toastError(res.error);
        })
      }
    >
      <HandHeart className="h-4 w-4" /> {pending ? 'Sending…' : label}
    </Button>
  );
}
