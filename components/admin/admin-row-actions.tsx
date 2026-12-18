'use client';

import { useId, useRef, useState, useTransition } from 'react';
import { useDismissOnEscape } from '@/lib/hooks/use-dismiss-on-escape';
import { MoreHorizontal, UserX, UserCheck, ShieldOff } from 'lucide-react';
import { useToast } from '@/components/ui/toast';
import { deactivateAdminAction, activateAdminAction, revokeAdminAction } from '@/app/(app)/admin/admins/actions';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useConfirm } from '@/components/ui/confirm';

export function AdminRowActions({ adminId, status, email }: { adminId: string; status: string; email: string }) {
  const t = useTranslations();
  const askConfirm = useConfirm();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  // A disclosure, not a menu: Tab reaches its actions. Escape closes it and
  // hands focus back to the button, wherever in the panel it was.
  useDismissOnEscape(open, () => { setOpen(false); triggerRef.current?.focus(); });
  const [isPending, startTransition] = useTransition();
  const { success, error: toastError } = useToast();

  function act(fn: (id: string) => Promise<{ ok: boolean; error?: string }>) {
    startTransition(async () => {
      try {
        const result = await fn(adminId);
        if (!result.ok) {
          toastError(result.error ?? 'Could not update admin access.');
          return;
        }
        success(t('adminRowActions.adminAccessUpdated'));
        setOpen(false);
      } catch {
        toastError(t('adminRowActions.couldNotUpdateAdminAccess'));
      }
    });
  }

  return (
    <div className="relative">
      <button ref={triggerRef} aria-label={t('a11y.moreActions')} aria-expanded={open} aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((v) => !v)}
        disabled={isPending}
        className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-elevated focus-ring disabled:opacity-50 coarse:min-h-11 coarse:min-w-11"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <>
          {/* Presentational: no content, no name, nothing to focus. A click anywhere
              dismisses the panel; the keyboard path is Escape, bound above. */}
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
          <div aria-hidden="true" className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div id={panelId} role="group" aria-label={t('a11y.moreActions')} className="absolute right-0 top-full z-20 mt-1 w-44 rounded-xl popover-surface p-1 shadow-glass animate-fade-in">
            {status === 'active' ? (
              <button
                onClick={() => act(deactivateAdminAction)}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-warning hover:bg-elevated"
              >
                <UserX className="h-4 w-4" /> {t('adminRowActions.deactivate')}
              </button>
            ) : (
              <button
                onClick={() => act(activateAdminAction)}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-success hover:bg-elevated"
              >
                <UserCheck className="h-4 w-4" /> {t('adminRowActions.activate')}
              </button>
            )}
            <button
              onClick={async () => {
                if (await askConfirm({ title: t('adminRowActions.removeAdminQ', { email }), body: t('adminRowActions.removeAdminBody') })) act(revokeAdminAction);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-danger hover:bg-elevated"
            >
              <ShieldOff className="h-4 w-4" /> {t('adminRowActions.removeAccess')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
