'use client';

import { useState } from 'react';
import { Send, Ban } from 'lucide-react';
import { useToast } from '@/components/ui/toast';
import { adminResendInviteAction, adminRevokeInviteAction } from '@/app/(app)/admin/actions';
import { useTranslations } from '@/components/i18n/locale-provider';

export function InviteRowActions({ inviteId }: { inviteId: string }) {
  const t = useTranslations();
  const { success, error: toastError } = useToast();
  const [busy, setBusy] = useState<'resend' | 'revoke' | null>(null);

  async function resend() {
    setBusy('resend');
    // A call that never reaches the server (offline, a new deploy) must say so
    // and must not leave both buttons disabled.
    let res: Awaited<ReturnType<typeof adminResendInviteAction>>;
    try {
      res = await adminResendInviteAction(inviteId);
    } catch {
      return toastError(t('actions.couldNotSendTheInvite'));
    } finally {
      setBusy(null);
    }
    if (!res.ok) return toastError(res.error);
    success(t('inviteRowActions.inviteReSent'));
  }

  async function revoke() {
    if (!confirm(t('inviteRowActions.revokeThisInviteTheLink'))) return;
    setBusy('revoke');
    let res: Awaited<ReturnType<typeof adminRevokeInviteAction>>;
    try {
      res = await adminRevokeInviteAction(inviteId);
    } catch {
      return toastError(t('actions.couldNotRevokeThatInvite'));
    } finally {
      setBusy(null);
    }
    if (!res.ok) return toastError(res.error);
    success(t('inviteRowActions.inviteRevoked'));
  }

  return (
    <div className="flex items-center gap-1">
      <button onClick={resend} disabled={busy !== null} className="rounded-lg p-1.5 text-muted hover:text-brand-text disabled:opacity-50" aria-label={t('inviteRowActions.resendInvite')} title={t('inviteRowActions.resend')}>
        <Send className="h-4 w-4" />
      </button>
      <button onClick={revoke} disabled={busy !== null} className="rounded-lg p-1.5 text-muted hover:text-danger disabled:opacity-50" aria-label={t('inviteRowActions.revokeInvite')} title={t('inviteRowActions.revoke')}>
        <Ban className="h-4 w-4" />
      </button>
    </div>
  );
}
