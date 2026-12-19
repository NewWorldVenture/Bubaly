'use client';
// The Bubaly Bot conversation: the centerpiece of the signed-in app. The same
// component is the home page's conversation (`variant="home"`) and the Ask
// Bubaly sheet every page can open (`variant="sheet"`), so asking Bubaly feels
// the same wherever the member is.
//
// Which engine answers is decided on the server (lib/bubaly-bot/engine.ts) and
// passed in; this file only shows the conversation:
//   personal → the member's own bot (lib/bubaly-bot/personal-transport.ts)
//   family   → the family assistant, streamed with result cards
//              (lib/bubaly-bot/family-transport.ts), the same conversation as
//              /dashboard/assistant in this tab
//   offline  → a calm, honest card. No chat box that would fail on first send.
//
// Real data only: every line on screen is one the member typed or one the bot
// wrote. Suggestions come from the caller (built from the family's real data);
// with none, the screen shows none rather than inventing examples.
import { BUBALY_FOCUS_COMPOSER_EVENT, BUBALY_HOME_COMPOSER_ID, BUBALY_PREFILL_EVENT } from '@/components/bubaly-bot/shell-events';
import { BUBALY_ASK_EVENT } from '@/components/bubaly-home/ask';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  ArrowDown, CalendarDays, Camera, CheckCircle2, CircleAlert, ListChecks, MessageSquarePlus,
  RefreshCw, Send, Settings, Sparkles, Square, X, ExternalLink,
} from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useApp } from '@/components/app/app-context';
import { MicButton } from '@/components/voice/mic-button';
import { ResultCardView } from '@/components/ai/cards';
import { ChatScreen } from '@/components/family-os/chat-screen';
import { useIsTouchDevice } from '@/lib/hooks/use-media-query';
import { isManager } from '@/lib/constants/roles';
import { cn } from '@/lib/utils/cn';
import type { ResultCard } from '@/lib/ai/result-cards';
import { BOT_CHAT_MAX_TEXT } from '@/lib/bubaly-runtime/personal-chat';
import { MAX_AI_CHAT_MESSAGE_CHARS } from '@/lib/ai/chat-request';
import type { BubalyEngine } from '@/lib/bubaly-bot/types';
import { usePersonalChat } from '@/lib/bubaly-bot/personal-transport';
import { useFamilyChat, type FamilyTurnError } from '@/lib/bubaly-bot/family-transport';
import { composerEnterKeyHint, composerSendsOnKey } from '@/lib/bubaly-bot/composer';

export type { BubalyEngine } from '@/lib/bubaly-bot/types';

export type BubalyConversationProps = {
  engine: BubalyEngine;
  variant: 'home' | 'sheet';          // home = full column, sheet = drawer/bottom sheet
  memberName?: string | null;          // first name for the greeting placeholder
  botName?: string | null;             // the member's bot name, default "Bubaly"
  pageContext?: string | null;         // e.g. "Calendar" when opened from a page
  suggestions?: { label: string; prompt: string }[];
  autoFocus?: boolean;
  className?: string;
};

type Tr = ReturnType<typeof useTranslations>;

/* ───────────────────────── View model ─────────────────────────
   Both engines are mapped onto one shape, so the thread looks and behaves
   the same whoever answers. */

type MemberTurn = { key: string; role: 'member'; text: string; note?: 'sending' | 'unconfirmed' };
type BotTurn = {
  key: string;
  role: 'bot';
  text: string;
  /** typing: nothing yet · working: actions or cards but no words yet · slow: gave up following. */
  state: 'typing' | 'working' | 'reply' | 'question' | 'failed' | 'slow';
  actions?: { ok: boolean; summary: string }[];
  cards?: ResultCard[];
  error?: string | null;
  retryText?: string;
};
type Turn = MemberTurn | BotTurn;

type FrameProps = BubalyConversationProps & {
  botLabel: string;
  turns: Turn[];
  loading: boolean;
  loadFailed: boolean;
  onReload: () => void;
  /** Sending is refused (a send is waiting for the server, or the thread is loading). */
  sendBlocked: boolean;
  /** A reply is streaming and can be stopped. */
  onStop?: () => void;
  onSend: (text: string, contextPrefix: string | null) => void;
  onNewConversation?: () => void;
  fullConversationHref: string;
  maxLength: number;
  canDecide: boolean;
};

/* ───────────────────────── Entry point ───────────────────────── */

export function BubalyConversation(props: BubalyConversationProps) {
  if (props.engine === 'personal') return <PersonalConversation {...props} />;
  if (props.engine === 'family') return <FamilyConversation {...props} />;
  return <OfflineConversation {...props} />;
}

function useBotLabel(botName?: string | null) {
  return botName?.trim() || 'Bubaly';
}

/* ───────────────────────── Personal engine ───────────────────────── */

function PersonalConversation(props: BubalyConversationProps) {
  const botLabel = useBotLabel(props.botName);
  const chat = usePersonalChat();
  const turns: Turn[] = chat.lines.map((line) => line.role === 'member'
    ? { key: line.key, role: 'member', text: line.text, note: line.state === 'sent' ? undefined : line.state }
    : {
      key: line.key, role: 'bot', text: line.text,
      state: line.kind === 'waiting' ? 'typing' : line.kind,
    });
  return (
    <ConversationFrame
      {...props}
      botLabel={botLabel}
      turns={turns}
      loading={chat.loading}
      loadFailed={chat.loadFailed}
      onReload={() => void chat.load()}
      sendBlocked={chat.busy}
      onSend={(text, prefix) => void chat.send(prefix ? `${prefix} ${text}` : text)}
      fullConversationHref="/dashboard/family-os?tab=chat"
      maxLength={BOT_CHAT_MAX_TEXT}
      // The member's own bot sends no result cards, so there is nothing to decide.
      canDecide={false}
    />
  );
}

/* ───────────────────────── Family engine ───────────────────────── */

function familyErrorText(error: FamilyTurnError, t: Tr, botLabel: string): string {
  switch (error.code) {
    case 'server': return error.message;
    case 'interrupted': return t('bubalyBot.errorInterrupted');
    case 'stopped': return t('bubalyBot.errorStopped');
    case 'not_saved': return t('bubalyBot.errorNotSaved');
    case 'too_long': return t('bubalyBot.errorTooLong');
    case 'unavailable': return t('bubalyBot.errorUnavailable', { bot: botLabel });
  }
}

function FamilyConversation(props: BubalyConversationProps) {
  const t = useTranslations();
  const botLabel = useBotLabel(props.botName);
  const { userId, familyId, role, selfMember } = useApp();
  // A changed identity remounts the session, so one household's turns never
  // render under the next one while an effect catches up.
  return (
    <FamilySession key={`${userId}:${familyId}:${selfMember?.id ?? ''}:${role}`}
      {...props} botLabel={botLabel} userId={userId} familyId={familyId} canDecide={isManager(role)} t={t} />
  );
}

function FamilySession({ botLabel, userId, familyId, canDecide, t, ...props }: BubalyConversationProps & {
  botLabel: string; userId: string; familyId: string; canDecide: boolean; t: Tr;
}) {
  const chat = useFamilyChat({ familyId, userId });
  const turns: Turn[] = chat.turns.map((turn): Turn => {
    if (turn.role === 'user') return { key: turn.id, role: 'member', text: turn.content };
    const hasOutcome = (turn.actions?.length ?? 0) > 0 || (turn.cards?.length ?? 0) > 0;
    return {
      key: turn.id,
      role: 'bot',
      text: turn.content,
      state: turn.content ? 'reply' : turn.streaming ? (hasOutcome ? 'working' : 'typing') : turn.error ? 'failed' : 'reply',
      actions: turn.actions,
      cards: turn.cards,
      error: turn.error ? familyErrorText(turn.error, t, botLabel) : null,
      retryText: turn.retryText,
    };
  });
  return (
    <ConversationFrame
      {...props}
      botLabel={botLabel}
      turns={turns}
      loading={chat.loadingThread}
      loadFailed={chat.threadFailed}
      onReload={chat.reload}
      sendBlocked={chat.streaming || chat.loadingThread}
      onStop={chat.streaming ? chat.stop : undefined}
      onSend={(text, prefix) => void chat.send(text, { contextPrefix: prefix })}
      onNewConversation={chat.newConversation}
      fullConversationHref="/dashboard/assistant"
      maxLength={MAX_AI_CHAT_MESSAGE_CHARS}
      canDecide={canDecide}
    />
  );
}

/* ───────────────────────── Offline ───────────────────────── */

const OFFLINE_LINKS = [
  { href: '/dashboard/calendar', icon: CalendarDays, key: 'bubalyBot.offlineCalendar' },
  { href: '/dashboard/todos', icon: ListChecks, key: 'bubalyBot.offlineTodos' },
  { href: '/dashboard/settings', icon: Settings, key: 'bubalyBot.offlineSettings' },
] as const;

function OfflineConversation({ variant, botName, className }: BubalyConversationProps) {
  const t = useTranslations();
  const botLabel = useBotLabel(botName);
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      data-testid="bubaly-conversation"
      data-engine="offline"
      className={cn('rounded-3xl border border-border bg-surface/60 text-center', variant === 'home' ? 'p-6 sm:p-8' : 'p-5', className)}
    >
      <div className="mx-auto grid w-fit place-items-center">
        <BubalyAvatar size="lg" muted />
      </div>
      <h2 id={titleId} className="mt-4 text-lg font-semibold text-fg sm:text-xl">{t('bubalyBot.offlineTitle', { bot: botLabel })}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">{t('bubalyBot.offlineBody')}</p>
      <ul className="mt-5 flex flex-wrap justify-center gap-2">
        {OFFLINE_LINKS.map(({ href, icon: Icon, key }) => (
          <li key={href}>
            <Link href={href} className="focus-ring inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-bg/40 px-4 text-sm font-medium text-fg transition hover:border-brand/40 hover:bg-elevated">
              <Icon className="h-4 w-4 text-brand-text" aria-hidden />{t(key)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ───────────────────────── Avatar ───────────────────────── */

/**
 * Bubaly's face: the brand orb from components/app/ai-orb.tsx. `live` adds the
 * breathing rings (the `.ai-orb` class, which stops under reduced motion) and
 * is kept for the turn that is being written, so a long thread is not a wall
 * of animation.
 */
export function BubalyAvatar({ size = 'sm', live = false, muted = false }: { size?: 'sm' | 'md' | 'lg'; live?: boolean; muted?: boolean }) {
  const box = size === 'lg' ? 'h-14 w-14' : size === 'md' ? 'h-10 w-10' : 'h-8 w-8';
  const icon = size === 'lg' ? 'h-6 w-6' : size === 'md' ? 'h-5 w-5' : 'h-4 w-4';
  if (live) {
    return <span aria-hidden className={cn('ai-orb shrink-0', box)}><Sparkles className={cn(icon, 'text-brand-text')} /></span>;
  }
  return (
    <span aria-hidden className={cn('grid shrink-0 place-items-center rounded-full', box,
      muted ? 'border border-border bg-elevated text-muted' : 'bg-gradient-to-br from-violet-500 to-blue-600 text-white shadow-glow')}>
      <Sparkles className={icon} />
    </span>
  );
}

/* ───────────────────────── The frame ───────────────────────── */

function ConversationFrame(props: FrameProps) {
  const {
    variant, engine, memberName, botLabel, pageContext, suggestions = [], autoFocus, className,
    turns, loading, loadFailed, onReload, sendBlocked, onStop, onSend, onNewConversation,
    fullConversationHref, maxLength, canDecide,
  } = props;
  const t = useTranslations();
  const touch = useIsTouchDevice();
  const [input, setInput] = useState('');
  // The page the sheet was opened from rides along with the first message
  // only; the member can take it off before sending.
  const [contextPending, setContextPending] = useState(Boolean(pageContext));
  useEffect(() => { setContextPending(Boolean(pageContext)); }, [pageContext]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  // Home: the composer bar under the thread (sticky above the phone's tabs).
  const dockRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const engaged = useRef(false);
  const [showJump, setShowJump] = useState(false);

  const empty = turns.length === 0;
  const last = turns[turns.length - 1];
  const writing = last?.role === 'bot' && (last.state === 'typing' || last.state === 'working');
  const isHome = variant === 'home';
  const name = memberName?.trim().split(/\s+/)[0] || '';
  const placeholder = name
    ? t('bubalyBot.placeholderNamed', { bot: botLabel, name })
    : t('bubalyBot.placeholder', { bot: botLabel });

  const submit = useCallback((raw: string) => {
    const text = raw.trim();
    if (!text || sendBlocked) return;
    const prefix = contextPending && pageContext ? t('bubalyBot.contextPrefix', { page: pageContext }) : null;
    setContextPending(false);
    engaged.current = true;
    pinned.current = true;
    onSend(text, prefix);
  }, [sendBlocked, contextPending, pageContext, onSend, t]);

  const sendInput = () => {
    if (!input.trim() || sendBlocked) return;
    submit(input);
    setInput('');
  };

  // Focus on open. On a touch screen the home page does not raise the keyboard
  // by itself (it would cover the page the member just arrived on); a sheet the
  // member opened on purpose does.
  useEffect(() => {
    if (!autoFocus) return;
    const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches;
    if (isHome && coarse) return;
    textareaRef.current?.focus({ preventScroll: true });
  }, [autoFocus, isHome]);

  // On home, the rest of the app hands prompts to this composer: the family
  // tiles and chips (`bubaly:ask`) and the app-wide Ask Bubaly button or
  // Ctrl/Cmd+K (`bubaly:prefill`, `bubaly:focus-composer`). The prompt is put
  // in the box and focused; nothing is sent until the member presses Send.
  useEffect(() => {
    if (!isHome) return;
    const take = (event: Event) => {
      const prompt = (event as CustomEvent<{ prompt?: unknown }>).detail?.prompt;
      if (typeof prompt === 'string' && prompt.trim()) {
        setInput(prompt.trim());
        event.preventDefault();
      }
      window.setTimeout(() => textareaRef.current?.focus({ preventScroll: false }), 0);
    };
    const events = [BUBALY_ASK_EVENT, BUBALY_PREFILL_EVENT, BUBALY_FOCUS_COMPOSER_EVENT];
    for (const name of events) window.addEventListener(name, take);
    return () => { for (const name of events) window.removeEventListener(name, take); };
  }, [isHome]);

  // Grow the composer with its text where `field-sizing` is not supported.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el || (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content'))) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  // Follow the newest turn while the member is at the bottom; otherwise offer
  // a way back instead of yanking them away from what they were reading.
  useEffect(() => {
    if (empty) return;
    if (!pinned.current) { setShowJump(true); return; }
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const el = threadRef.current;
    if (el && el.scrollHeight > el.clientHeight + 1) {
      el.scrollTo({ top: el.scrollHeight, behavior: reduce || !engaged.current ? 'auto' : 'smooth' });
    } else if (engaged.current) {
      // The thread grows with the page (no scroller of its own): bring the
      // newest turn into view only once the member has asked something, so
      // arriving on home never scrolls past the greeting.
      // The composer bar sticks over the bottom of the page (above the phone's
      // tabs), so stop the newest turn above it instead of behind it.
      const end = endRef.current;
      const dock = dockRef.current;
      if (end && dock) {
        const offset = Number.parseFloat(window.getComputedStyle(dock).bottom) || 0;
        end.style.scrollMarginBottom = `${Math.ceil(dock.offsetHeight + offset)}px`;
      }
      end?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    }
  }, [turns, empty]);

  const onThreadScroll = () => {
    const el = threadRef.current;
    if (!el) return;
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (pinned.current) setShowJump(false);
  };
  const jumpToLatest = () => {
    pinned.current = true;
    setShowJump(false);
    const el = threadRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  const composer = (
    <Composer
      variant={variant}
      textareaRef={textareaRef}
      value={input}
      onChange={setInput}
      onSend={sendInput}
      onStop={onStop}
      onTranscript={submit}
      sendBlocked={sendBlocked}
      placeholder={placeholder}
      botLabel={botLabel}
      maxLength={maxLength}
      touch={touch}
      contextChip={contextPending && pageContext ? (
        <span className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border border-brand/30 bg-brand/10 py-0.5 pl-3 pr-1 text-xs font-medium text-brand-text">
          <span className="truncate">{t('bubalyBot.contextChip', { page: pageContext })}</span>
          <button type="button" onClick={() => setContextPending(false)} aria-label={t('bubalyBot.contextRemove', { page: pageContext })}
            className="focus-ring coarse:min-h-11 coarse:min-w-11 grid h-6 w-6 shrink-0 place-items-center rounded-full hover:bg-brand/15">
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </span>
      ) : null}
    />
  );

  const chips = suggestions.length > 0 ? (
    <SuggestionChips suggestions={suggestions} disabled={sendBlocked} onPick={submit} slim={!empty} bleed={isHome && empty} label={t('bubalyBot.suggestions')} />
  ) : null;

  const thread = (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={threadRef}
        onScroll={onThreadScroll}
        // Home: the thread grows with the page and never scrolls by itself, so
        // it does not clip either (a scroller cut the bubbles' glow into a box).
        className={cn('min-h-0 flex-1', isHome ? 'px-1 py-4' : 'overflow-y-auto overscroll-contain px-1 py-3')}
      >
        <ol
          aria-live="polite"
          // Busy while a reply is arriving, so a screen reader reads the
          // finished reply once instead of every streamed fragment.
          aria-busy={loading || Boolean(onStop) || writing}
          className="space-y-5"
        >
          {turns.map((turn, index) => (
            <TurnView key={turn.key} turn={turn} botLabel={botLabel} canDecide={canDecide}
              live={turn.role === 'bot' && index === turns.length - 1 && (turn.state === 'typing' || turn.state === 'working')}
              compact={!isHome} onAsk={submit} onReload={onReload} onEdit={(text) => { setInput(text); textareaRef.current?.focus(); }} />
          ))}
        </ol>
        <div ref={endRef} />
      </div>
      {showJump && (
        <button type="button" onClick={jumpToLatest}
          className="focus-ring coarse:min-h-11 absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-elevated px-3 py-1.5 text-xs font-semibold text-fg shadow-glass">
          <ArrowDown className="h-3.5 w-3.5" aria-hidden />{t('bubalyBot.jumpToLatest')}
        </button>
      )}
    </div>
  );

  const status = loading && empty ? (
    <p role="status" className="flex items-center gap-2 px-1 py-3 text-sm text-muted">
      <RefreshCw className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />{t('bubalyBot.loading')}
    </p>
  ) : loadFailed ? (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">
      <CircleAlert className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{t('bubalyBot.couldNotLoad')}</span>
      <button type="button" onClick={onReload} className="focus-ring inline-flex min-h-11 items-center rounded-lg border border-current px-3 text-xs font-semibold">
        {t('bubalyBot.retry')}
      </button>
    </div>
  ) : null;

  const toolbar = !empty && (onNewConversation || isHome) ? (
    <div className="flex items-center justify-end gap-1 text-xs">
      <Link href={fullConversationHref} className="focus-ring coarse:min-h-11 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 font-medium text-muted hover:bg-elevated hover:text-fg">
        <ExternalLink className="h-3.5 w-3.5" aria-hidden />{t('bubalyBot.openFull')}
      </Link>
      {onNewConversation && (
        <button type="button" onClick={onNewConversation} disabled={Boolean(onStop)}
          className="focus-ring coarse:min-h-11 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 font-medium text-muted hover:bg-elevated hover:text-fg disabled:opacity-50">
          <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden />{t('bubalyBot.newConversation')}
        </button>
      )}
    </div>
  ) : null;

  return (
    <section
      data-testid="bubaly-conversation"
      data-engine={engine}
      data-variant={variant}
      aria-label={t('bubalyBot.conversationLabel', { bot: botLabel })}
      className={cn('flex min-h-0 min-w-0 flex-1 flex-col', className)}
    >
      {isHome && <ChatScreen />}
      {isHome && empty ? (
        // Home, nothing said yet: the composer is the invitation, the
        // suggestions sit right under it.
        <div className="flex flex-col gap-3">
          {composer}
          {status}
          {chips}
        </div>
      ) : (
        <>
          {toolbar}
          {status}
          {empty ? <SheetEmpty botLabel={botLabel} loading={loading} /> : thread}
          <div ref={isHome ? dockRef : undefined} className={cn('flex flex-col gap-2 bg-bg/80 pt-2 backdrop-blur supports-[backdrop-filter]:bg-bg/60',
            isHome && 'sticky bottom-[calc(4rem+var(--safe-bottom))] z-10 pb-2 lg:bottom-0')}>
            {chips}
            {composer}
            {isHome && <p className="px-1 text-center text-xs text-muted">{t('bubalyBot.mistakes', { bot: botLabel })}</p>}
          </div>
        </>
      )}
    </section>
  );
}

function SheetEmpty({ botLabel, loading }: { botLabel: string; loading: boolean }) {
  const t = useTranslations();
  if (loading) return <div className="flex-1" />;
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-6 text-center">
      <BubalyAvatar size="md" live />
      <p className="mt-4 text-base font-semibold text-fg">{t('bubalyBot.emptyTitle', { bot: botLabel })}</p>
      <p className="mt-1 max-w-xs text-sm text-muted">{t('bubalyBot.emptyBody')}</p>
    </div>
  );
}

/* ───────────────────────── Suggestions ───────────────────────── */

function SuggestionChips({ suggestions, disabled, onPick, slim, bleed = false, label }: {
  suggestions: { label: string; prompt: string }[];
  disabled: boolean;
  onPick: (prompt: string) => void;
  slim: boolean;
  /** Phones, on home: the row scrolls out to the screen's edges, like the status chips above it. */
  bleed?: boolean;
  label: string;
}) {
  return (
    <ul
      aria-label={label}
      className={cn('flex min-w-0 gap-2 overflow-x-auto scrollbar-none', !slim && 'sm:flex-wrap sm:overflow-visible',
        bleed && '-mx-3 px-3 sm:mx-0 sm:px-0')}
    >
      {suggestions.map((suggestion) => (
        <li key={suggestion.label + suggestion.prompt} className="shrink-0">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onPick(suggestion.prompt)}
            className={cn(
              'focus-ring coarse:min-h-11 inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border bg-surface/60 text-fg transition hover:border-brand/40 hover:bg-elevated disabled:opacity-50',
              slim ? 'h-9 px-3 text-xs font-medium' : 'h-10 px-4 text-sm',
            )}
          >
            <Sparkles className={cn('shrink-0 text-brand-text', slim ? 'h-3.5 w-3.5' : 'h-4 w-4')} aria-hidden />
            {suggestion.label}
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ───────────────────────── One turn ───────────────────────── */

function TurnView({ turn, botLabel, canDecide, live, compact, onAsk, onReload, onEdit }: {
  turn: Turn;
  botLabel: string;
  canDecide: boolean;
  live: boolean;
  compact: boolean;
  onAsk: (text: string) => void;
  onReload: () => void;
  onEdit: (text: string) => void;
}) {
  const t = useTranslations();
  if (turn.role === 'member') {
    return (
      <li className="assistant-message-enter flex justify-end" data-testid="bubaly-member-turn">
        <span className="sr-only">{t('bubalyBot.you')}: </span>
        <div className="flex max-w-[85%] min-w-0 flex-col items-end sm:max-w-[75%]">
          <p className="whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-brand px-4 py-2.5 text-[15px] leading-relaxed text-brand-fg shadow-glow sm:text-sm">
            {turn.text}
          </p>
          {turn.note === 'sending' && <p className="mt-1 text-xs text-muted">{t('bubalyBot.sending')}</p>}
          {turn.note === 'unconfirmed' && (
            <p role="alert" className="mt-1 flex items-start gap-1 text-right text-xs font-medium text-warning">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{t('bubalyBot.unconfirmed', { bot: botLabel })}
            </p>
          )}
        </div>
      </li>
    );
  }

  const hasText = turn.text.trim().length > 0;
  return (
    <li className="assistant-message-enter flex gap-3" data-testid="bubaly-bot-turn">
      <span className="mt-0.5"><BubalyAvatar live={live} /></span>
      <div className="min-w-0 flex-1 space-y-2">
        <span className="sr-only">{botLabel}: </span>
        {turn.state === 'typing' && (
          <div className="inline-flex items-center gap-1.5 rounded-2xl rounded-tl-md border border-border bg-elevated/60 px-4 py-3"
            role="status" aria-label={t('bubalyBot.typing', { bot: botLabel })}>
            {[0, 1, 2].map((i) => (
              <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-brand/80 motion-reduce:animate-none" style={{ animationDelay: `${i * 0.15}s` }} />
            ))}
          </div>
        )}
        {turn.state === 'working' && !hasText && (
          <p role="status" className="inline-flex rounded-2xl rounded-tl-md border border-border bg-elevated/60 px-4 py-2.5 text-sm text-muted">{t('bubalyBot.working')}</p>
        )}
        {turn.state === 'slow' && (
          <div className="rounded-2xl rounded-tl-md border border-border bg-elevated/60 px-4 py-2.5 text-sm text-muted">
            <p>{t('bubalyBot.stillWorking', { bot: botLabel })}</p>
            <button type="button" onClick={onReload} className="focus-ring mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-fg hover:bg-elevated">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />{t('bubalyBot.refresh')}
            </button>
          </div>
        )}
        {turn.state === 'failed' && !turn.error && (
          <p className="rounded-2xl rounded-tl-md border border-danger/30 bg-danger/5 px-4 py-2.5 text-sm text-danger">
            {hasText ? turn.text : t('bubalyBot.noReply', { bot: botLabel })}
          </p>
        )}
        {(turn.state === 'reply' || turn.state === 'question' || turn.state === 'working') && hasText && (
          <div className="w-fit max-w-full rounded-2xl rounded-tl-md border border-border bg-elevated/60 px-4 py-2.5 text-[15px] leading-relaxed text-fg sm:text-sm">
            {turn.state === 'question' && <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-brand-text">{t('bubalyBot.asks', { bot: botLabel })}</p>}
            <p className="whitespace-pre-wrap break-words">{turn.text}</p>
          </div>
        )}
        {turn.actions && turn.actions.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label={t('bubalyBot.whatItDid', { bot: botLabel })}>
            {turn.actions.map((action, i) => (
              <li key={i} className={cn('inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-xs',
                action.ok ? 'border-success/30 bg-success/10 text-success' : 'border-danger/30 bg-danger/10 text-danger')}>
                {action.ok ? <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden /> : <CircleAlert className="h-3 w-3 shrink-0" aria-hidden />}
                <span className="min-w-0 break-words">{action.summary}</span>
              </li>
            ))}
          </ul>
        )}
        {turn.cards && turn.cards.length > 0 && (
          <div className="space-y-3" aria-label={t('bubalyBot.results')} role="group">
            {turn.cards.map((card, i) => (
              <ResultCardView key={`${turn.key}:${i}`} card={card} compact={compact} canDecide={canDecide} onAsk={onAsk} />
            ))}
          </div>
        )}
        {turn.error && (
          <div role="alert" className="rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">
            <p>{turn.error}</p>
            {turn.retryText && (
              <button type="button" onClick={() => onEdit(turn.retryText!)} className="focus-ring mt-2 inline-flex min-h-11 items-center rounded-lg border border-current px-3 font-semibold">
                {t('bubalyBot.editRetry')}
              </button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/* ───────────────────────── Composer ───────────────────────── */

function Composer({
  variant, textareaRef, value, onChange, onSend, onStop, onTranscript, sendBlocked, placeholder, botLabel, maxLength, touch, contextChip,
}: {
  variant: 'home' | 'sheet';
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop?: () => void;
  onTranscript: (text: string) => void;
  sendBlocked: boolean;
  placeholder: string;
  botLabel: string;
  maxLength: number;
  touch: boolean;
  contextChip: ReactNode;
}) {
  const t = useTranslations();
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const isHome = variant === 'home';
  const generatedId = useId();
  // The home composer carries the id the app frame looks for, so Ask Bubaly
  // on /home focuses it instead of opening a second conversation in a sheet.
  const inputId = variant === 'home' ? BUBALY_HOME_COMPOSER_ID : generatedId;
  const canSend = !sendBlocked && value.trim().length > 0;

  return (
    <div className="min-w-0">
      {voiceError && (
        <div role="alert" className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
          <span className="min-w-0">{voiceError}</span>
          <button type="button" onClick={() => setVoiceError(null)} aria-label={t('bubalyBot.dismiss')}
            className="focus-ring coarse:min-h-11 coarse:min-w-11 grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-warning/15">
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}
      <form
        onSubmit={(event) => { event.preventDefault(); onSend(); }}
        className={cn('ai-composer flex flex-col gap-2 border focus-within:ring-2 focus-within:ring-brand/30', isHome ? 'rounded-2xl p-3 sm:p-4' : 'rounded-2xl p-2.5')}
      >
        {contextChip && <div className="flex min-w-0">{contextChip}</div>}
        <div className="flex min-w-0 items-end gap-2">
          <label htmlFor={inputId} className="sr-only">{t('bubalyBot.messageLabel', { bot: botLabel })}</label>
          <textarea
            id={inputId}
            ref={textareaRef}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (composerSendsOnKey({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode }, { touch })) {
                event.preventDefault();
                onSend();
              }
            }}
            rows={1}
            maxLength={maxLength}
            placeholder={placeholder}
            enterKeyHint={composerEnterKeyHint(touch)}
            autoComplete="off"
            data-testid="bubaly-composer-input"
            className={cn(
              'max-h-40 min-w-0 flex-1 resize-none bg-transparent text-base leading-7 text-fg outline-none placeholder:text-muted [field-sizing:content]',
              isHome ? 'min-h-12 px-1 py-2 sm:text-lg' : 'min-h-11 px-1 py-2 sm:text-sm sm:leading-6',
            )}
          />
        </div>
        <div className="flex items-center gap-1.5">
          <MicButton size={isHome ? 'md' : 'sm'} disabled={sendBlocked} onTranscript={onTranscript} onError={setVoiceError} />
          {isHome && (
            <Link href="/capture" aria-label={t('bubalyBot.photo')} title={t('bubalyBot.photo')}
              className="focus-ring grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-elevated hover:text-fg">
              <Camera className="h-5 w-5" aria-hidden />
            </Link>
          )}
          <span className="ml-auto" />
          {onStop ? (
            <button type="button" onClick={onStop} aria-label={t('bubalyBot.stop')}
              className="focus-ring inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full border border-border bg-elevated px-4 text-sm font-semibold text-fg hover:bg-surface">
              <Square className="h-4 w-4 fill-current" aria-hidden /><span className="hidden sm:inline">{t('bubalyBot.stop')}</span>
            </button>
          ) : (
            <button type="submit" disabled={!canSend} aria-label={t('bubalyBot.send')}
              className="ai-send focus-ring grid h-11 w-11 shrink-0 place-items-center rounded-full text-white disabled:cursor-not-allowed disabled:opacity-40">
              <Send className="h-5 w-5" aria-hidden />
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
