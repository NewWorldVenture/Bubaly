// The shapes the Bubaly Bot conversation shares between the server (which
// decides who answers) and the browser (which shows the conversation). No
// imports with side effects, so a client component can take the type without
// pulling server code into its bundle.

/**
 * Who answers the member's messages on the Bubaly Bot surfaces.
 *
 * - `personal`: the member's own bot through the bot bridge (`/api/bot/chat`).
 * - `family`: the family assistant (`POST /api/ai`, streamed, with result cards).
 * - `offline`: neither can answer for this person right now; the screen says so.
 */
export type BubalyEngine = 'personal' | 'family' | 'offline';

export const BUBALY_ENGINES: readonly BubalyEngine[] = ['personal', 'family', 'offline'];

export function isBubalyEngine(value: unknown): value is BubalyEngine {
  return typeof value === 'string' && (BUBALY_ENGINES as readonly string[]).includes(value);
}
