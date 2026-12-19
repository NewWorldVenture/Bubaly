// The shapes of a member's chat with their own Bubaly bot, shared by the
// server route and the chat screen. Pure, so it is safe in the browser.
//
// The diagram this follows: each member talks only to their own bot. The app
// never names a bot; the bot server answers for the one bound to the account.

export const BOT_CHAT_MAX_TEXT = 4000;

export type BotChatLine = { id: string; role: 'member' | 'bot'; text: string; createdAt: string };
export type BotChatTask = {
  id: string;
  status: 'working' | 'needs_input' | 'completed' | 'failed' | 'cancelled';
  settled: boolean;
  output: string;
  question: string | null;
  error: string | null;
};

/** Why the chat is or is not open for this person in this family. */
export type BotChatState =
  | 'ready'
  /** The bot server is not set up for this deployment. */
  | 'not_offered'
  /** The family's bot switch is off. */
  | 'family_off'
  /** This account cannot have a personal bot (a child login, or an unconfirmed email). */
  | 'not_eligible'
  /** The switch or the account could not be read just now. */
  | 'unavailable';

export function botChatState(input: { configured: boolean; familyOn: boolean | null; eligible: boolean | null }): BotChatState {
  if (!input.configured) return 'not_offered';
  if (input.familyOn === null || input.eligible === null) return 'unavailable';
  if (!input.familyOn) return 'family_off';
  if (!input.eligible) return 'not_eligible';
  return 'ready';
}

const TASK_STATUSES = new Set(['working', 'needs_input', 'completed', 'failed', 'cancelled']);

/** A reply from the bot server, checked field by field before the screen sees it. */
export function parseChatTask(value: unknown): BotChatTask | null {
  if (!value || typeof value !== 'object') return null;
  const task = value as Record<string, unknown>;
  if (typeof task.id !== 'string' || !task.id || typeof task.status !== 'string' || !TASK_STATUSES.has(task.status) ||
      typeof task.output !== 'string' || typeof task.settled !== 'boolean' ||
      !(task.question === null || typeof task.question === 'string') || !(task.error === null || typeof task.error === 'string')) return null;
  return { id: task.id, status: task.status as BotChatTask['status'], settled: task.settled, output: task.output,
    question: task.question as string | null, error: task.error as string | null };
}

export function parseChatLines(value: unknown): BotChatLine[] | null {
  if (!Array.isArray(value)) return null;
  const lines: BotChatLine[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return null;
    const line = raw as Record<string, unknown>;
    if (typeof line.id !== 'string' || (line.role !== 'member' && line.role !== 'bot') ||
        typeof line.text !== 'string' || typeof line.createdAt !== 'string') return null;
    lines.push({ id: line.id, role: line.role, text: line.text, createdAt: line.createdAt });
  }
  return lines;
}

/** What the screen shows for the bot's side of a turn. Never claims a reply that has not come. */
export function botTurnText(task: BotChatTask): { kind: 'waiting' | 'reply' | 'question' | 'failed'; text: string } {
  if (task.status === 'needs_input' && task.question) return { kind: 'question', text: task.question };
  if (task.status === 'failed' || task.status === 'cancelled') return { kind: 'failed', text: task.output };
  if (task.output.trim()) return { kind: 'reply', text: task.output };
  return { kind: task.settled ? 'failed' : 'waiting', text: '' };
}
