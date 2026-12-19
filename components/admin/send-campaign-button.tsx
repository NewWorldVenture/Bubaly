'use client';

import { useRef, useState } from 'react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useRouter } from 'next/navigation';
import { Send } from 'lucide-react';
import { useToast } from '@/components/ui/toast';

export function SendCampaignButton({ id, disabled }: { id: string; disabled?: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [busy, setBusy] = useState(false);
  // One press at a time, from the press until it is over. `busy` is only the
  // send itself: it is set after the recipients are counted and the admin has
  // answered, so a second press while the count was still being read started
  // a second count, asked a second time and posted a second send, which the
  // server refused as "Could not send campaign." over one that was going out.
  const [counting, setCounting] = useState(false);
  const pressed = useRef(false);

  async function onSend() {
    if (pressed.current) return;
    pressed.current = true;
    setCounting(true);
    try {
      await send();
    } finally {
      pressed.current = false;
      setCounting(false);
    }
  }

  async function send() {
    // Confirm with a real recipient count before sending. A preflight that
    // failed is not "No eligible recipients": the count was not read, so the
    // route's own answer is shown and nothing is asked (review
    // R9-SEND-CAMPAIGN-FAILED-PREFLIGHT-IS-NO-RECIPIENTS).
    let count: number;
    // Everyone still to be reached. Past the per-send cap it is more than
    // `count`, and the dialog says this send reaches only the first of them.
    let audience: number;
    // A campaign that was capped or stopped partway, and whose every address
    // not yet reached has left the audience: Send mails no one and records it
    // sent. Refused as "no recipients", it stayed a draft (or failed) for good
    // while the console said Send reaches the rest.
    let finishes: boolean;
    try {
      const pre = await fetch(`/api/admin/marketing/email/send?id=${id}`);
      const pj = await pre.json().catch(() => ({})) as { recipients?: unknown; audience?: unknown; finishes?: unknown; error?: unknown };
      if (!pre.ok || pj.error || typeof pj.recipients !== 'number') {
        toastError(typeof pj.error === 'string' && pj.error ? pj.error : t('send.couldNotLoadCampaignRecipients'));
        return;
      }
      count = pj.recipients;
      audience = typeof pj.audience === 'number' ? pj.audience : count;
      finishes = count === 0 && pj.finishes === true;
    } catch {
      toastError(t('send.couldNotLoadCampaignRecipients'));
      return;
    }

    // No one to send to and no earlier send to finish: say so and ask nothing.
    // It used to ask "No eligible recipients were found. Send anyway?" first,
    // and then sent nothing and said this whichever way the admin answered.
    if (count === 0 && !finishes) { toastError(t('sendCampaignButton.noEligibleRecipients')); return; }

    const ok = window.confirm(finishes ? t('sendCampaignButton.confirmFinish')
      : audience > count ? t('sendCampaignButton.confirmFirstOf', { n: count, total: audience })
        : count === 1 ? t('sendCampaignButton.confirmOne') : t('sendCampaignButton.confirmMany', { n: count }));
    if (!ok) return;

    setBusy(true);
    // Whether the server answered the send at all, whatever it answered.
    let answered = false;
    try {
      const res = await fetch('/api/admin/marketing/email/send', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
      });
      answered = true;
      const json = await res.json();
      if (!res.ok) { toastError(json.error ?? 'Send failed.'); return; }
      success(typeof json.remaining === 'number' && json.remaining > 0
        ? t('sendCampaign.sentSomeRestRemain', { count: json.sent ?? 0, remaining: json.remaining })
        : finishes && json.sent === 0 ? t('sendCampaign.finishedNoOneLeft')
          : json.sent === 1 ? t('sendCampaign.sentToRecipientOne', { count: json.sent }) : t('sendCampaign.sentToRecipientsMany', { count: json.sent ?? 0 }));
    } catch {
      toastError(t('sendCampaignButton.networkErrorPleaseTryAgain'));
    } finally {
      setBusy(false);
      // An answered send may have changed the campaign even when it was
      // refused or stopped partway: the row is `failed` with what went out,
      // or left `sending` so that no Send is offered for it
      // (lib/marketing/send.ts). The page was re-read only after a success,
      // so the card went on reading "draft" with Send on it. It is re-read
      // for every answer, one that could not be read included. Not when the
      // request got no answer: with no connection the re-read would fail too.
      if (answered) router.refresh();
    }
  }

  return (
    <button
      onClick={onSend}
      disabled={busy || counting || disabled}
      aria-busy={busy || counting}
      className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:brightness-95 disabled:opacity-60"
    >
      <Send className="h-3.5 w-3.5" /> {busy ? 'Sending…' : 'Send'}
    </button>
  );
}
