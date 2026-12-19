// The phone layer a member bot's number goes through, whatever company sells
// the number. Each provider is one adapter behind this interface, chosen by
// TELEPHONY_PROVIDER. Until a real adapter is set up, every live request waits
// as `requested`, and demo numbers stand in for screens and tests.
//
// A request is never a number that works. An adapter answers `provisioning`
// with its own reference, and the number becomes `active` only when the
// provider confirms it (lib/contact-center/member-bots.ts).

import { createHash } from 'node:crypto';

export type NumberRequest = { familyId: string; memberId: string; areaCode?: string | null };

export type NumberRequestResult =
  | { kind: 'provisioning'; number: string; providerRef: string }
  | { kind: 'unavailable'; reason: string };

export interface PhoneProvider {
  /** Lowercase id stored with the number, such as `demo`. */
  readonly id: string;
  requestNumber(request: NumberRequest): Promise<NumberRequestResult>;
  releaseNumber(providerRef: string): Promise<{ ok: boolean }>;
}

/**
 * A number in 555-0100 to 555-0199, the block the North American numbering
 * plan keeps for fiction in every area code. It reaches nobody and is the same
 * for a member every time.
 */
export function demoNumber(memberId: string): string {
  const digest = createHash('sha256').update(`demo-number:${memberId}`).digest();
  const line = String(100 + (digest[0] % 100)).padStart(4, '0');
  return `+1201555${line}`;
}

/** Fictional numbers only. It never calls out and is never a live provider. */
export const demoPhoneProvider = {
  id: 'demo',
  number: demoNumber,
} as const;

const adapters: Record<string, () => PhoneProvider | null> = {
  // A real provider's adapter registers here. None is set up yet: Bubaly stays
  // on free services until it has paying families, and every number costs money.
};

/** The live provider TELEPHONY_PROVIDER names, or null when none is set up. */
export function livePhoneProvider(env: Record<string, string | undefined> = process.env): PhoneProvider | null {
  const id = env.TELEPHONY_PROVIDER?.trim().toLowerCase();
  if (!id || id === 'demo') return null;
  return adapters[id]?.() ?? null;
}
