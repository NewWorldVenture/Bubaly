'use client';
// The transport for a member's chat with their own Bubaly bot, shared by the
// Family OS chat tab (components/family-os/bot-chat.tsx) and the Bubaly Bot
// conversation (components/bubaly-bot/conversation.tsx), so the two screens can
// never disagree about what a turn means.
//
// Lines come from the bot server through /api/bot/chat; nothing here is sample
// text. A reply shows only once the bot has written it, and a send the server
// could not confirm is marked `unconfirmed` rather than pretending it went
// through or sending it twice: the send may have reached the bot, and a second
// send would be a second task.
//
// It is a small store rather than a hook so its behaviour (what a send posts,
// how a reply is followed, when it gives up) can be checked without a DOM; the
// hook at the bottom only connects it to React.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { botTurnText, parseChatLines, parseChatTask, type BotChatTask } from '@/lib/bubaly-runtime/personal-chat';

export type PersonalLine =
  | { key: string; role: 'member'; text: string; state: 'sent' | 'sending' | 'unconfirmed' }
  | { key: string; role: 'bot'; text: string; kind: 'reply' | 'question' | 'failed' | 'waiting' | 'slow' };

export type PersonalChatSnapshot = {
  lines: PersonalLine[];
  /** The history read is in flight. */
  loading: boolean;
  /** The history could not be read; the lines on screen are whatever was there before. */
  loadFailed: boolean;
  /** A send is waiting for the server to confirm it reached the bot. */
  busy: boolean;
};

export type PersonalChatDeps = {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  nonce?: () => string;
  pollGapMs?: number;
  maxPolls?: number;
};

export const PERSONAL_POLL_GAP_MS = 2000;
/** About three minutes of asking before the screen stops and says it is still working. */
export const PERSONAL_MAX_POLLS = 18;

export const INITIAL_PERSONAL_SNAPSHOT: PersonalChatSnapshot = Object.freeze({
  lines: [], loading: true, loadFailed: false, busy: false,
}) as PersonalChatSnapshot;

export type PersonalChat = {
  getSnapshot: () => PersonalChatSnapshot;
  subscribe: (listener: () => void) => () => void;
  /** Reads the history again. Safe to call while a reply is being followed. */
  load: () => Promise<void>;
  /** Sends one message; resolves once the reply has settled, been given up on, or the send was refused. */
  send: (text: string) => Promise<void>;
  /** Starts (or restarts, after a StrictMode probe) answering to the screen. */
  activate: () => void;
  /** Stops every pending poll and state update. */
  dispose: () => void;
};

export function createPersonalChat(deps: PersonalChatDeps = {}): PersonalChat {
  const doFetch = deps.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const nonce = deps.nonce ?? (() => crypto.randomUUID());
  const pollGap = deps.pollGapMs ?? PERSONAL_POLL_GAP_MS;
  const maxPolls = deps.maxPolls ?? PERSONAL_MAX_POLLS;

  let snapshot: PersonalChatSnapshot = INITIAL_PERSONAL_SNAPSHOT;
  const listeners = new Set<() => void>();
  // One generation per mount: a dispose bumps it, so a poll or a history read
  // that started under an earlier mount can never write into a later one.
  let generation = 0;
  let alive = true;

  const set = (next: Partial<PersonalChatSnapshot> | ((current: PersonalChatSnapshot) => Partial<PersonalChatSnapshot>)) => {
    const patch = typeof next === 'function' ? next(snapshot) : next;
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };
  const mapLines = (fn: (line: PersonalLine) => PersonalLine) => set((current) => ({ lines: current.lines.map(fn) }));

  async function post(body: Record<string, string>): Promise<BotChatTask | null> {
    try {
      const response = await doFetch('/api/bot/chat', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!response.ok) return null;
      const json = await response.json().catch(() => null) as { task?: unknown } | null;
      return parseChatTask(json?.task);
    } catch {
      return null;
    }
  }

  function showBotTurn(key: string, task: BotChatTask) {
    const turn = botTurnText(task);
    mapLines((line) => line.key === key && line.role === 'bot' ? { ...line, kind: turn.kind, text: turn.text } : line);
  }

  async function follow(key: string, first: BotChatTask, mine: number) {
    let task = first;
    for (let polls = 0; !task.settled && polls < maxPolls; polls += 1) {
      await sleep(pollGap);
      if (!alive || mine !== generation) return;
      const next = await post({ action: 'reply', taskId: task.id });
      if (!alive || mine !== generation) return;
      if (next) {
        task = next;
        showBotTurn(key, task);
      }
    }
    if (!task.settled) {
      mapLines((line) => line.key === key && line.role === 'bot' ? { ...line, kind: 'slow' } : line);
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    activate() { alive = true; },
    dispose() { alive = false; generation += 1; },

    async load() {
      const mine = generation;
      set({ loading: true, loadFailed: false });
      try {
        const response = await doFetch('/api/bot/chat', { cache: 'no-store' });
        const json = response.ok ? await response.json() as { lines?: unknown } : null;
        const read = parseChatLines(json?.lines);
        if (!read) throw new Error('unreadable');
        if (!alive || mine !== generation) return;
        // The history is the truth, with one exception: a reply this screen is
        // still following keeps its line, or the poll would have nowhere to
        // write. A send that was unconfirmed is dropped on purpose: if it
        // reached the bot, the history now shows it; if not, it is not there.
        set((current) => {
          const inFlight = current.lines.filter((line) => line.role === 'bot' && line.kind === 'waiting');
          return {
            lines: [...read.map((line): PersonalLine => line.role === 'member'
              ? { key: line.id, role: 'member', text: line.text, state: 'sent' }
              : { key: line.id, role: 'bot', text: line.text, kind: 'reply' }), ...inFlight],
            loading: false,
          };
        });
      } catch {
        if (alive && mine === generation) set({ loading: false, loadFailed: true });
      }
    },

    async send(text) {
      const message = text.trim();
      if (!message || snapshot.busy) return;
      const mine = generation;
      const clientNonce = nonce();
      const memberKey = 'm-' + clientNonce;
      const botKey = 'b-' + clientNonce;
      set((current) => ({ busy: true, lines: [...current.lines, { key: memberKey, role: 'member', text: message, state: 'sending' }] }));
      const task = await post({ action: 'send', text: message, clientNonce });
      if (!alive || mine !== generation) return;
      if (!task) {
        set((current) => ({
          busy: false,
          lines: current.lines.map((line) => line.key === memberKey && line.role === 'member' ? { ...line, state: 'unconfirmed' } : line),
        }));
        return;
      }
      set((current) => ({
        busy: false,
        lines: [
          ...current.lines.map((line) => line.key === memberKey && line.role === 'member' ? { ...line, state: 'sent' as const } : line),
          { key: botKey, role: 'bot', text: '', kind: 'waiting' },
        ],
      }));
      showBotTurn(botKey, task);
      await follow(botKey, task, mine);
    },
  };
}

/** The personal chat for one mounted screen: reads the history on mount, stops polling on unmount. */
export function usePersonalChat(): PersonalChatSnapshot & { load: () => Promise<void>; send: (text: string) => Promise<void> } {
  const [chat] = useState(() => createPersonalChat());
  const snapshot = useSyncExternalStore(chat.subscribe, chat.getSnapshot, () => INITIAL_PERSONAL_SNAPSHOT);
  useEffect(() => {
    chat.activate();
    void chat.load();
    return () => chat.dispose();
  }, [chat]);
  return { ...snapshot, load: chat.load, send: chat.send };
}
