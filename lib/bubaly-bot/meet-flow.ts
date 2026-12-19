// The first meeting with your own Bubaly, as plain steps the inline card runs.
// Pure apart from the `fetch` it is handed, so it is safe in the browser and
// testable in node.
//
// It reuses the two calls the app already makes, in the same order:
//   1. POST /api/bot/setup   the onboarding call (BotLedOnboarding). Asks the bot
//      server for this account's own bot; idempotent, so a retry reconciles the
//      same bot and never makes a second one. Returns the bot's target
//      (scopeKey, runtimeBotId, revision, profile).
//   2. POST /api/bot/studio  the Bot Studio save, with the chosen name and look,
//      conditional on the revision step 1 read back.
//
// Honesty rules, the same as Bot Studio's: only a confirmed readback counts as
// saved; an uncertain save is never resent on its own; a setup that does not
// confirm is retried (safe, it is the same bot) and then reported as "not ready
// yet", never as ready.
import {
  DEFAULT_PERSONALIZATION, PALETTES, SYMBOLS, checkSaveOutcome, normalizePersonalization,
  sameProfile, validTarget,
  type BotTarget, type PaletteChoice, type Personalization, type SaveRequest, type SymbolChoice,
} from '@/lib/bots/personalization';
import type { BotLook } from '@/lib/bubaly-bot/bot-look';

export const MEET_SETUP_PATH = '/api/bot/setup';
export const MEET_SAVE_PATH = '/api/bot/studio';

/** localStorage key: 'later' (hidden for this browser) or 'met' (said hi here). */
export const MEET_STORAGE_KEY = 'bubaly:meet-your-bot';
export type MeetDismissal = 'later' | 'met';

/** Waits between setup attempts. The first setup on the small bot server can take a minute. */
export const MEET_SETUP_RETRY_DELAYS_MS: readonly number[] = [2_500, 5_000, 10_000, 15_000];
/** A setup attempt that has not answered by then is counted as not confirmed and retried. */
export const MEET_SETUP_ATTEMPT_TIMEOUT_MS = 40_000;

/** Proper names, the same in every language (Bot Studio's ideas plus a few more). */
export const MEET_NAME_IDEAS: readonly string[] = ['Pip', 'Sunny', 'Fern', 'Pixel', 'Nova', 'Mochi', 'Juniper', 'Biscuit'];
const LOOK_IDEAS: readonly BotLook[] = [
  { symbol: 'orbit', palette: 'teal' }, { symbol: 'spark', palette: 'amber' },
  { symbol: 'leaf', palette: 'violet' }, { symbol: 'bot', palette: 'blue' },
];

export type MeetProgress = 'waking' | 'slow' | 'saving';
export type MeetOutcome =
  /** The bot is set up and wears the chosen name and look (confirmed readback). */
  | Readonly<{ kind: 'ready'; botName: string }>
  /** The bot is set up, but the new name and look are not confirmed. botName is the last confirmed one. */
  | Readonly<{ kind: 'ready_unconfirmed'; botName: string }>
  /** The bot is set up; the name or look was declined. The member can change it and try again. */
  | Readonly<{ kind: 'rejected' }>
  /** Setup did not confirm after every retry. Nothing is claimed. */
  | Readonly<{ kind: 'still_setting_up' }>
  | Readonly<{ kind: 'signed_out' }>
  /** The server refused for good (cross-site, not offered). */
  | Readonly<{ kind: 'unavailable' }>
  /** The card went away while it ran. */
  | Readonly<{ kind: 'cancelled' }>;

export type MeetDeps = Readonly<{
  fetch: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  newId?: () => string;
  onProgress?: (step: MeetProgress) => void;
  signal?: AbortSignal;
  retryDelaysMs?: readonly number[];
  attemptTimeoutMs?: number;
}>;

/** A stable first suggestion for this member, so the server and browser render the same name. */
export function suggestBotName(memberName?: string | null, offset = 0): string {
  return MEET_NAME_IDEAS[(seed(memberName) + offset) % MEET_NAME_IDEAS.length];
}
export function suggestBotLook(memberName?: string | null): BotLook {
  return LOOK_IDEAS[seed(memberName) % LOOK_IDEAS.length];
}
function seed(value?: string | null): number {
  let hash = 0;
  for (const char of (value ?? '').trim().toLowerCase()) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return hash;
}

/** The profile the card would save, or null when the name is not one Bot Studio accepts. */
export function meetProfile(name: string, look: BotLook): Personalization | null {
  if (!SYMBOLS.includes(look.symbol as SymbolChoice) || !Object.hasOwn(PALETTES, look.palette as PaletteChoice)) return null;
  return normalizePersonalization({ version: DEFAULT_PERSONALIZATION.version, name, symbol: look.symbol, palette: look.palette });
}

export function readMeetDismissal(storage: Pick<Storage, 'getItem'> | null | undefined): MeetDismissal | null {
  try {
    const value = storage?.getItem(MEET_STORAGE_KEY);
    return value === 'later' || value === 'met' ? value : null;
  } catch { return null; }
}
export function writeMeetDismissal(storage: Pick<Storage, 'setItem'> | null | undefined, value: MeetDismissal): void {
  try { storage?.setItem(MEET_STORAGE_KEY, value); } catch { /* private mode: hidden for this visit only */ }
}

const defaultSleep = (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
  if (signal?.aborted) return resolve();
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

type SetupResult = { kind: 'ready'; target: BotTarget } | { kind: 'retry' } | { kind: 'signed_out' } | { kind: 'unavailable' };

async function setupOnce(deps: MeetDeps): Promise<SetupResult> {
  // One attempt, bounded in time, and stopped with the card.
  const controller = new AbortController();
  const stop = () => controller.abort();
  deps.signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, deps.attemptTimeoutMs ?? MEET_SETUP_ATTEMPT_TIMEOUT_MS);
  try {
    const response = await deps.fetch(MEET_SETUP_PATH, {
      method: 'POST', headers: { accept: 'application/json' }, cache: 'no-store', signal: controller.signal,
    });
    if (response.status === 401) return { kind: 'signed_out' };
    if (response.status === 403) return { kind: 'unavailable' };
    if (!response.ok) return { kind: 'retry' };
    const body = await response.json() as { state?: unknown; target?: unknown } | null;
    const target = body?.target as BotTarget | null | undefined;
    return body?.state === 'ready' && validTarget(target ?? null) ? { kind: 'ready', target: target as BotTarget } : { kind: 'retry' };
  } catch {
    return { kind: 'retry' };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', stop);
  }
}

/** Setup, retried while it is unconfirmed. Ensure is idempotent, so a retry is the same bot. */
async function setup(deps: MeetDeps, retries: readonly number[]): Promise<SetupResult | { kind: 'cancelled' }> {
  const sleep = deps.sleep ?? defaultSleep;
  for (let attempt = 0; ; attempt++) {
    if (deps.signal?.aborted) return { kind: 'cancelled' };
    const result = await setupOnce(deps);
    if (deps.signal?.aborted) return { kind: 'cancelled' };
    if (result.kind !== 'retry' || attempt >= retries.length) return result;
    deps.onProgress?.('slow');
    await sleep(retries[attempt], deps.signal);
  }
}

async function save(deps: MeetDeps, target: BotTarget, profile: Personalization) {
  const request: SaveRequest = Object.freeze({
    scopeKey: target.scopeKey, runtimeBotId: target.runtimeBotId, expectedRevision: target.revision,
    attemptId: (deps.newId ?? (() => crypto.randomUUID()))(), profile,
  });
  let raw: unknown = null;
  try {
    const response = await deps.fetch(MEET_SAVE_PATH, {
      method: 'POST', headers: { 'content-type': 'application/json' }, cache: 'no-store',
      body: JSON.stringify(request), signal: deps.signal,
    });
    // Same reading as Bot Studio: anything but a matching readback is unknown.
    raw = response.ok ? await response.json() : null;
  } catch { raw = null; }
  return checkSaveOutcome(request, raw);
}

/**
 * Meets the member's own bot: sets it up (or finds it), then gives it the chosen
 * name and look. Never throws.
 */
export async function meetYourBot(profile: Personalization, deps: MeetDeps): Promise<MeetOutcome> {
  const retries = deps.retryDelaysMs ?? MEET_SETUP_RETRY_DELAYS_MS;
  deps.onProgress?.('waking');
  const first = await setup(deps, retries);
  if (first.kind === 'cancelled') return first;
  if (first.kind === 'retry') return { kind: 'still_setting_up' };
  if (first.kind !== 'ready') return first;
  let target = first.target;
  if (sameProfile(target.profile, profile)) return { kind: 'ready', botName: target.profile.name };

  deps.onProgress?.('saving');
  let outcome = await save(deps, target, profile);
  if (deps.signal?.aborted) return { kind: 'cancelled' };
  if (outcome.kind === 'conflict') {
    // The bot changed since setup read it. Read it once more and try once more;
    // a second conflict is left for Bot Studio.
    const again = await setup(deps, []);
    if (again.kind === 'cancelled') return again;
    if (again.kind !== 'ready') return { kind: 'ready_unconfirmed', botName: target.profile.name };
    target = again.target;
    if (sameProfile(target.profile, profile)) return { kind: 'ready', botName: target.profile.name };
    outcome = await save(deps, target, profile);
    if (deps.signal?.aborted) return { kind: 'cancelled' };
  }
  if (outcome.kind === 'confirmed') return { kind: 'ready', botName: outcome.profile.name };
  if (outcome.kind === 'rejected') return { kind: 'rejected' };
  return { kind: 'ready_unconfirmed', botName: target.profile.name };
}
