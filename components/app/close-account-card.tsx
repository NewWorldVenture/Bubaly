'use client';

// Danger-zone control for a parent to close the family account. Soft close —
// nothing is deleted; the account locks and can be reopened anytime. Reachable
// from the billing/finances manager; the paywall + closed overlays also expose
// close/reopen for locked accounts.
import { useState } from 'react';
import { Archive } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { closeAccountAction } from '@/app/(app)/account/actions';
import { useTranslations } from '@/components/i18n/locale-provider';
import { reportRefusal } from '@/lib/auth/step-up-client';

export function CloseAccountCard() {
  const t = useTranslations();
  const [busy, setBusy] = useState(false);
  const { error: toastError, success } = useToast();

  async function close() {
    if (busy) return;
    if (!window.confirm(t('closeAccountCard.closeYourAccountNothingIs'))) return;
    setBusy(true);
    let res: Awaited<ReturnType<typeof closeAccountAction>>;
    try {
      res = await closeAccountAction();
    } catch (error) {
      // The request itself failed (offline, a deploy mid-flight). Without this
      // the button stayed disabled on "Closing…" and the parent was told nothing.
      console.error('[close-account] request failed', error);
      toastError(t('account.couldNotCloseTheAccount'));
      return;
    } finally {
      setBusy(false);
    }
    if (res.ok) { success(t('closeAccountCard.yourAccountIsClosedYour')); window.location.reload(); }
    // A refusal for the code carries where the code goes; reportRefusal takes
    // the family there and back (lib/auth/step-up-client.ts).
    else reportRefusal(res, toastError);
  }

  return (
    <section className="mt-6 rounded-2xl border border-danger/30 bg-danger/[0.04] p-5">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-danger/10 text-danger">
          <Archive className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-bold text-fg">{t('closeAccount.closeAccount')}</h3>
          <p className="mt-1 text-xs leading-5 text-muted">
            {t('closeAccount.takeABreakAnytimeClosingLocks')} <strong>{t('closeAccount.keepsAllYourData')}</strong> {t('closeAccount.reopenWheneverYouLikeAndPick')}
          </p>
          <Button variant="outline" size="sm" onClick={close} disabled={busy} aria-busy={busy}
            className="mt-3 border-danger/40 text-danger hover:bg-danger/10">
            {busy ? 'Closing…' : 'Close my account'}
          </Button>
        </div>
      </div>
    </section>
  );
}
