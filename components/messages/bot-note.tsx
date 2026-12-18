'use client';

// A member's bot speaking in the family chat: one slim line under the message
// it acted on, with Undo while the action stands, or where a parent approval
// stands. Bot notes are written only by the server (kind 'bot_note').

import { useState } from 'react';
import Link from 'next/link';
import { Bot, Undo2 } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { undoBotAction, type BotAction } from '@/lib/messages/bot/client';
import { cn } from '@/lib/utils/cn';

export function BotNote({ name, content, action, onError }: {
  name: string | null;
  content: string | null;
  action: BotAction | undefined;
  onError: (message: string) => void;
}) {
  const tr = useTranslations();
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<BotAction | null>(null);
  const shown = local && action && local.updated_at > action.updated_at ? local : action ?? local ?? undefined;
  const status = shown?.status;

  async function undo() {
    if (!shown || busy) return;
    setBusy(true);
    try { setLocal(await undoBotAction(shown.id)); }
    catch { onError(tr('messagesBot.undoFailed')); }
    finally { setBusy(false); }
  }

  const badge = status === 'undone' ? tr('messagesBot.undone')
    : status === 'awaiting_approval' ? tr('messagesBot.awaitingApproval')
    : status === 'approved' ? tr('messagesBot.approved')
    : status === 'declined' ? tr('messagesBot.declined')
    : status === 'handed_off' ? tr('messagesBot.handedOff')
    : null;

  return (
    <div className="my-1 flex justify-center px-2" data-testid="bot-note">
      <div className={cn('flex max-w-[92%] items-start gap-2 rounded-2xl border border-border/60 bg-elevated/60 px-3 py-2 text-xs',
        status === 'undone' && 'opacity-60')}>
        <Bot className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-brand-text" aria-hidden />
        <div className="min-w-0 flex-1">
          <span className="font-semibold text-brand-text">{name ?? tr('messagesBot.aBot')}</span>{' '}
          <span className={cn('break-words [overflow-wrap:anywhere]', status === 'undone' && 'line-through')}>{content}</span>
          {badge && <span className="ml-2 rounded-full bg-surface px-2 py-0.5 text-[10px] text-muted">{badge}</span>}
        </div>
        {(status === 'done' || status === 'awaiting_approval') && (
          <div className="flex flex-shrink-0 items-center gap-2">
            {status === 'awaiting_approval' && (
              <Link href="/dashboard/needs-you" className="min-h-[32px] rounded-lg px-2 py-1 font-semibold text-brand-text underline-offset-2 hover:underline">
                {tr('messagesBot.review')}
              </Link>
            )}
            <button type="button" onClick={undo} disabled={busy}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 py-1 font-semibold text-muted hover:bg-surface hover:text-fg disabled:opacity-50"
              aria-label={tr('messagesBot.undo')}>
              <Undo2 className="h-3.5 w-3.5" aria-hidden />{tr('messagesBot.undo')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
