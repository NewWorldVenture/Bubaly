// The wire between Chiefs of Staff.
//
// `send` checks and stores a message (protocol.ts), then hands it to the other
// family's Chief of Staff. In this build both families live in one Bubaly, so
// delivery is an in-process call; a later build can put a queue between the
// two halves without changing either. Only Chiefs of Staff are on the wire:
// member bots never talk to another family.

import { randomUUID } from 'node:crypto';
import type { FamilyOsStore } from '../store';
import { careReceives, type CareContext } from './care';
import { guestReceives, hostReceives } from './events';
import { storeKinMessage } from './protocol';
import type { KinStore } from './store';
import type { CareSource, KinMessage } from './types';

const TO_HOST = new Set(['event.poll_answer', 'event.rsvp', 'event.claim']);
const TO_GUEST = new Set(['event.poll', 'event.invite', 'event.update', 'event.reminder']);
const MAX_DEPTH = 6;

export function createKinNetwork(opts: {
  kin: KinStore; os: FamilyOsStore; now?: () => Date; id?: () => string; care?: CareSource;
  /** Every message that crossed, in order. For tests and the demo. */
  onDeliver?: (message: KinMessage) => void;
}): CareContext {
  let depth = 0;
  const ctx: CareContext = {
    kin: opts.kin,
    os: opts.os,
    now: opts.now ?? (() => new Date()),
    id: opts.id ?? (() => randomUUID()),
    care: opts.care,
    send: async (input) => {
      const stored = await storeKinMessage(ctx, input);
      if (!stored.ok) return stored;
      if (stored.duplicate) return { ok: true, message: stored.message };
      if (depth >= MAX_DEPTH) return { ok: true, message: stored.message };
      depth += 1;
      try {
        opts.onDeliver?.(stored.message);
        await deliver(ctx, stored.message);
      } finally {
        depth -= 1;
      }
      return { ok: true, message: stored.message };
    },
  };
  return ctx;
}

async function deliver(ctx: CareContext, message: KinMessage) {
  const kind = message.payload.kind;
  if (kind.startsWith('care.')) return careReceives(ctx, message);
  if (TO_HOST.has(kind)) return hostReceives(ctx, message);
  if (TO_GUEST.has(kind)) return guestReceives(ctx, message);
}
