// The specialist engine on Bubaly_Bot's own runtime (OpenRouter by default),
// reached through the signed bubaly.com → Bubaly_Bot bridge's `propose`
// action (Bubaly_Bot apps/api/src/bubaly/propose.ts).
//
// The runtime only proposes. Its answer comes back here as UNTRUSTED input:
// the runner validates it with `parseProposals` against this agent's own
// allowlist, then the guardrails, the family's switch and the trust gate
// decide each call, exactly as they do for the mock.
//
// PURE: the transport is injected (./runtime-server wires the real one).

import type { SpecialistAsk, SpecialistEngine } from './engine';

/** What crosses the bridge. Dates travel as ISO strings. */
export type ProposeRequest = {
  agentKey: string;
  text: string;
  tools: Array<{ name: string; description: string; readOnly: boolean }>;
  timezone: string;
  now: string;
};

export type ProposeTransport = (request: ProposeRequest) => Promise<unknown>;

/** The bridge refuses bodies over 16 KB; these keep a full toolbox well under it. */
export const MAX_TOOLS_SENT = 40;
const MAX_DESCRIPTION = 300;
const MAX_TEXT = 2000;

export function toProposeRequest(ask: SpecialistAsk): ProposeRequest {
  return {
    agentKey: ask.agentKey,
    text: ask.text.trim().slice(0, MAX_TEXT),
    tools: ask.tools.slice(0, MAX_TOOLS_SENT).map((t) => ({
      name: t.name,
      description: t.description.slice(0, MAX_DESCRIPTION),
      readOnly: t.readOnly,
    })),
    timezone: ask.timezone,
    now: ask.now.toISOString(),
  };
}

export class RuntimeSpecialistEngine implements SpecialistEngine {
  readonly kind = 'bubaly_bot_runtime' as const;

  constructor(private readonly send: ProposeTransport) {}

  /** A failure throws; the runner then reports "I couldn't reach my engine" and does nothing. */
  async propose(ask: SpecialistAsk): Promise<unknown> {
    return this.send(toProposeRequest(ask));
  }
}
