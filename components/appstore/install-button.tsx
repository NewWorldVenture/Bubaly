'use client';

import { useState, useTransition } from 'react';
import { Check, Plus, Loader2 } from 'lucide-react';
import { installAppAction, uninstallAppAction } from '@/app/(app)/dashboard/app-store/actions';
import { useApp } from '@/components/app/app-context';
import { useToast } from '@/components/ui/toast';
import { isManager } from '@/lib/constants/roles';
import { cn } from '@/lib/utils/cn';
import { useTranslations } from '@/components/i18n/locale-provider';

export function InstallButton({ appId, installed: fromPage, available = true }: {
  appId: string; installed: boolean; available?: boolean;
}) {
  const t = useTranslations();
  // What this card shows, beside the page's answer it was last matched to. The
  // page draws an installed app twice (under Installed and under Browse all
  // apps) and re-renders every card after each install or removal. A card that
  // kept the answer it mounted with went on reading "Installed" once the app
  // was removed from its other card, and pressing it could only fail. So a
  // press holds until the page answers, and a new answer from the page wins.
  const [shown, setShown] = useState({ installed: fromPage, fromPage });
  const installed = shown.fromPage === fromPage ? shown.installed : fromPage;
  if (shown.fromPage !== fromPage) setShown({ installed: fromPage, fromPage });
  const [pending, start] = useTransition();
  const { success, error: toastError } = useToast();
  // The actions refuse anyone but a parent or adult; offering everyone else
  // the button only earned them that refusal.
  const { role } = useApp();
  const canManage = isManager(role);

  // Not installable, and not installed: nothing to press. An app that IS
  // installed keeps its control whatever its status now says, so a family can
  // always remove it — an operator moving an app back to coming-soon used to
  // strand every install behind this label (SRV-001 l8).
  if (!available && !installed) {
    return <span className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-muted">{t('installButton.unavailable')}</span>;
  }

  if (!canManage) {
    if (!installed) return null;
    return (
      <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
        {t('installButton.installed')}
      </span>
    );
  }

  const toggle = () => {
    if (pending) return;
    const next = !installed;
    setShown({ installed: next, fromPage });
    // A press that did not land falls back to what the page last said, which
    // is the state before the press unless the page has answered since.
    const undo = () => setShown((current) => ({ installed: current.fromPage, fromPage: current.fromPage }));
    start(async () => {
      // A call that never answers (connection dropped, session gone) used to
      // reject out of the transition: no message, and the card stayed flipped
      // over nothing saved.
      let res: Awaited<ReturnType<typeof installAppAction>>;
      try {
        res = next ? await installAppAction(appId) : await uninstallAppAction(appId);
      } catch (error) {
        console.error('[app-store] install toggle failed', error);
        undo();
        toastError(next ? t('installButton.couldNotInstall') : t('installButton.couldNotRemove'));
        return;
      }
      if (res.ok) success(next ? t('installButton.installed') : t('installButton.removed'));
      else { undo(); toastError(res.error); }
    });
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={pending}
      aria-busy={pending}
      aria-pressed={installed}
      className={cn(
        'inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition disabled:opacity-60',
        installed
          ? 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15'
          : 'bg-brand text-brand-fg hover:brightness-95',
      )}
    >
      {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
        : installed ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
      {installed ? t('installButton.installed') : t('installButton.install')}
    </button>
  );
}
