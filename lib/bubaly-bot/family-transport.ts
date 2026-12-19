'use client';
// The transport for the family assistant inside the Bubaly Bot conversation:
// `POST /api/ai` streamed as SSE (lib/ai/result-cards.ts AssistantStreamEvent),
// with the conversation remembered exactly as the assistant page remembers it
// (lib/ai/conversation-session.ts), so the home conversation, the Ask Bubaly
// sheet and /dashboard/assistant are one conversation in a tab, not three.
//
// The full workspace (saved conversations, rename, delete, the plan pane and
// voice replies) stays on /dashboard/assistant. This is the lean half a
// conversation surface needs: rehydrate the latest turns, send, stream, stop,
// start over.
//
// Errors are kept as codes, not sentences, so the screen picks the words in
// the reader's language. A message the SERVER wrote (an `error` event, or a
// refusal body) is already in the reader's language and is passed through.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { settle } from '@/lib/supabase/settle';
import { runStatusCard, structuredContentFrom, type AssistantStreamEvent, type ResultCard } from '@/lib/ai/result-cards';
import {
  AssistantConversationActivity, assistantConversationKey, chronologicalMessages,
  consumeAssistantStream, readAssistantConversation, rememberAssistantConversation,
} from '@/lib/ai/conversation-session';
import { MAX_AI_CHAT_MESSAGE_CHARS } from '@/lib/ai/chat-request';

export type FamilyTurnError =
  | { code: 'server'; message: string }
  | { code: 'interrupted' | 'stopped' | 'not_saved' | 'unavailable' | 'too_long' };

export type FamilyTurn = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** Only on a reply: what Bubaly did, in the family-readable words the server sent. */
  actions?: { ok: boolean; summary: string }[];
  cards?: ResultCard[];
  /** True while this reply is still arriving. */
  streaming?: boolean;
  error?: FamilyTurnError | null;
  /** The member's words, kept on a failed reply so they can be put back in the composer. */
  retryText?: string;
};

/** How many of the latest turns a conversation surface rehydrates; the rest lives on /dashboard/assistant. */
export const FAMILY_TURN_WINDOW = 40;

function localId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function newConversationId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0; const v = c === 'x' ? r : (r & 0x3) | 0x8; return v.toString(16);
  });
}

/** Run ids without a card of their own become run cards, so a reopened reply still links to its runs. */
export function withRunCards(cards: ResultCard[], runIds: string[]): ResultCard[] {
  const seen = new Set(cards.filter((c): c is Extract<ResultCard, { kind: 'run_status' }> => c.kind === 'run_status').map((c) => c.run_id));
  return [...cards, ...runIds.filter((id) => !seen.has(id)).map((id) => runStatusCard({ runId: id }))];
}

/**
 * One stream event applied to the reply it belongs to. Pure, so the screen and
 * the tests agree on what each event means. A `done` that was not saved keeps
 * the text but says so: the next visit will not find it.
 */
export function applyAssistantEvent(turn: FamilyTurn, event: AssistantStreamEvent): FamilyTurn {
  switch (event.type) {
    case 'delta':
      return event.text ? { ...turn, content: turn.content + event.text } : turn;
    case 'action':
      return { ...turn, actions: [...(turn.actions ?? []), { ok: event.ok, summary: event.summary }] };
    case 'card':
      return { ...turn, cards: [...(turn.cards ?? []), event.card] };
    case 'run': {
      const already = (turn.cards ?? []).some((card) => card.kind === 'run_status' && card.run_id === event.runId);
      return already ? turn : { ...turn, cards: [...(turn.cards ?? []), runStatusCard({ runId: event.runId, status: event.status, summary: event.summary })] };
    }
    case 'error':
      return { ...turn, error: { code: 'server', message: event.error } };
    case 'done':
      return {
        ...turn,
        content: event.content || turn.content,
        streaming: false,
        ...(!event.persisted && !turn.error ? { error: { code: 'not_saved' as const } } : {}),
      };
    default:
      return turn;
  }
}

/** The words actually sent: the page the member was on, then their own. */
export function withPageContext(text: string, prefix: string | null): string {
  return prefix ? `${prefix} ${text}` : text;
}

type Row = { id: string; role: string; content: string; created_at: string; tool_results: unknown; structured_content: unknown };

export function turnsFromRows(rows: readonly Row[]): FamilyTurn[] {
  return chronologicalMessages(rows).map((row): FamilyTurn => {
    if (row.role !== 'assistant') return { id: row.id, role: 'user', content: row.content };
    const structured = structuredContentFrom(row.structured_content);
    const actions = Array.isArray(row.tool_results)
      ? (row.tool_results as { ok?: boolean; summary?: string; error?: string }[])
        .filter((r) => r && (r.summary || r.error))
        .map((r) => ({ ok: r.ok !== false, summary: (r.summary ?? r.error) as string }))
      : undefined;
    return {
      id: row.id,
      role: 'assistant',
      content: row.content,
      actions,
      cards: withRunCards(structured.cards, structured.runIds),
      ...(structured.responseError ? { error: { code: 'server' as const, message: structured.responseError } } : {}),
    };
  });
}

export type FamilyChat = {
  turns: FamilyTurn[];
  conversationId: string;
  /** The saved turns are being read. */
  loadingThread: boolean;
  /** The saved turns could not be read; what is on screen is what was there before. */
  threadFailed: boolean;
  /** A reply is streaming; `stop()` ends it. */
  streaming: boolean;
  /** `contextPrefix` (the page the member was on) is sent, and shown, ahead of their words. */
  send: (text: string, options?: { contextPrefix?: string | null }) => Promise<void>;
  stop: () => void;
  newConversation: () => void;
  reload: () => void;
};

export function useFamilyChat({ familyId, userId }: { familyId: string; userId: string }): FamilyChat {
  const storageKey = assistantConversationKey(userId, familyId);
  const [conversationId, setConversationId] = useState(newConversationId);
  const [turns, setTurns] = useState<FamilyTurn[]>([]);
  const [loadingThread, setLoadingThread] = useState(true);
  const [threadFailed, setThreadFailed] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [activity] = useState(() => new AssistantConversationActivity());
  const active = useRef(conversationId);
  const pending = useRef<{ controller: AbortController; replyId: string } | null>(null);

  const remember = useCallback((id: string) => {
    try { rememberAssistantConversation(window.sessionStorage, storageKey, id); } catch { /* Storage may be disabled. */ }
  }, [storageKey]);

  const startFresh = useCallback(() => {
    activity.invalidate();
    pending.current = null;
    const id = newConversationId();
    active.current = id;
    setConversationId(id);
    remember(id);
    setTurns([]);
    setStreaming(false);
    setThreadFailed(false);
    setLoadingThread(false);
  }, [activity, remember]);

  const open = useCallback(async (id: string) => {
    activity.invalidate();
    pending.current = null;
    setStreaming(false);
    const ticket = activity.begin();
    setLoadingThread(true);
    setThreadFailed(false);
    try {
      const supabase = createClient();
      // Absence is not an empty thread: the stored id can have been deleted on
      // another device or belong to a former session. Either way, start over.
      const owned = await settle(supabase.from('ai_conversations').select('id')
        .eq('id', id).eq('family_id', familyId).eq('user_id', userId)
        .abortSignal(ticket.controller.signal).maybeSingle());
      if (!ticket.current()) return;
      if (owned.error) { setThreadFailed(true); return; }
      if (!owned.data) { startFresh(); return; }
      const { data, error } = await settle(supabase.from('ai_messages')
        .select('id, role, content, created_at, tool_results, structured_content')
        .eq('conversation_id', id).eq('family_id', familyId)
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .limit(FAMILY_TURN_WINDOW).abortSignal(ticket.controller.signal));
      if (!ticket.current()) return;
      // A failed read must not look like an empty conversation: that would
      // hide real history behind a fresh start.
      if (error) { setThreadFailed(true); return; }
      active.current = id;
      setConversationId(id);
      setTurns(turnsFromRows((data ?? []) as Row[]));
    } finally {
      if (ticket.current()) setLoadingThread(false);
      ticket.finish();
    }
  }, [activity, familyId, userId, startFresh]);

  useEffect(() => {
    activity.activate();
    let stored: string | null = null;
    try { stored = readAssistantConversation(window.sessionStorage, storageKey); } catch { /* Storage denied. */ }
    if (stored) void open(stored);
    else { remember(active.current); setLoadingThread(false); }
    return () => activity.dispose();
  }, [activity, open, remember, storageKey]);

  const send = useCallback(async (text: string, options: { contextPrefix?: string | null } = {}) => {
    const words = text.trim();
    if (!words || pending.current) return;
    const message = withPageContext(words, options.contextPrefix ?? null);
    // The turn shows what was sent, prefix included, because that is what the
    // saved conversation will show on the next visit.
    const userTurn: FamilyTurn = { id: localId(), role: 'user', content: message };
    if (message.length > MAX_AI_CHAT_MESSAGE_CHARS) {
      setTurns((current) => [...current, userTurn, { id: localId(), role: 'assistant', content: '', error: { code: 'too_long' }, retryText: words }]);
      return;
    }
    const conversation = active.current;
    const ticket = activity.begin();
    const replyId = localId();
    pending.current = { controller: ticket.controller, replyId };
    setStreaming(true);
    setTurns((current) => [...current, userTurn, { id: replyId, role: 'assistant', content: '', actions: [], cards: [], streaming: true }]);
    const patch = (fn: (turn: FamilyTurn) => FamilyTurn) =>
      setTurns((current) => ticket.current() ? current.map((turn) => turn.id === replyId ? fn(turn) : turn) : current);

    try {
      const response = await fetch('/api/ai', {
        method: 'POST',
        // One key per send: a retry of the same request is answered from the
        // saved reply instead of being counted as a second turn (F19).
        headers: {
          'Content-Type': 'application/json', Accept: 'text/event-stream',
          'X-Bubaly-Family-Id': familyId, 'Idempotency-Key': localId(),
        },
        body: JSON.stringify({ conversationId: conversation, message }),
        signal: ticket.controller.signal,
      });
      if (!ticket.current()) return;
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => null) as { error?: unknown } | null;
        const serverMessage = typeof body?.error === 'string' && body.error.trim() ? body.error : null;
        patch((turn) => ({ ...turn, streaming: false, retryText: words,
          error: serverMessage ? { code: 'server', message: serverMessage } : { code: 'unavailable' } }));
        return;
      }
      remember(conversation);
      const result = await consumeAssistantStream(response.body, (event) => {
        if (ticket.current()) patch((turn) => applyAssistantEvent(turn, event));
      }, ticket.controller.signal);
      if (!ticket.current()) return;
      if (!result.completed) patch((turn) => ({ ...turn, streaming: false, error: turn.error ?? { code: 'interrupted' } }));
    } catch {
      if (!ticket.current()) return;
      patch((turn) => ({ ...turn, streaming: false, retryText: words, error: turn.error ?? { code: 'interrupted' } }));
    } finally {
      if (ticket.current()) {
        pending.current = null;
        setStreaming(false);
      }
      ticket.finish();
    }
  }, [activity, familyId, remember]);

  const stop = useCallback(() => {
    const current = pending.current;
    if (!current) return;
    current.controller.abort();
    pending.current = null;
    setStreaming(false);
    setTurns((all) => all.map((turn) => turn.id === current.replyId
      ? { ...turn, streaming: false, error: turn.error ?? { code: 'stopped' } } : turn));
  }, []);

  return {
    turns, conversationId, loadingThread, threadFailed, streaming, send, stop,
    newConversation: startFresh,
    reload: () => void open(active.current),
  };
}
