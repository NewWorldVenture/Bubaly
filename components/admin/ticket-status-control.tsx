'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ui/toast';
import { adminUpdateTicketStatusAction, type TicketStatus } from '@/app/(app)/admin/actions';
import { useTranslations } from '@/components/i18n/locale-provider';

const STATUSES: TicketStatus[] = ['open', 'pending', 'resolved', 'closed'];
// Labels from the catalogue (I18N-002), properly cased per language, so no CSS
// `capitalize` (which would turn "En attente" into "En Attente").
const STATUS_KEYS: Record<TicketStatus, string> = {
  open: 'ticketStatusControl.statusOpen', pending: 'ticketStatusControl.statusPending',
  resolved: 'ticketStatusControl.statusResolved', closed: 'ticketStatusControl.statusClosed',
};

export function TicketStatusControl({ ticketId, status }: { ticketId: string; status: TicketStatus }) {
  const t = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  // The admin's own pick, shown ahead of the server's answer. It stands only
  // over the status it was picked over: once the page brings a different one
  // (the save landed, or someone else moved the ticket) the server's status is
  // what the row shows. Holding the status in state alone kept every row on
  // the status it first rendered with, through every refresh.
  const [picked, setPicked] = useState<{ status: TicketStatus; over: TicketStatus } | null>(null);
  if (picked && picked.over !== status) setPicked(null);
  const value = picked && picked.over === status ? picked.status : status;
  const [pending, start] = useTransition();

  function onChange(next: TicketStatus) {
    const previous = picked;
    setPicked({ status: next, over: status });
    start(async () => {
      // A call that never answers (connection dropped, a new deploy, session
      // gone) used to reject out of the transition: no message, and the row
      // kept showing the status that was not saved.
      let res: Awaited<ReturnType<typeof adminUpdateTicketStatusAction>>;
      try {
        res = await adminUpdateTicketStatusAction(ticketId, next);
      } catch (error) {
        console.error('[admin/support] ticket status update failed', error);
        setPicked(previous);
        return toastError(t('actions.couldNotUpdateThatSupport'));
      }
      if (!res.ok) {
        setPicked(previous);
        return toastError(res.error);
      }
      success(t('ticketStatusControl.markedStatus', { status: t(STATUS_KEYS[next]) }));
      router.refresh();
    });
  }

  return (
    <select
      value={value}
      disabled={pending}
      onChange={(e) => onChange(e.target.value as TicketStatus)}
      className="rounded-lg border border-border bg-surface px-2 py-1 text-xs font-medium outline-none focus:border-brand disabled:opacity-50"
      aria-label={t('ticketStatusControl.ticketStatus')}
    >
      {STATUSES.map((s) => (
        <option key={s} value={s}>{t(STATUS_KEYS[s])}</option>
      ))}
    </select>
  );
}
