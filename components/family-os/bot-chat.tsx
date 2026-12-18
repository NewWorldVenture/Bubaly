'use client';
// A member's chat with their own Bubaly bot. Lines come from the bot server
// through /api/bot/chat; nothing here is sample text. A reply shows only once
// the bot has written it, and a send the server could not confirm says so
// rather than pretending it went through or sending it twice.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, RefreshCw, Send, UserRound } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { cn } from '@/lib/utils/cn';
import {
  BOT_CHAT_MAX_TEXT, botTurnText, parseChatLines, parseChatTask, type BotChatTask,
} from '@/lib/bubaly-runtime/personal-chat';

type Line =
  | { key: string; role: 'member'; text: string; state: 'sent' | 'sending' | 'unconfirmed' }
  | { key: string; role: 'bot'; text: string; kind: 'reply' | 'question' | 'failed' | 'waiting' | 'slow' };

const POLL_GAP_MS = 2000;
/** About three minutes of asking before the screen stops and offers a refresh. */
const MAX_POLLS = 18;

async function post(body: Record<string, string>): Promise<BotChatTask | null> {
  const response = await fetch('/api/bot/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) return null;
  const json = await response.json().catch(() => null) as { task?: unknown } | null;
  return parseChatTask(json?.task);
}

export function BotChat() {
  const t = useTranslations();
  const [lines, setLines] = useState<Line[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const response = await fetch('/api/bot/chat', { cache: 'no-store' });
      const json = response.ok ? await response.json() as { lines?: unknown } : null;
      const read = parseChatLines(json?.lines);
      if (!read) throw new Error('unreadable');
      if (!alive.current) return;
      setLines(read.map((line) => line.role === 'member'
        ? { key: line.id, role: 'member', text: line.text, state: 'sent' }
        : { key: line.id, role: 'bot', text: line.text, kind: 'reply' }));
    } catch {
      if (alive.current) setLoadFailed(true);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [lines]);

  function showBotTurn(key: string, task: BotChatTask) {
    const turn = botTurnText(task);
    setLines((current) => current.map((line) => line.key === key && line.role === 'bot'
      ? { ...line, kind: turn.kind, text: turn.text } : line));
  }

  async function follow(key: string, first: BotChatTask) {
    let task = first;
    for (let polls = 0; !task.settled && polls < MAX_POLLS; polls += 1) {
      await new Promise((resolve) => setTimeout(resolve, POLL_GAP_MS));
      if (!alive.current) return;
      const next = await post({ action: 'reply', taskId: task.id }).catch(() => null);
      if (next) {
        task = next;
        showBotTurn(key, task);
      }
    }
    if (!task.settled && alive.current) {
      setLines((current) => current.map((line) => line.key === key && line.role === 'bot'
        ? { ...line, kind: 'slow' } : line));
    }
  }

  async function send() {
    const message = text.trim();
    if (!message || busy) return;
    const clientNonce = crypto.randomUUID();
    const memberKey = 'm-' + clientNonce;
    const botKey = 'b-' + clientNonce;
    setBusy(true);
    setText('');
    setLines((current) => [...current, { key: memberKey, role: 'member', text: message, state: 'sending' }]);
    const task = await post({ action: 'send', text: message, clientNonce }).catch(() => null);
    if (!alive.current) return;
    if (!task) {
      setLines((current) => current.map((line) => line.key === memberKey && line.role === 'member'
        ? { ...line, state: 'unconfirmed' } : line));
      setBusy(false);
      return;
    }
    setLines((current) => [
      ...current.map((line) => line.key === memberKey && line.role === 'member' ? { ...line, state: 'sent' as const } : line),
      { key: botKey, role: 'bot', text: '', kind: 'waiting' },
    ]);
    showBotTurn(botKey, task);
    setBusy(false);
    await follow(botKey, task);
  }

  return (
    <section aria-labelledby="bot-chat-title" className="flex min-h-[28rem] flex-col rounded-2xl border border-border bg-surface" data-testid="bot-chat">
      <header className="flex items-center justify-between gap-3 border-b border-border p-4">
        <div className="min-w-0">
          <h3 id="bot-chat-title" className="flex items-center gap-2 font-semibold">
            <Bot className="h-5 w-5 shrink-0 text-brand-text" aria-hidden />{t('botChat.title')}
          </h3>
          <p className="mt-1 text-sm text-muted">{t('botChat.privateNote')}</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading}
          className="focus-ring inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-elevated disabled:opacity-60">
          <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} aria-hidden />{t('botChat.refresh')}
        </button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite" aria-busy={loading}>
        {loading && lines.length === 0 && <p className="text-sm text-muted">{t('botChat.loading')}</p>}
        {loadFailed && <p role="alert" className="text-sm text-danger">{t('botChat.couldNotLoad')}</p>}
        {!loading && !loadFailed && lines.length === 0 && <p className="text-sm text-muted">{t('botChat.empty')}</p>}
        <ol className="space-y-3">
          {lines.map((line) => (
            <li key={line.key} data-testid={line.role === 'member' ? 'bot-chat-member-line' : 'bot-chat-bot-line'}
              className={cn('flex gap-2', line.role === 'member' && 'flex-row-reverse')}>
              <span className={cn('mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
                line.role === 'member' ? 'bg-elevated' : 'bg-brand/10 text-brand-text')}>
                {line.role === 'member' ? <UserRound className="h-4 w-4" aria-hidden /> : <Bot className="h-4 w-4" aria-hidden />}
                <span className="sr-only">{line.role === 'member' ? t('botChat.you') : t('botChat.yourBot')}</span>
              </span>
              <div className={cn('max-w-[80%] rounded-2xl px-3 py-2 text-sm',
                line.role === 'member' ? 'bg-brand text-white' : 'border border-border bg-elevated')}>
                {line.role === 'bot' && line.kind === 'waiting' && <p className="text-muted">{t('botChat.working')}</p>}
                {line.role === 'bot' && line.kind === 'slow' && <p className="text-muted">{t('botChat.stillWorking')}</p>}
                {line.role === 'bot' && line.kind === 'failed' && <p className="text-danger">{line.text || t('botChat.noReply')}</p>}
                {line.role === 'bot' && line.kind === 'question' && (
                  <p className="whitespace-pre-wrap"><span className="font-semibold">{t('botChat.asks')} </span>{line.text}</p>
                )}
                {line.role === 'bot' && line.kind === 'reply' && <p className="whitespace-pre-wrap">{line.text}</p>}
                {line.role === 'member' && <p className="whitespace-pre-wrap">{line.text}</p>}
                {line.role === 'member' && line.state === 'sending' && <p className="mt-1 text-xs opacity-80">{t('botChat.sending')}</p>}
                {line.role === 'member' && line.state === 'unconfirmed' && (
                  <p className="mt-1 text-xs opacity-90">{t('botChat.unconfirmed')}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
        <div ref={endRef} />
      </div>

      <form className="flex items-end gap-2 border-t border-border p-3"
        onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <label htmlFor="bot-chat-input" className="sr-only">{t('botChat.messageLabel')}</label>
        <textarea id="bot-chat-input" value={text} onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }}
          rows={2} maxLength={BOT_CHAT_MAX_TEXT} placeholder={t('botChat.placeholder')}
          className="focus-ring min-h-11 flex-1 resize-none rounded-xl border border-border bg-bg px-3 py-2 text-sm" />
        <button type="submit" disabled={busy || !text.trim()}
          className="focus-ring inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white disabled:opacity-60">
          <Send className="h-4 w-4" aria-hidden />{t('botChat.send')}
        </button>
      </form>
    </section>
  );
}
